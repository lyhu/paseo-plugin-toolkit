import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  ControlPlaneError,
  ControlPlaneStore,
  classifyEvidence,
  computeOrderContentDigest,
  projectDispatch,
  projectLocalTask,
  type CreateWorkOrderInput,
} from "../../server/bots/control-plane";
import { DispatchSchema } from "../../shared/bots/projects";
import { TaskSchema } from "../../shared/bots/tasks";
import {
  WORK_ORDER_EVIDENCE_LIMIT,
  WorkOrderAcceptanceSchema,
  WorkOrderResultSchema,
  canCheckoutWorkOrder,
  isTerminalWorkOrderStatus,
  workOrderGroup,
} from "../../shared/bots/work-orders";

function withRawDb(dbPath: string, work: (db: DatabaseSync) => void): void {
  const db = new DatabaseSync(dbPath);
  try {
    work(db);
  } finally {
    db.close();
  }
}

const tempDirs: string[] = [];

function createStore(): ControlPlaneStore {
  const dir = mkdtempSync(join(tmpdir(), "paseo-cp-store-"));
  tempDirs.push(dir);
  return new ControlPlaneStore(join(dir, "control-plane.sqlite"));
}

function baseOrder(overrides: Partial<CreateWorkOrderInput> = {}): CreateWorkOrderInput {
  return {
    kind: "orchestrated",
    objective: "Implement feature X",
    context: "Keep changes minimal",
    requester: { kind: "bot", botId: "coord", agentId: "agent-coord-1" },
    targetKind: "local_bot",
    targetBotId: "coder",
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("shared/bots/work-orders pure helpers", () => {
  it("maps statuses into the 4 UI work groups and prioritizes orphaned deliveries", () => {
    expect(workOrderGroup("ready")).toBe("active");
    expect(workOrderGroup("running")).toBe("active");
    expect(workOrderGroup("awaiting_review")).toBe("review");
    expect(workOrderGroup("accepted")).toBe("finished");
    expect(workOrderGroup("cancelled")).toBe("finished");
    expect(workOrderGroup("waiting_approval")).toBe("action");
    expect(workOrderGroup("waiting_gate")).toBe("action");
    expect(workOrderGroup("failed")).toBe("action");
    expect(workOrderGroup("blocked")).toBe("action");
    expect(workOrderGroup("accepted", true)).toBe("action");
  });

  it("aligns work order evidence limits with legacy 200-item cap and never trusts input verification", () => {
    expect(WORK_ORDER_EVIDENCE_LIMIT).toBe(200);
    const evidence = Array.from({ length: 200 }, (_, index) => ({
      kind: "note" as const,
      text: `e-${index}`,
    }));
    expect(WorkOrderResultSchema.parse({ summary: "ok", evidence }).evidence).toHaveLength(200);
    expect(
      WorkOrderAcceptanceSchema.parse({ at: "now", by: "user", evidence }).evidence,
    ).toHaveLength(200);
    expect(
      WorkOrderResultSchema.safeParse({
        summary: "too many",
        evidence: [...evidence, { kind: "note", text: "overflow" }],
      }).success,
    ).toBe(false);

    const downgraded = classifyEvidence(
      { kind: "note", text: "forged", verification: "runtime_verified" },
      { verifiedByRuntime: false },
    );
    expect(downgraded.verification).toBe("self_reported");
    const verified = classifyEvidence(
      { kind: "note", text: "host observed", verification: "self_reported" },
      { verifiedByRuntime: true },
    );
    expect(verified.verification).toBe("runtime_verified");
  });

  it("identifies terminal statuses and evaluates checkout eligibility", () => {
    expect(isTerminalWorkOrderStatus("accepted")).toBe(true);
    expect(isTerminalWorkOrderStatus("failed")).toBe(true);
    expect(isTerminalWorkOrderStatus("cancelled")).toBe(true);
    expect(isTerminalWorkOrderStatus("awaiting_review")).toBe(false);

    const now = Date.parse("2027-01-01T12:00:00.000Z");
    const order = {
      status: "ready" as const,
      activeRunId: null,
      maxAttempts: 2,
      leaseOwner: "worker-a",
      leaseExpiresAt: "2027-01-01T12:05:00.000Z",
    };

    expect(
      canCheckoutWorkOrder({
        order,
        runs: [],
        gates: [],
        unresolvedDependencies: [],
        owner: "worker-b",
        nowMs: now,
      }).ok,
    ).toBe(false);

    expect(
      canCheckoutWorkOrder({
        order,
        runs: [],
        gates: [],
        unresolvedDependencies: [],
        owner: "worker-a",
        nowMs: now,
      }).ok,
    ).toBe(true);

    // Expired lease can be taken over by another owner
    expect(
      canCheckoutWorkOrder({
        order,
        runs: [],
        gates: [],
        unresolvedDependencies: [],
        owner: "worker-b",
        nowMs: Date.parse("2027-01-01T12:06:00.000Z"),
      }).ok,
    ).toBe(true);
  });
});

describe("ControlPlaneStore", () => {
  it("enforces requestKey idempotency and rejects conflicting payloads", () => {
    const store = createStore();
    try {
      const first = store.createOrder(baseOrder({ requestKey: "req-1" }));
      expect(first.created).toBe(true);

      const replay = store.createOrder(baseOrder({ requestKey: "req-1" }));
      expect(replay.created).toBe(false);
      expect(replay.order.id).toBe(first.order.id);

      expect(() =>
        store.createOrder(baseOrder({ requestKey: "req-1", objective: "Different objective" })),
      ).toThrowError(ControlPlaneError);
      try {
        store.createOrder(baseOrder({ requestKey: "req-1", objective: "Different objective" }));
      } catch (error) {
        expect((error as ControlPlaneError).code).toBe("REQUEST_KEY_CONFLICT");
      }
    } finally {
      store.close();
    }
  });

  it("validates DAG dependencies, detects cycles, and reports unblocked orders on accept", () => {
    const store = createStore();
    try {
      expect(() => store.createOrder(baseOrder({ dependsOn: ["wo_missing00000"] }))).toThrowError(
        /not found/i,
      );

      const a = store.createOrder(baseOrder({ objective: "Step A" })).order;
      const b = store.createOrder(baseOrder({ objective: "Step B", dependsOn: [a.id] })).order;
      const c = store.createOrder(baseOrder({ objective: "Step C", dependsOn: [b.id] })).order;

      // Multi-hop cycle: A -> C -> B -> A must be rejected
      expect(() => store.addDependency(a.id, c.id)).toThrowError(/cycle/i);
      // Self dependency must be rejected
      expect(() => store.addDependency(a.id, a.id)).toThrowError(/cycle|itself/i);

      // Only A is ready initially; B and C are gated by upstream deps
      expect(store.listReadyOrders().map((o) => o.id)).toEqual([a.id]);
      expect(() => store.startRun({ orderId: b.id, adapter: "local_bot" })).toThrowError(
        /Unresolved dependencies/i,
      );

      // Complete and accept A -> B becomes unblocked
      const { run } = store.startRun({ orderId: a.id, adapter: "local_bot" });
      store.settleRun({
        runId: run.runId,
        state: "succeeded",
        summary: "Step A finished",
        evidence: [{ kind: "command", text: "npm test passed", verification: "runtime_verified" }],
      });
      const accepted = store.acceptOrder(a.id, { by: "coord" });
      expect(accepted.unblockedOrderIds).toEqual([b.id]);
      expect(store.listReadyOrders().map((o) => o.id)).toEqual([b.id]);
    } finally {
      store.close();
    }
  });

  it("supports atomic checkout leases with TTL takeover, renewal, and release", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder()).order;
      const t0 = new Date("2027-01-01T00:00:00.000Z");
      const t1 = new Date("2027-01-01T00:00:10.000Z");
      const tExpired = new Date("2027-01-01T00:01:00.000Z");

      const acq1 = store.acquireLease(order.id, "scheduler-1", 30_000, t0);
      expect(acq1.acquired).toBe(true);

      const acq2 = store.acquireLease(order.id, "scheduler-2", 30_000, t1);
      expect(acq2.acquired).toBe(false);

      // Wrong owner cannot renew, release, or start a run while lease is active
      expect(() => store.renewLease(order.id, "scheduler-2", 30_000, t1)).toThrowError(
        /LEASE_CONFLICT|held by/i,
      );
      expect(() => store.releaseLease(order.id, "scheduler-2", t1.toISOString())).toThrowError(
        /held by/i,
      );
      expect(() =>
        store.startRun({
          orderId: order.id,
          adapter: "local_bot",
          leaseOwner: "scheduler-2",
          now: t1.toISOString(),
        }),
      ).toThrowError(/leased/i);

      // Owner can renew, and after expiry another owner can take over
      store.renewLease(order.id, "scheduler-1", 10_000, t1);
      const takeover = store.acquireLease(order.id, "scheduler-2", 30_000, tExpired);
      expect(takeover.acquired).toBe(true);

      // Starting run with matching leaseOwner succeeds and clears lease fields
      const started = store.startRun({
        orderId: order.id,
        adapter: "local_bot",
        leaseOwner: "scheduler-2",
        now: tExpired.toISOString(),
      });
      expect(started.order.status).toBe("running");
      expect(started.order.leaseOwner).toBeNull();
      expect(started.order.activeRunId).toBe(started.run.runId);
    } finally {
      store.close();
    }
  });

  it("handles run lifecycle, retries up to maxAttempts, stale settles, and evidence-gated acceptance", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder({ maxAttempts: 2 })).order;

      // Attempt 1 transitions through needs_input -> running -> failed (re-queued as ready)
      const first = store.startRun({
        orderId: order.id,
        adapter: "paseo_remote",
        serverId: "srv-1",
      });
      store.updateRun(first.run.runId, {
        state: "needs_input",
        pendingPermission: { id: "perm-1", title: "Run build" },
      });
      expect(store.getOrder(order.id)?.status).toBe("waiting_approval");

      store.recordHeartbeat(first.run.runId, "2027-01-01T00:02:00.000Z");
      expect(store.getOrder(order.id)?.status).toBe("running");

      const failed1 = store.settleRun({
        runId: first.run.runId,
        state: "failed",
        summary: "Flaky test failed",
      });
      expect(failed1.stale).toBe(false);
      expect(failed1.order.status).toBe("ready");

      // Settling an already settled run is stale & idempotent
      const stale = store.settleRun({
        runId: first.run.runId,
        state: "succeeded",
        summary: "Late duplicate receipt",
      });
      expect(stale.stale).toBe(true);
      expect(store.getOrder(order.id)?.status).toBe("ready");

      // Attempt 2 succeeds without evidence -> acceptance rejected until evidence is supplied
      const second = store.startRun({
        orderId: order.id,
        adapter: "paseo_remote",
        retryOfRunId: first.run.runId,
      });
      expect(second.run.runIndex).toBe(2);

      const done2 = store.settleRun({
        runId: second.run.runId,
        state: "succeeded",
        summary: "Implemented and pushed",
        files: ["src/a.ts"],
      });
      expect(done2.order.status).toBe("awaiting_review");

      try {
        store.acceptOrder(order.id, { by: "coord" });
        expect.unreachable("Should require evidence");
      } catch (error) {
        expect((error as ControlPlaneError).code).toBe("EVIDENCE_REQUIRED");
      }

      const accepted = store.acceptOrder(order.id, {
        by: "coord",
        evidence: [{ kind: "test", text: "vitest 12/12 passed", verification: "runtime_verified" }],
        note: "Looks good",
      });
      expect(accepted.order.status).toBe("accepted");
      expect(accepted.acceptance.evidence).toHaveLength(1);

      // Idempotent second accept returns same acceptance
      const replayAccept = store.acceptOrder(order.id, { by: "other" });
      expect(replayAccept.acceptance.by).toBe("coord");
    } finally {
      store.close();
    }
  });

  it("marks order failed when maxAttempts is exhausted", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder({ maxAttempts: 1 })).order;
      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });
      const settled = store.settleRun({
        runId: run.runId,
        state: "timed_out",
        stateReason: "Heartbeat timeout",
      });
      expect(settled.order.status).toBe("failed");
    } finally {
      store.close();
    }
  });

  it("supports worker_question and policy_approval gates plus block/unblock/cancel invariants", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder({ maxAttempts: 3 })).order;
      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });

      // Worker question gate abandons active run and puts order in waiting_gate
      const created = store.createGate({
        orderId: order.id,
        kind: "worker_question",
        question: "Which cache backend should we use?",
        options: ["sqlite", "memory"],
      });
      expect(created.order.status).toBe("waiting_gate");
      expect(created.order.activeRunId).toBeNull();
      expect(store.getRun(run.runId)?.state).toBe("abandoned");
      expect(store.listPendingGates(order.id)).toHaveLength(1);

      // Resolving gate returns order to ready and enqueues a gate_resolved delivery
      const resolved = store.resolveGate({
        gateId: created.gate.gateId,
        value: "sqlite",
        note: "Use node:sqlite",
        by: "user",
      });
      expect(resolved.alreadyResolved).toBe(false);
      expect(resolved.order.status).toBe("ready");
      expect(resolved.delivery?.kind).toBe("gate_resolved");

      // Re-resolving is idempotent
      const repeat = store.resolveGate({ gateId: created.gate.gateId, value: "memory" });
      expect(repeat.alreadyResolved).toBe(true);

      // Block & unblock round-trip
      const blocked = store.blockOrder(order.id, "Waiting for staging host");
      expect(blocked.status).toBe("blocked");
      expect(blocked.blockedReason).toBe("Waiting for staging host");
      const unblocked = store.unblockOrder(order.id);
      expect(unblocked.status).toBe("ready");
      expect(unblocked.blockedReason).toBeNull();

      // Policy approval gate rejected with cancelOrder: true cancels the order
      const policyGate = store.createGate({
        orderId: order.id,
        kind: "policy_approval",
        question: "Approve production dispatch to prod-host?",
        options: ["Approve", "Reject"],
        policySnapshot: {
          action: "project_dispatch",
          linkId: "lnk-prod",
          serverId: "srv-prod",
          hostLabel: "prod-1",
          projectName: "billing",
          env: "prod",
          workspaceId: "ws-1",
          workspaceName: "billing-prod",
          modeId: "default",
          intent: "write",
          taskSummary: "Run schema migration",
        },
      });
      expect(policyGate.gate.gateId.startsWith("pg_")).toBe(true);

      const rejected = store.resolveGate({
        gateId: policyGate.gate.gateId,
        value: "Reject",
        cancelOrder: true,
      });
      expect(rejected.order.status).toBe("cancelled");

      // Terminal order cannot be blocked or cancelled again
      expect(() => store.cancelOrder(order.id)).toThrowError(/terminal/i);
      expect(() => store.blockOrder(order.id, "nope")).toThrowError(/terminal/i);
    } finally {
      store.close();
    }
  });

  it("deduplicates deliveries and tracks ack, sent, and orphaned states", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder()).order;
      const first = store.enqueueDelivery({
        deliveryKey: "report:1",
        channel: "origin_chat_report",
        kind: "dispatch_report",
        orderId: order.id,
        targetBotId: "coord",
        targetChatId: "chat-1",
        subject: "Run finished",
        body: "Summary text",
      });
      expect(first.duplicate).toBe(false);

      const dup = store.enqueueDelivery({
        deliveryKey: "report:1",
        channel: "origin_chat_report",
        kind: "dispatch_report",
        orderId: order.id,
        subject: "Duplicate",
        body: "Ignored",
      });
      expect(dup.duplicate).toBe(true);
      expect(dup.delivery.deliveryId).toBe(first.delivery.deliveryId);

      expect(store.listDeliveries({ unsentOnly: true })).toHaveLength(1);
      store.markDeliveryOrphaned(first.delivery.deliveryId);
      expect(store.listDeliveries({ unsentOnly: true })).toHaveLength(0);

      store.markDeliverySent(first.delivery.deliveryId, "2027-01-01T00:10:00.000Z");
      expect(store.ackDeliveries([first.delivery.deliveryId])).toBe(1);
      expect(store.ackDeliveries([first.delivery.deliveryId])).toBe(0);
      expect(store.listDeliveries({ unackedOnly: true })).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it("filters listOrders cleanly and round-trips host_presence_cache & bot_chat_cache", () => {
    const store = createStore();
    try {
      store.createOrder(
        baseOrder({
          kind: "dispatch",
          objective: "Deploy billing API",
          targetKind: "remote_agent",
          targetBotId: "ops",
          serverId: "srv-prod",
          projectName: "billing",
          env: "prod",
        }),
      );
      store.createOrder(
        baseOrder({
          kind: "dispatch",
          objective: "Bootstrap env",
          purpose: "bootstrap",
          targetKind: "remote_agent",
          targetBotId: "ops",
          serverId: "srv-prod",
        }),
      );

      // Bootstrap orders excluded by default
      expect(store.listOrders({ serverId: "srv-prod" })).toHaveLength(1);
      expect(store.listOrders({ serverId: "srv-prod", includeBootstrap: true })).toHaveLength(2);
      expect(store.listOrders({ query: "billing prod" })).toHaveLength(1);

      store.upsertHostPresence({
        serverId: "srv-prod",
        hostLabel: "prod-east",
        isSelf: false,
        status: "online",
        latencyMs: 42,
        providers: ["claude", "codex"],
        activeRemoteAgents: 2,
        consecutiveFailures: 0,
        nextScanAfter: null,
        lastError: null,
        lastSeenAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
      });
      store.upsertHostPresence({
        serverId: "srv-local",
        hostLabel: "this-mac",
        isSelf: true,
        status: "online",
        latencyMs: 1,
        providers: ["codex"],
        activeRemoteAgents: 0,
        consecutiveFailures: 0,
        nextScanAfter: null,
        lastError: null,
        lastSeenAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
      });
      const hosts = store.listHostPresence();
      expect(hosts.map((h) => h.serverId)).toEqual(["srv-local", "srv-prod"]);

      store.upsertBotChatCache({
        agentId: "agent-1",
        botId: "ops",
        title: "Deploy check",
        status: "running",
        archived: false,
        unread: true,
        pendingPermissions: [{ id: "p1", title: "Approve shell" }],
        handoffRequest: null,
        isTaskWorker: false,
        agentUpdatedAt: "2027-01-01T00:00:00.000Z",
        syncedAt: "2027-01-01T00:00:05.000Z",
      });
      expect(store.listBotChatCache("ops")).toHaveLength(1);
      store.deleteBotChatCache("agent-1");
      expect(store.listBotChatCache("ops")).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it("ignores late heartbeats after settle so settled runs cannot be revived", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder({ maxAttempts: 3 })).order;
      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });
      const settled = store.settleRun({
        runId: run.runId,
        state: "failed",
        summary: "boom",
      });
      expect(settled.order.status).toBe("ready");

      const late = store.recordHeartbeat(run.runId, "2027-01-01T00:09:00.000Z");
      expect(late.state).toBe("failed");
      expect(late.heartbeatAt).toBeNull();
      expect(store.getRun(run.runId)?.state).toBe("failed");
      expect(store.getOrder(order.id)?.status).toBe("ready");
      expect(store.getOrder(order.id)?.activeRunId).toBeNull();

      // 新 run 开始后，旧 run 的心跳也不得改写订单状态
      const second = store.startRun({ orderId: order.id, adapter: "local_bot" });
      const staleHeartbeat = store.recordHeartbeat(run.runId, "2027-01-01T00:10:00.000Z");
      expect(staleHeartbeat.state).toBe("failed");
      expect(store.getOrder(order.id)?.activeRunId).toBe(second.run.runId);
      expect(store.getRun(second.run.runId)?.heartbeatAt).toBeNull();
    } finally {
      store.close();
    }
  });

  it("rejects terminal or reviving state transitions via updateRun", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder()).order;
      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });
      for (const terminal of [
        "succeeded",
        "failed",
        "timed_out",
        "interrupted",
        "stopped",
        "lost",
        "abandoned",
      ] as const) {
        try {
          store.updateRun(run.runId, { state: terminal });
          expect.unreachable("updateRun must reject terminal states");
        } catch (error) {
          expect(error).toBeInstanceOf(ControlPlaneError);
          expect((error as ControlPlaneError).code).toBe("INVALID_STATE");
        }
      }
      store.settleRun({ runId: run.runId, state: "succeeded", summary: "done" });
      expect(() => store.updateRun(run.runId, { state: "running" })).toThrowError(
        ControlPlaneError,
      );
      // 非状态字段仍可更新
      expect(store.updateRun(run.runId, { turns: 2 }).turns).toBe(2);
    } finally {
      store.close();
    }
  });

  it("maps abandoned run settlement to a reachable order status", () => {
    const store = createStore();
    try {
      const retryable = store.createOrder(baseOrder({ maxAttempts: 3 })).order;
      const first = store.startRun({ orderId: retryable.id, adapter: "local_bot" });
      const abandoned = store.settleRun({
        runId: first.run.runId,
        state: "abandoned",
        stateReason: "worker disappeared",
      });
      expect(abandoned.order.status).toBe("ready");
      expect(abandoned.order.activeRunId).toBeNull();

      const exhausted = store.createOrder(baseOrder({ maxAttempts: 1 })).order;
      const second = store.startRun({ orderId: exhausted.id, adapter: "local_bot" });
      const failed = store.settleRun({ runId: second.run.runId, state: "abandoned" });
      expect(failed.order.status).toBe("failed");
      expect(failed.order.activeRunId).toBeNull();
    } finally {
      store.close();
    }
  });

  it("recomputes missing content digest when detecting requestKey conflicts", () => {
    const store = createStore();
    try {
      const first = store.createOrder(baseOrder({ requestKey: "digest-req" }));
      // 模拟迁移/旧版本写入的 content_digest 为 NULL 的行
      withRawDb(store.path, (db) => {
        db.prepare("UPDATE work_orders SET content_digest = NULL WHERE id = ?").run(first.order.id);
      });
      expect(store.getOrder(first.order.id)?.contentDigest).toBeNull();

      const replay = store.createOrder(baseOrder({ requestKey: "digest-req" }));
      expect(replay.created).toBe(false);
      expect(replay.order.id).toBe(first.order.id);

      const expectedDigest = computeOrderContentDigest({
        objective: first.order.objective,
        context: first.order.context,
        targetKind: first.order.targetKind,
        targetBotId: first.order.targetBotId,
        serverId: first.order.serverId,
        workspaceId: first.order.workspaceId,
        linkId: first.order.linkId,
      });
      expect(replay.order.contentDigest).toBeNull();
      try {
        store.createOrder(baseOrder({ requestKey: "digest-req", objective: "Modified objective" }));
        expect.unreachable("conflicting content must be rejected even when digest is NULL");
      } catch (error) {
        expect((error as ControlPlaneError).code).toBe("REQUEST_KEY_CONFLICT");
      }
      expect(expectedDigest).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      store.close();
    }
  });

  it("validates parentOrderId existence and self-reference before insert", () => {
    const store = createStore();
    try {
      try {
        store.createOrder(baseOrder({ parentOrderId: "wo_missing0000" }));
        expect.unreachable("missing parent must fail");
      } catch (error) {
        expect(error).toBeInstanceOf(ControlPlaneError);
        expect((error as ControlPlaneError).code).toBe("NOT_FOUND");
      }
      try {
        store.createOrder(baseOrder({ id: "wo_selfparent01", parentOrderId: "wo_selfparent01" }));
        expect.unreachable("self parent must fail");
      } catch (error) {
        expect(error).toBeInstanceOf(ControlPlaneError);
        expect((error as ControlPlaneError).code).toBe("VALIDATION");
      }
      const parent = store.createOrder(baseOrder()).order;
      const child = store.createOrder(baseOrder({ parentOrderId: parent.id })).order;
      expect(child.parentOrderId).toBe(parent.id);
    } finally {
      store.close();
    }
  });

  it("deduplicates acceptance evidence and rejects over-limit merges with ControlPlaneError", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder()).order;
      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });
      store.settleRun({
        runId: run.runId,
        state: "succeeded",
        summary: "done",
        evidence: [{ kind: "note", text: "receipt evidence" }],
      });
      const accepted = store.acceptOrder(order.id, {
        by: "user",
        evidence: [
          { kind: "note", text: "receipt evidence" },
          { kind: "note", text: "receipt evidence" },
          { kind: "test", text: "vitest passed" },
        ],
      });
      expect(accepted.acceptance.evidence.map((item) => item.text)).toEqual([
        "receipt evidence",
        "vitest passed",
      ]);

      const secondOrder = store.createOrder(baseOrder()).order;
      const secondStarted = store.startRun({ orderId: secondOrder.id, adapter: "local_bot" });
      store.settleRun({ runId: secondStarted.run.runId, state: "succeeded", summary: "done" });
      const overflow = Array.from({ length: WORK_ORDER_EVIDENCE_LIMIT + 1 }, (_, index) => ({
        kind: "note" as const,
        text: `entry-${index}`,
      }));
      try {
        store.acceptOrder(secondOrder.id, { by: "user", evidence: overflow });
        expect.unreachable("over-limit acceptance must be rejected");
      } catch (error) {
        expect(error).toBeInstanceOf(ControlPlaneError);
        expect((error as ControlPlaneError).code).toBe("VALIDATION");
        expect((error as Error).message).toContain("exceeds");
      }
    } finally {
      store.close();
    }
  });

  it("conflicts requestKey reuse when dependsOn or maxAttempts change", () => {
    const store = createStore();
    try {
      const depA = store.createOrder(baseOrder({ objective: "Dependency A" })).order;
      const depB = store.createOrder(baseOrder({ objective: "Dependency B" })).order;

      const first = store.createOrder(
        baseOrder({
          requestKey: "deps-req",
          dependsOn: [depA.id, depB.id],
          maxAttempts: 2,
        }),
      );
      expect(first.created).toBe(true);

      // dependsOn 顺序不同但集合相同：摘要按排序后比较，不冲突
      const reordered = store.createOrder(
        baseOrder({
          requestKey: "deps-req",
          dependsOn: [depB.id, depA.id],
          maxAttempts: 2,
        }),
      );
      expect(reordered.created).toBe(false);
      expect(reordered.order.id).toBe(first.order.id);

      try {
        store.createOrder(
          baseOrder({ requestKey: "deps-req", dependsOn: [depA.id], maxAttempts: 2 }),
        );
        expect.unreachable("changing dependsOn must conflict");
      } catch (error) {
        expect(error).toBeInstanceOf(ControlPlaneError);
        expect((error as ControlPlaneError).code).toBe("REQUEST_KEY_CONFLICT");
      }

      try {
        store.createOrder(
          baseOrder({
            requestKey: "deps-req",
            dependsOn: [depA.id, depB.id],
            maxAttempts: 3,
          }),
        );
        expect.unreachable("changing maxAttempts must conflict");
      } catch (error) {
        expect(error).toBeInstanceOf(ControlPlaneError);
        expect((error as ControlPlaneError).code).toBe("REQUEST_KEY_CONFLICT");
      }

      // content_digest 为 NULL 的旧行重算时同样读取 DB 依赖与 maxAttempts
      withRawDb(store.path, (db) => {
        db.prepare("UPDATE work_orders SET content_digest = NULL WHERE id = ?").run(first.order.id);
      });
      const sameAgain = store.createOrder(
        baseOrder({
          requestKey: "deps-req",
          dependsOn: [depA.id, depB.id],
          maxAttempts: 2,
        }),
      );
      expect(sameAgain.created).toBe(false);
      try {
        store.createOrder(
          baseOrder({ requestKey: "deps-req", dependsOn: [depA.id, depB.id], maxAttempts: 1 }),
        );
        expect.unreachable("NULL digest replay with a different maxAttempts must conflict");
      } catch (error) {
        expect((error as ControlPlaneError).code).toBe("REQUEST_KEY_CONFLICT");
      }
    } finally {
      store.close();
    }
  });

  it("recovers order to ready when worker_question gate is created on the maxAttempts-th attempt, while failing genuinely exhausted orders", () => {
    const store = createStore();
    try {
      // 场景 1：maxAttempts=1，唯一一次尝试发起 worker_question 门禁 -> 解决后应恢复为 ready 并可继续执行
      const singleAttempt = store.createOrder(baseOrder({ maxAttempts: 1 })).order;
      const firstRun = store.startRun({ orderId: singleAttempt.id, adapter: "local_bot" }).run;
      const gate = store.createGate({
        orderId: singleAttempt.id,
        kind: "worker_question",
        question: "Proceed?",
        options: ["yes", "no"],
      });
      const resolved = store.resolveGate({ gateId: gate.gate.gateId, value: "yes" });
      expect(resolved.order.status).toBe("ready");
      expect(resolved.order.activeRunId).toBeNull();
      expect(resolved.delivery?.kind).toBe("gate_resolved");
      expect(store.getRun(firstRun.runId)?.state).toBe("abandoned");
      expect(store.listReadyOrders().map((order) => order.id)).toContain(singleAttempt.id);

      // 恢复后可以再次检出并启动执行；若此次真正失败才转 failed
      const resumed = store.startRun({ orderId: singleAttempt.id, adapter: "local_bot" }).run;
      const settledFail = store.settleRun({
        runId: resumed.runId,
        state: "failed",
        summary: "Real failure after resume",
      });
      expect(settledFail.order.status).toBe("failed");

      // 场景 2：maxAttempts=2，第 1 次真正失败，第 2 次（最后一次）提门禁 -> 解决后恢复为 ready 并可继续执行
      const twoAttempts = store.createOrder(baseOrder({ maxAttempts: 2 })).order;
      const r1 = store.startRun({ orderId: twoAttempts.id, adapter: "local_bot" }).run;
      expect(
        store.settleRun({ runId: r1.runId, state: "failed", summary: "attempt 1 fail" }).order
          .status,
      ).toBe("ready");
      store.startRun({ orderId: twoAttempts.id, adapter: "local_bot", retryOfRunId: r1.runId });
      const gate2 = store.createGate({
        orderId: twoAttempts.id,
        kind: "worker_question",
        question: "Confirm retry step?",
        options: ["yes"],
      });
      const resolved2 = store.resolveGate({ gateId: gate2.gate.gateId, value: "yes" });
      expect(resolved2.order.status).toBe("ready");
      expect(store.listReadyOrders().map((order) => order.id)).toContain(twoAttempts.id);
      const r3 = store.startRun({ orderId: twoAttempts.id, adapter: "local_bot" }).run;
      expect(
        store.settleRun({ runId: r3.runId, state: "succeeded", summary: "completed" }).order.status,
      ).toBe("awaiting_review");

      // 场景 3：此前已经因真正执行失败耗尽尝试且无门禁待恢复运行，最后门禁解决后转 failed
      const at = "2027-01-01T00:00:00.000Z";
      const exhaustedTask = TaskSchema.parse({
        taskId: "t-eeeeeeee1111",
        objective: "Already exhausted before gate",
        context: "",
        targetBotId: "coder",
        requester: { kind: "user" },
        requestKey: null,
        dependsOn: [],
        maxAttempts: 1,
        status: "waiting-gate",
        blockedReason: null,
        result: null,
        acceptance: null,
        activeDispatchId: null,
        attempts: [
          {
            dispatchId: "d-eeeeeeee1111",
            taskId: "t-eeeeeeee1111",
            index: 1,
            agentId: "agent-1",
            placement: { kind: "bot-home" },
            state: "failed",
            retryOf: null,
            startedAt: at,
            settledAt: at,
            heartbeatAt: null,
          },
        ],
        gates: [
          {
            gateId: "g-eeeeeeee1111",
            taskId: "t-eeeeeeee1111",
            question: "Still proceed?",
            options: ["yes"],
            status: "pending",
            interactionId: "int-eeeeeeee1111",
            chatId: null,
            resolution: null,
            createdAt: at,
          },
        ],
        createdAt: at,
        updatedAt: at,
      });
      store.projectLocalTask(projectLocalTask(exhaustedTask));
      const exhaustedResolved = store.resolveGate({ gateId: "g-eeeeeeee1111", value: "yes" });
      expect(exhaustedResolved.order.status).toBe("failed");
      expect(exhaustedResolved.order.result?.summary).toContain("1 attempts");
      expect(store.listReadyOrders().map((order) => order.id)).not.toContain("t-eeeeeeee1111");
    } finally {
      store.close();
    }
  });

  it("supports offset-only pagination and ignores non-finite limits", () => {
    const store = createStore();
    try {
      for (let index = 0; index < 4; index += 1) {
        store.createOrder(baseOrder({ objective: `Paged order ${index}` }));
      }
      const all = store.listOrders();
      expect(all).toHaveLength(4);
      expect(store.listOrders({ offset: 1 })).toEqual(all.slice(1));
      expect(store.listOrders({ limit: 2, offset: 1 })).toEqual(all.slice(1, 3));
      expect(store.listOrders({ limit: 2.9, offset: 1.2 })).toEqual(all.slice(1, 3));
      expect(store.listOrders({ limit: Number.NaN, offset: 2 })).toEqual(all.slice(2));
      expect(store.listOrders({ offset: Number.POSITIVE_INFINITY })).toHaveLength(4);
      expect(store.listOrders({ offset: -3 })).toEqual(all);
    } finally {
      store.close();
    }
  });

  it("rejects terminal states in startRun and non-terminal states in settleRun", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder()).order;
      for (const terminal of ["succeeded", "failed", "abandoned"] as const) {
        try {
          store.startRun({
            orderId: order.id,
            adapter: "local_bot",
            state: terminal as never,
          });
          expect.unreachable("startRun must reject terminal initial state");
        } catch (error) {
          expect(error).toBeInstanceOf(ControlPlaneError);
          expect((error as ControlPlaneError).code).toBe("VALIDATION");
        }
      }
      expect(store.getOrder(order.id)?.status).toBe("ready");
      expect(store.getOrderDetail(order.id)?.runs).toHaveLength(0);

      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });
      try {
        store.settleRun({ runId: run.runId, state: "running" as never });
        expect.unreachable("settleRun must reject non-terminal state");
      } catch (error) {
        expect(error).toBeInstanceOf(ControlPlaneError);
        expect((error as ControlPlaneError).code).toBe("VALIDATION");
      }
      expect(store.getRun(run.runId)?.state).toBe("dispatched");
      expect(store.getOrder(order.id)?.status).toBe("running");
    } finally {
      store.close();
    }
  });

  it("synthesizes and persists acceptance for accepted orders projected without acceptance_json", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder()).order;
      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });
      store.settleRun({
        runId: run.runId,
        state: "succeeded",
        summary: "done",
        evidence: [{ kind: "test", text: "vitest passed", verification: "runtime_verified" }],
      });
      // 通过公开远端派发投影构造 status=accepted 且 acceptance_json=NULL 的场景
      const at = "2027-01-01T00:00:00.000Z";
      const acceptedDispatch = DispatchSchema.parse({
        id: "dsp_9191919191919191",
        linkId: "lnk-acc",
        projectName: "shop",
        env: "dev",
        botId: "coder",
        chatId: "chat-1",
        serverId: "srv-1",
        hostLabel: "dev-1",
        workspaceId: "ws-1",
        workspaceName: "main",
        agentId: "ag-1",
        provider: "mock",
        title: "Projected accepted dispatch",
        task: "Run",
        idempotencyKey: "acc-replay-k1",
        digest: "a".repeat(64),
        purpose: "task",
        state: "done",
        stateReason: null,
        turns: 1,
        followUps: 0,
        pendingPermission: null,
        lastReply: "done",
        misses: 0,
        offlineSince: null,
        offlineNotified: false,
        notices: [
          {
            messageId: "msg-acc-1",
            state: "done",
            text: "done",
            sent: true,
            orphaned: false,
            at,
          },
        ],
        createdAt: at,
        updatedAt: at,
      });
      store.projectRemoteDispatches([projectDispatch(acceptedDispatch)]);
      expect(store.getOrder(acceptedDispatch.id)?.status).toBe("accepted");
      expect(store.getOrder(acceptedDispatch.id)?.acceptance).toBeNull();

      const replayed = store.acceptOrder(acceptedDispatch.id, {
        by: "migrated",
        note: "projected acceptance",
        now: "2027-01-01T08:00:00.000Z",
      });
      expect(replayed.order.status).toBe("accepted");
      expect(replayed.order.acceptance).not.toBeNull();
      expect(replayed.acceptance.by).toBe("migrated");
      expect(replayed.acceptance.note).toBe("projected acceptance");
      expect(replayed.acceptance.at).toBe("2027-01-01T08:00:00.000Z");
      expect(replayed.acceptance.evidence[0]?.verification).toBe("runtime_verified");
      expect(WorkOrderAcceptanceSchema.safeParse(replayed.acceptance).success).toBe(true);

      // 已补持久化后再次重放直接返回持久化的 acceptance
      const again = store.acceptOrder(acceptedDispatch.id, { by: "other" });
      expect(again.acceptance.by).toBe("migrated");
    } finally {
      store.close();
    }
  });

  it("cancels pending policy_approval gates on block without hiding worker_question gates", () => {
    const store = createStore();
    try {
      const policyOrder = store.createOrder(baseOrder()).order;
      const policyGate = store.createGate({
        orderId: policyOrder.id,
        kind: "policy_approval",
        question: "Approve prod dispatch?",
        options: ["Approve", "Reject"],
      });
      store.blockOrder(policyOrder.id, "Waiting for staging host");
      expect(store.listPendingGates(policyOrder.id)).toHaveLength(0);
      const cancelledGate = store
        .getOrderDetail(policyOrder.id)
        ?.gates.find((gate) => gate.gateId === policyGate.gate.gateId);
      expect(cancelledGate?.status).toBe("cancelled");
      expect(cancelledGate?.resolvedAt).not.toBeNull();
      // 政策门禁被取消后，订单可正常 unblock
      expect(store.unblockOrder(policyOrder.id).status).toBe("ready");

      const questionOrder = store.createOrder(baseOrder()).order;
      const questionGate = store.createGate({
        orderId: questionOrder.id,
        kind: "worker_question",
        question: "Which backend?",
        options: ["sqlite", "memory"],
      });
      store.blockOrder(questionOrder.id, "Blocked while asking");
      const questionGateAfter = store
        .getOrderDetail(questionOrder.id)
        ?.gates.find((gate) => gate.gateId === questionGate.gate.gateId);
      expect(questionGateAfter?.status).toBe("pending");
      expect(() => store.unblockOrder(questionOrder.id)).toThrowError(/gate is still pending/i);
    } finally {
      store.close();
    }
  });

  it("abandons active runs for every gate kind including policy_approval", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder()).order;
      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });
      const created = store.createGate({
        orderId: order.id,
        kind: "policy_approval",
        question: "Approve prod dispatch?",
        options: ["Approve", "Reject"],
      });
      expect(created.order.status).toBe("waiting_gate");
      expect(created.order.activeRunId).toBeNull();
      expect(store.getRun(run.runId)?.state).toBe("abandoned");
      const runs = store.getOrderDetail(order.id)?.runs ?? [];
      expect(runs.every((item) => item.state !== "running")).toBe(true);
    } finally {
      store.close();
    }
  });

  it("downgrades forged runtime_verified evidence to self_reported and redacts secrets in settleRun and acceptOrder", () => {
    const store = createStore();
    try {
      const order = store.createOrder(baseOrder()).order;
      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });
      const settled = store.settleRun({
        runId: run.runId,
        state: "succeeded",
        summary: "Deployed with token=sk_secret_12345",
        remaining: "Verify api_key=key_secret_67890",
        evidence: [
          {
            kind: "command",
            text: "curl -H 'Authorization: Bearer secret_bearer_tok_12345'",
            verification: "runtime_verified",
          },
        ],
      });
      expect(settled.receipt?.summary).not.toContain("sk_secret_12345");
      expect(settled.receipt?.remaining).not.toContain("key_secret_67890");
      expect(settled.receipt?.evidence[0]?.verification).toBe("self_reported");
      expect(settled.receipt?.evidence[0]?.text).not.toContain("secret_bearer_tok_12345");
      expect(settled.order.result?.evidence[0]?.verification).toBe("self_reported");

      const accepted = store.acceptOrder(order.id, {
        by: "user",
        note: "Checked with password=my_super_pw",
        evidence: [
          {
            kind: "note",
            text: "forged runtime check token=secret_acc_999",
            verification: "runtime_verified",
          },
        ],
      });
      expect(accepted.acceptance.note).not.toContain("my_super_pw");
      expect(accepted.acceptance.evidence).toHaveLength(2);
      expect(
        accepted.acceptance.evidence.every((item) => item.verification === "self_reported"),
      ).toBe(true);
      expect(accepted.acceptance.evidence[1]?.text).not.toContain("secret_acc_999");
    } finally {
      store.close();
    }
  });

  it("rejects createGate in awaiting_review or blocked states", () => {
    const store = createStore();
    try {
      const reviewOrder = store.createOrder(baseOrder({ status: "awaiting_review" })).order;
      expect(() =>
        store.createGate({
          orderId: reviewOrder.id,
          kind: "worker_question",
          question: "Too late?",
        }),
      ).toThrowError(ControlPlaneError);

      const blockedOrder = store.createOrder(baseOrder({ status: "blocked" })).order;
      expect(() =>
        store.createGate({
          orderId: blockedOrder.id,
          kind: "worker_question",
          question: "Blocked?",
        }),
      ).toThrowError(ControlPlaneError);
    } finally {
      store.close();
    }
  });

  it("protects waiting_gate and blocked states in updateRun and recordHeartbeat, validates renewLease, and throws CONFLICT on duplicate id", () => {
    const store = createStore();
    try {
      const dup = store.createOrder(baseOrder({ id: "wo_dup_pk_0001" })).order;
      try {
        store.createOrder(baseOrder({ id: dup.id, objective: "Duplicate PK" }));
        expect.unreachable("duplicate primary key must throw CONFLICT");
      } catch (error) {
        expect(error).toBeInstanceOf(ControlPlaneError);
        expect((error as ControlPlaneError).code).toBe("CONFLICT");
      }

      // renewLease 校验未过期及 ready + activeRunId===null
      const t0 = new Date("2027-01-01T00:00:00.000Z");
      const tExpired = new Date("2027-01-01T00:02:00.000Z");
      store.acquireLease(dup.id, "owner-1", 30_000, t0);
      expect(() => store.renewLease(dup.id, "owner-1", 30_000, tExpired)).toThrowError(
        ControlPlaneError,
      );

      // updateRun / recordHeartbeat 不覆盖 waiting_gate / blocked
      const order = store.createOrder(baseOrder()).order;
      const { run } = store.startRun({ orderId: order.id, adapter: "local_bot" });
      store.createGate({
        orderId: order.id,
        kind: "worker_question",
        question: "Need input",
      });
      expect(store.getOrder(order.id)?.status).toBe("waiting_gate");
      store.recordHeartbeat(run.runId, "2027-01-01T00:05:00.000Z");
      expect(store.getOrder(order.id)?.status).toBe("waiting_gate");

      // 在测试中通过原始连接把 waiting_gate 对应的 active_run_id 构造为仍在指向，验证保护分支
      withRawDb(store.path, (db) => {
        db.prepare("UPDATE work_orders SET active_run_id = ? WHERE id = ?").run(
          run.runId,
          order.id,
        );
        db.prepare("UPDATE execution_runs SET state = 'running' WHERE run_id = ?").run(run.runId);
      });
      store.updateRun(run.runId, { state: "running" });
      expect(store.getOrder(order.id)?.status).toBe("waiting_gate");
      store.recordHeartbeat(run.runId, "2027-01-01T00:06:00.000Z");
      expect(store.getOrder(order.id)?.status).toBe("waiting_gate");
    } finally {
      store.close();
    }
  });
});
