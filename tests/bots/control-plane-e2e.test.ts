import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DispatchSchema } from "../../shared/bots/projects";
import { TaskSchema } from "../../shared/bots/tasks";
import { ControlPlaneRuntime } from "../../server/bots/control-plane/runtime";
import { BotsHost } from "../../server/bots/host";
import { registerControlPlane } from "../../server/bots/registration/control-plane";
import { RemoteServices } from "../../server/bots/remote";
import { tasksEnabled } from "../../server/bots/tasks";
import type { RemoteHosts } from "../../server/bots/remote/hosts";
import { makeBot } from "./helpers";

type RpcHandler = (input: unknown, context: unknown) => Promise<unknown> | unknown;

const tempDirs: string[] = [];
const previousPaseoHome = process.env.PASEO_HOME;
const previousTasksFlag = process.env.PASEO_BOTS_TASKS;

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "toolkit-cp-e2e-"));
  tempDirs.push(dir);
  process.env.PASEO_HOME = dir;
  return dir;
}

afterEach(async () => {
  if (previousPaseoHome === undefined) delete process.env.PASEO_HOME;
  else process.env.PASEO_HOME = previousPaseoHome;
  if (previousTasksFlag === undefined) delete process.env.PASEO_BOTS_TASKS;
  else process.env.PASEO_BOTS_TASKS = previousTasksFlag;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

function createFakeServer() {
  const handlers = new Map<string, RpcHandler>();
  const server = {
    handle: (contract: { name: string }, handler: RpcHandler) => {
      handlers.set(contract.name, handler);
    },
  };
  return { server: server as never, handlers };
}

describe("Distributed Work Control Plane E2E", () => {
  it("runs legacy migration -> prod policy gate -> approval -> runtime_verified receipt -> host breaker -> DAG checkout", async () => {
    delete process.env.PASEO_BOTS_TASKS;
    expect(tasksEnabled()).toBe(true);

    const dataDir = await makeTempDir();
    const at = "2027-01-01T10:00:00.000Z";

    // 1. Seed legacy JSON data before starting ControlPlaneRuntime.
    await mkdir(join(dataDir, "projects"), { recursive: true });
    const legacyTask = TaskSchema.parse({
      taskId: "t-a1b2c3d4e5f6",
      objective: "Verify legacy staging deployment",
      context: "Legacy task before upgrade",
      targetBotId: "bot-lead",
      requester: { kind: "user" },
      requestKey: "legacy-req-1",
      dependsOn: [],
      maxAttempts: 3,
      status: "completed",
      blockedReason: null,
      result: { summary: "Legacy check ok", files: ["deploy.yml"], evidence: ["curl 200 OK"] },
      acceptance: null,
      activeDispatchId: null,
      attempts: [
        {
          dispatchId: "d-111122223333",
          taskId: "t-a1b2c3d4e5f6",
          index: 1,
          agentId: "agent-legacy-1",
          placement: { kind: "bot-home" },
          state: "succeeded",
          retryOf: null,
          startedAt: at,
          settledAt: at,
          heartbeatAt: at,
        },
      ],
      gates: [],
      createdAt: at,
      updatedAt: at,
    });
    const legacyDispatch = DispatchSchema.parse({
      id: "dsp_aaaabbbbccccdddd",
      botId: "bot-lead",
      chatId: "chat-lead-1",
      linkId: "lnk-dev",
      serverId: "srv-dev",
      hostLabel: "dev-box",
      projectId: "proj-shop",
      projectName: "shop",
      env: "dev",
      workspaceId: "ws-dev",
      workspaceName: "main",
      agentId: "agent-dev-1",
      provider: "claude",
      title: "Legacy dev migration check",
      task: "Run tests on dev",
      idempotencyKey: "legacy-dsp-1",
      digest: "digest-legacy-1",
      purpose: "task",
      state: "done",
      stateReason: null,
      turns: 2,
      followUps: 0,
      lastReply: "All dev checks passed",
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      notices: [
        {
          messageId: "msg-legacy-1",
          state: "done",
          text: "Dev check finished",
          at,
          sent: true,
        },
      ],
      createdAt: at,
      updatedAt: at,
    });
    await writeFile(
      join(dataDir, "tasks.json"),
      JSON.stringify({ version: 1, tasks: [legacyTask], receipts: [] }),
    );
    await writeFile(join(dataDir, "inbox.json"), JSON.stringify({ version: 1, deliveries: [] }));
    await writeFile(
      join(dataDir, "projects", "dispatches.json"),
      JSON.stringify({ version: 1, dispatches: [legacyDispatch] }),
    );

    const runtime = new ControlPlaneRuntime({ dataDir });
    try {
      const migrated = await runtime.start();
      expect(migrated.migrated).toBe(true);
      expect(migrated.backupDir).toBeTruthy();
      expect(migrated.backupDir).toContain(join("migrations", "v1-backup-"));
      await expect(access(join(migrated.backupDir!, "tasks.json"))).resolves.toBeUndefined();
      await expect(
        access(join(migrated.backupDir!, "projects", "dispatches.json")),
      ).resolves.toBeUndefined();
      expect(migrated.counts.tasks).toBe(1);
      expect(migrated.counts.dispatches).toBe(1);

      // Register RPC surface onto a BotsHost wired with RemoteServices.
      const host = new BotsHost({
        read: async () => ({
          status: "ready" as const,
          revision: "1",
          values: { bots: [makeBot({ id: "bot-lead", name: "Lead" })] },
        }),
        subscribe: () => () => {},
      } as never);
      host.attachControlPlane(runtime);
      const remote = new RemoteServices(host, {
        policy: runtime.policy,
        presence: runtime.presence,
        onDispatchSaved: (rows) => runtime.syncRemoteDispatches(rows),
      });
      host.attachRemote(remote);

      const { server, handlers } = createFakeServer();
      registerControlPlane(server, { host, attach: () => {} });
      expect(handlers.size).toBe(11);

      // 2. Prod write policy gate blocks unapproved write & writes redacted audit entry.
      const decision = runtime.policy.checkAndGate({
        action: "project_dispatch",
        requester: { kind: "bot", botId: "bot-lead", agentId: "chat-lead-1" },
        targetKind: "remote_agent",
        targetBotId: "bot-lead",
        linkId: "lnk-prod",
        linkAllow: ["dispatch", "manage"],
        serverId: "srv-prod",
        hostLabel: "prod-eu",
        projectName: "shop",
        env: "prod",
        workspaceId: "ws-prod",
        workspaceName: "prod-main",
        taskText: "Rotate payment webhook api_key=sk_live_secret999",
        requestedIntent: "write",
        chatId: "chat-lead-1",
      });
      expect(decision.verdict).toBe("require_approval");
      if (decision.verdict !== "require_approval") throw new Error("expected require_approval");
      const pendingBefore = (await handlers.get("bots.policy.pending.list")!({}, {})) as {
        approvals: { gate: { gateId: string; policySnapshot?: { taskSummary: string } } }[];
      };
      expect(pendingBefore.approvals).toHaveLength(1);
      expect(pendingBefore.approvals[0]!.gate.policySnapshot?.taskSummary).not.toContain(
        "sk_live_secret999",
      );

      // 3. User approves the prod write gate via RPC.
      const decided = (await handlers.get("bots.policy.decide")!(
        { gateId: decision.gate.gateId, decision: "approve", note: "Approved for prod window" },
        {},
      )) as { gate: { status: string }; order: { status: string } };
      expect(decided.gate.status).toBe("resolved");
      expect(decided.order.status).toBe("ready");

      // 4. Remote dispatch settles -> projected with deterministic runtime_verified receipt.
      const prodDispatch = DispatchSchema.parse({
        id: "dsp_1111222233334444",
        botId: "bot-lead",
        chatId: "chat-lead-1",
        linkId: "lnk-prod",
        serverId: "srv-prod",
        hostLabel: "prod-eu",
        projectId: "proj-shop",
        projectName: "shop",
        env: "prod",
        workspaceId: "ws-prod",
        workspaceName: "prod-main",
        agentId: "agent-prod-42",
        provider: "claude",
        title: "Rotate prod payment webhook",
        task: "Apply rotation and verify 200 OK",
        idempotencyKey: "prod-rot-1",
        digest: "digest-prod-1",
        purpose: "task",
        state: "done",
        stateReason: null,
        turns: 3,
        followUps: 0,
        lastReply: "Rotation complete, token=secret_abc_123 verified 200 OK",
        misses: 0,
        offlineSince: null,
        offlineNotified: false,
        notices: [
          {
            messageId: "msg-prod-1",
            state: "done",
            text: "Prod rotation finished",
            at: "2027-01-01T10:05:00.000Z",
            sent: false,
          },
        ],
        createdAt: "2027-01-01T10:02:00.000Z",
        updatedAt: "2027-01-01T10:05:00.000Z",
      });
      runtime.syncRemoteDispatches([prodDispatch]);
      // Re-syncing the same dispatch must remain idempotent with exactly 1 receipt.
      runtime.syncRemoteDispatches([prodDispatch]);

      const prodDetail = (await handlers.get("bots.control-plane.orders.get")!(
        { orderId: prodDispatch.id },
        {},
      )) as {
        detail: {
          order: { status: string; result?: { summary: string } };
          receipts: {
            id: string;
            summary: string;
            evidence: { verification?: string; text: string }[];
          }[];
        };
      };
      expect(prodDetail.detail.order.status).toBe("awaiting_review");
      expect(prodDetail.detail.receipts).toHaveLength(1);
      expect(prodDetail.detail.receipts[0]!.summary).not.toContain("secret_abc_123");
      expect(prodDetail.detail.receipts[0]!.evidence[0]!.verification).toBe("runtime_verified");
      expect(prodDetail.detail.receipts[0]!.evidence[0]!.text).toContain("prod-eu");

      // 5. Host presence probe + failure breaker + reset-breaker RPC.
      const fakeHosts: Pick<RemoteHosts, "list" | "use"> = {
        list: vi
          .fn()
          .mockResolvedValue([
            { serverId: "srv-prod", label: "prod-eu", self: false, status: "online" },
          ]),
        use: vi.fn().mockRejectedValue(new Error("connect ETIMEDOUT")),
      };
      await runtime.refreshHostPresence(fakeHosts);
      await runtime.refreshHostPresence(fakeHosts, { force: true });
      await runtime.refreshHostPresence(fakeHosts, { force: true });
      expect(runtime.presence.canScan("srv-prod").allowed).toBe(false);

      const resetRes = (await handlers.get("bots.control-plane.hosts.reset-breaker")!(
        { serverId: "srv-prod" },
        {},
      )) as { host: { consecutiveFailures: number; nextScanAfter: string | null } };
      expect(resetRes.host.consecutiveFailures).toBe(0);
      expect(resetRes.host.nextScanAfter).toBeNull();
      expect(runtime.presence.canScan("srv-prod").allowed).toBe(true);

      // 6. DAG dependency workflow & exclusive atomic checkout.
      const { order: orderA } = runtime.store.createOrder({
        kind: "orchestrated",
        objective: "Build release bundle",
        requester: { kind: "user" },
        targetKind: "local_bot",
        targetBotId: "bot-lead",
        requestKey: "dag-a",
      });
      const { order: orderB } = runtime.store.createOrder({
        kind: "orchestrated",
        objective: "Smoke-test release bundle",
        requester: { kind: "user" },
        targetKind: "local_bot",
        targetBotId: "bot-lead",
        requestKey: "dag-b",
        dependsOn: [orderA.id],
      });

      // Only orderA (and the approved prod order) are ready; orderB is blocked on orderA.
      // Cancel the approved prod policy placeholder order so only DAG orders are ready.
      runtime.store.cancelOrder(decision.order.id, "executed separately");

      const checkedOutA = runtime.checkoutNextReadyOrder({
        owner: "coord-1",
        botId: "bot-lead",
      });
      expect(checkedOutA?.id).toBe(orderA.id);
      // Concurrent coordinator cannot check out orderA (leased) or orderB (unmet dep).
      const concurrent = runtime.checkoutNextReadyOrder({
        owner: "coord-2",
        botId: "bot-lead",
      });
      expect(concurrent).toBeNull();

      // Run and settle orderA, then accept via RPC -> unblocks orderB.
      const { run: runA } = runtime.store.startRun({
        orderId: orderA.id,
        adapter: "local_bot",
        leaseOwner: "coord-1",
      });
      runtime.store.settleRun({
        runId: runA.runId,
        state: "succeeded",
        summary: "Bundle built cleanly",
        evidence: [
          { kind: "command", text: "npm run build -> exit 0", verification: "runtime_verified" },
        ],
      });
      const acceptedA = (await handlers.get("bots.control-plane.orders.action")!(
        { action: "accept", orderId: orderA.id, by: "user" },
        {},
      )) as { order: { status: string }; unblockedOrderIds?: string[] };
      expect(acceptedA.order.status).toBe("accepted");
      expect(acceptedA.unblockedOrderIds).toEqual([orderB.id]);

      const checkedOutB = runtime.checkoutNextReadyOrder({
        owner: "coord-2",
        botId: "bot-lead",
      });
      expect(checkedOutB?.id).toBe(orderB.id);

      // 7. Summary RPC reflects migrated state, host presence, and group counts.
      const summary = (await handlers.get("bots.control-plane.summary")!({}, {})) as {
        legacyMigrated: boolean;
        pendingPolicyApprovals: number;
        hostPresence: { serverId: string }[];
        countsByGroup: { action: number; active: number; review: number; finished: number };
      };
      expect(summary.legacyMigrated).toBe(true);
      expect(summary.pendingPolicyApprovals).toBe(0);
      expect(summary.hostPresence.some((h) => h.serverId === "srv-prod")).toBe(true);
      expect(summary.countsByGroup.review).toBeGreaterThanOrEqual(2);
      expect(summary.countsByGroup.finished).toBeGreaterThanOrEqual(2);
    } finally {
      await runtime.close();
    }
  });
});
