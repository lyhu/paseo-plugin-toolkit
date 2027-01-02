import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  controlPlaneCreateOrderRpc,
  controlPlaneGateResolveRpc,
  controlPlaneGetOrderRpc,
  controlPlaneListOrdersRpc,
  controlPlaneOrderActionRpc,
  controlPlaneSummaryRpc,
} from "../../shared/bots/rpc/control-plane";
import {
  policyAuditListRpc,
  policyDecideRpc,
  policyPendingListRpc,
} from "../../shared/bots/rpc/policy";
import { BOT_LABEL } from "../../shared/bots/bot";
import { DispatchSchema } from "../../shared/bots/projects";
import { TaskSchema } from "../../shared/bots/tasks";
import { toolkitSettings } from "../../shared/settings/plugin";
import { DEFAULT_CHAT_CACHE_TTL_MS } from "../../server/bots/control-plane/chat-cache";
import { ControlPlaneRuntime } from "../../server/bots/control-plane/runtime";
import { ControlPlaneError } from "../../server/bots/control-plane/store";
import { BotsHost } from "../../server/bots/host";
import { listPendingWork } from "../../server/bots/pending";
import registerBots from "../../server/bots/register";
import { registerControlPlane } from "../../server/bots/registration/control-plane";
import type { RemoteHosts } from "../../server/bots/remote/hosts";
import { DispatchStore } from "../../server/bots/remote/stores";
import { makeBot } from "./helpers";

const tempDirs: string[] = [];
const runtimes: ControlPlaneRuntime[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "paseo-cp-runtime-"));
  tempDirs.push(dir);
  return dir;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

afterEach(async () => {
  for (const rt of runtimes.splice(0)) await rt.close();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
  vi.unstubAllEnvs();
});

describe("ControlPlaneRuntime & RPC registration", () => {
  it("runs zero-data-loss legacy migration on start and projects live DispatchStore writes", async () => {
    const dataDir = createTempDir();
    mkdirSync(join(dataDir, "projects"), { recursive: true });
    writeFileSync(
      join(dataDir, "projects", "dispatches.json"),
      JSON.stringify({
        version: 1,
        dispatches: [
          {
            id: "dsp_1111111111111111",
            linkId: "lnk_legacy01",
            projectName: "shop",
            env: "dev",
            botId: "bot-ops",
            chatId: "chat-ops",
            serverId: "srv-dev",
            hostLabel: "dev-1",
            workspaceId: "ws-1",
            workspaceName: "main",
            agentId: "ag-1",
            provider: "mock/mock-1",
            title: "Legacy job",
            task: "Build app",
            idempotencyKey: "k1",
            digest: sha256("k1"),
            purpose: "task",
            state: "running",
            stateReason: null,
            turns: 1,
            followUps: 0,
            pendingPermission: null,
            lastReply: null,
            misses: 0,
            offlineSince: null,
            offlineNotified: false,
            notices: [],
            createdAt: "2027-01-01T00:00:00.000Z",
            updatedAt: "2027-01-01T00:01:00.000Z",
          },
        ],
      }),
    );

    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    const migration = await cp.start();
    expect(migration.migrated).toBe(true);
    expect(migration.counts.dispatches).toBe(1);
    expect(cp.store.getOrder("dsp_1111111111111111")?.status).toBe("running");

    // Live DispatchStore write projects seamlessly into control-plane.sqlite
    const dispatches = new DispatchStore(
      join(dataDir, "projects", "dispatches.json"),
      undefined,
      (rows) => cp.syncRemoteDispatches(rows),
    );
    await dispatches.patch(
      "dsp_1111111111111111",
      (row) => ({
        ...row,
        state: "done",
        lastReply: "Build succeeded",
        notices: [
          {
            messageId: "m-done-1",
            state: "done",
            text: "Build succeeded",
            sent: false,
            orphaned: true,
            at: "2027-01-01T00:05:00.000Z",
          },
        ],
      }),
      "2027-01-01T00:05:00.000Z",
    );

    const detail = cp.store.getOrderDetail("dsp_1111111111111111");
    expect(detail?.order.status).toBe("awaiting_review");
    expect(detail?.runs[0]?.state).toBe("succeeded");
    expect(detail?.deliveries.some((d) => d.orphaned)).toBe(true);
    // Orphaned delivery bumps the order into the "action" group in summary counts
    expect(cp.summary().countsByGroup.action).toBe(1);
  });

  it("handles all 9 control-plane and policy RPCs and surfaces pending policy gates in listPendingWork", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();

    const opsBot = makeBot({ id: "bot-ops", name: "Ops Bot", provider: "mock" });
    const host = new BotsHost({
      read: async () => ({
        status: "ready" as const,
        revision: "1",
        values: { bots: [opsBot] },
      }),
      subscribe: () => () => {},
    } as never);
    host.attachControlPlane(cp);

    const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
    registerControlPlane(
      {
        handle: (contract: { name: string }, handler: (i: unknown, c: unknown) => unknown) => {
          handlers.set(contract.name, handler);
        },
      } as never,
      { host, attach: () => {} },
    );
    expect(handlers.size).toBe(11);

    const call = <T>(name: string, input: unknown): T => handlers.get(name)!(input, {}) as T;

    // 1. Create two dependent work orders via RPC
    const first = call<{ order: { id: string }; created: boolean }>(
      controlPlaneCreateOrderRpc.name,
      {
        kind: "orchestrated",
        objective: "Run migrations",
        targetKind: "local_bot",
        targetBotId: opsBot.id,
        requestKey: "mig-1",
      },
    );
    expect(first.created).toBe(true);

    const second = call<{ order: { id: string }; created: boolean }>(
      controlPlaneCreateOrderRpc.name,
      {
        kind: "orchestrated",
        objective: "Smoke test",
        targetKind: "local_bot",
        targetBotId: opsBot.id,
        dependsOn: [first.order.id],
      },
    );
    expect(second.created).toBe(true);

    // 2. Simulate run completion & accept via controlPlaneOrderActionRpc -> unblocks second
    const { run } = cp.store.startRun({ orderId: first.order.id, adapter: "local_bot" });
    cp.store.settleRun({
      runId: run.runId,
      state: "succeeded",
      summary: "Migrations done",
      evidence: [{ kind: "command", text: "migrate ok", verification: "runtime_verified" }],
    });
    const accepted = call<{ order: { status: string }; unblockedOrderIds?: string[] }>(
      controlPlaneOrderActionRpc.name,
      { action: "accept", orderId: first.order.id, by: "user" },
    );
    expect(accepted.order.status).toBe("accepted");
    expect(accepted.unblockedOrderIds).toEqual([second.order.id]);

    // 3. Trigger a prod policy_approval gate -> visible in policyPendingListRpc, summary, AND listPendingWork
    const gated = cp.policy.checkAndGate({
      action: "project_dispatch",
      requester: { kind: "bot", botId: opsBot.id, agentId: "chat-ops-1" },
      targetKind: "remote_agent",
      targetBotId: opsBot.id,
      serverId: "srv-prod",
      hostLabel: "prod-1",
      projectName: "billing",
      env: "prod",
      taskText: "Deploy v3.0 to prod",
      chatId: "chat-ops-1",
    });
    expect(gated.verdict).toBe("require_approval");
    if (gated.verdict !== "require_approval") throw new Error("expected require_approval");

    const pendingApprovals = call<{ approvals: { gate: { gateId: string } }[] }>(
      policyPendingListRpc.name,
      { env: "prod" },
    );
    expect(pendingApprovals.approvals).toHaveLength(1);
    expect(pendingApprovals.approvals[0]?.gate.gateId).toBe(gated.gate.gateId);

    // Pending work aggregator surfaces the pending prod policy gate
    const pendingWork = await listPendingWork(host);
    expect(
      pendingWork.items.some(
        (item) => item.kind === "gate" && item.requestId === gated.gate.gateId,
      ),
    ).toBe(true);

    // 4. Summary & list RPCs reflect live counts
    const summary = call<{
      pendingPolicyApprovals: number;
      legacyMigrated: boolean;
      countsByGroup: { action: number; active: number; finished: number };
    }>(controlPlaneSummaryRpc.name, {});
    expect(summary.pendingPolicyApprovals).toBe(1);
    expect(summary.legacyMigrated).toBe(true);
    expect(summary.countsByGroup.action).toBe(1);
    expect(summary.countsByGroup.active).toBe(1);
    expect(summary.countsByGroup.finished).toBe(1);

    const listed = call<{ orders: unknown[] }>(controlPlaneListOrdersRpc.name, {
      botId: opsBot.id,
    });
    expect(listed.orders).toHaveLength(3);

    // 5. Resolve policy gate via policyDecideRpc -> order becomes ready and audit records decision
    const decided = call<{ gate: { status: string }; order: { status: string } }>(
      policyDecideRpc.name,
      { gateId: gated.gate.gateId, decision: "approve", note: "LGTM" },
    );
    expect(decided.gate.status).toBe("resolved");
    expect(decided.order.status).toBe("ready");

    const detail = call<{ detail: { order: { id: string } } | null; audit: unknown[] }>(
      controlPlaneGetOrderRpc.name,
      { orderId: gated.order.id },
    );
    expect(detail.detail?.order.id).toBe(gated.order.id);
    expect(detail.audit.length).toBeGreaterThanOrEqual(2);

    const auditList = call<{ entries: { ruleId: string }[] }>(policyAuditListRpc.name, {
      gateId: gated.gate.gateId,
    });
    expect(auditList.entries.some((e) => e.ruleId === "policy.user_approved")).toBe(true);

    // 6. controlPlaneGateResolveRpc also handles worker_question gates cleanly
    const workerGate = cp.store.createGate({
      orderId: second.order.id,
      kind: "worker_question",
      question: "Run against staging?",
    }).gate;
    const workerResolved = call<{ gate: { status: string }; order: { status: string } }>(
      controlPlaneGateResolveRpc.name,
      { gateId: workerGate.gateId, value: "yes" },
    );
    expect(workerResolved.gate.status).toBe("resolved");
    expect(workerResolved.order.status).toBe("ready");
  });

  it("wires ControlPlaneRuntime cleanly into registerBots enable/disable/re-enable lifecycle", async () => {
    const home = createTempDir();
    vi.stubEnv("PASEO_HOME", home);

    const state = (botsEnabled: boolean) => ({
      status: "ready" as const,
      revision: "1",
      values: toolkitSettings.schema.parse({ botsEnabled }),
    });
    let update!: (next: ReturnType<typeof state>) => Promise<void>;
    const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
    const dispose = registerBots(
      {
        handle: (contract: { name: string }, handler: never) =>
          handlers.set(contract.name, handler),
        registerSettings: ({ schema }: typeof toolkitSettings) => ({
          read: async () => ({ status: "ready", values: schema.parse({}) }),
          subscribe: () => () => {},
        }),
        addHook: () => () => {},
      } as never,
      {
        read: async () => state(false),
        subscribe: (listener) => {
          update = async (next) => {
            await listener(next);
          };
          return () => {};
        },
      },
    );

    try {
      const summaryCall = () => handlers.get(controlPlaneSummaryRpc.name)!({}, {});
      expect(() => summaryCall()).toThrow(/disabled/i);

      await update(state(true));
      expect(summaryCall()).toMatchObject({
        pendingPolicyApprovals: 0,
        pendingWorkerGates: 0,
      });

      await update(state(false));
      expect(() => summaryCall()).toThrow(/disabled/i);

      await update(state(true));
      expect(summaryCall()).toMatchObject({ pendingPolicyApprovals: 0 });
    } finally {
      await dispose();
    }
  });
  it("re-projects a legacy-migrated dispatch notice by messageId without duplicating or throwing", async () => {
    const dataDir = createTempDir();
    mkdirSync(join(dataDir, "projects"), { recursive: true });
    const settledAt = "2027-01-02T00:01:00.000Z";
    const row = DispatchSchema.parse({
      id: "dsp_aaaaaaaaaaaaaaaa",
      linkId: "lnk_dup",
      projectName: "shop",
      env: "dev",
      botId: "bot-ops",
      chatId: "chat-ops",
      serverId: "srv-dev",
      hostLabel: "dev-1",
      workspaceId: "ws-1",
      workspaceName: "main",
      agentId: "ag-1",
      provider: "mock/mock-1",
      title: "Legacy notice job",
      task: "Build app",
      idempotencyKey: "dup-k1",
      digest: sha256("dup-k1"),
      purpose: "task",
      state: "done",
      stateReason: null,
      turns: 1,
      followUps: 0,
      pendingPermission: null,
      lastReply: "Build succeeded",
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      notices: [
        {
          messageId: "m-dup-1",
          state: "done",
          text: "Legacy notice",
          sent: false,
          orphaned: true,
          at: settledAt,
        },
      ],
      createdAt: "2027-01-02T00:00:00.000Z",
      updatedAt: settledAt,
    });
    writeFileSync(
      join(dataDir, "projects", "dispatches.json"),
      JSON.stringify({ version: 1, dispatches: [row] }),
    );
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();
    expect(cp.store.getOrderDetail(row.id)?.deliveries).toHaveLength(1);

    const sentAt = "2027-01-02T00:05:00.000Z";
    const updated = {
      ...row,
      updatedAt: sentAt,
      notices: [
        { ...row.notices[0]!, text: "Updated notice", sent: true, orphaned: false, at: sentAt },
      ],
    };
    expect(() => cp.syncRemoteDispatches([updated])).not.toThrow();
    const detail = cp.store.getOrderDetail(row.id);
    const deliveries = detail?.deliveries.filter((item) => item.messageId === "m-dup-1") ?? [];
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]?.sentAt).toBe(sentAt);
  });

  it("never overwrites user-managed order states (accepted / blocked / cancelled) on projection", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();
    const base = {
      linkId: "lnk-state",
      projectName: "shop",
      env: "dev",
      botId: "bot-ops",
      chatId: "chat-ops",
      serverId: "srv-dev",
      hostLabel: "dev-1",
      workspaceId: "ws-1",
      workspaceName: "main",
      agentId: "ag-1",
      provider: "mock/mock-1",
      purpose: "task",
      stateReason: null,
      turns: 1,
      followUps: 0,
      pendingPermission: null,
      lastReply: null,
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      createdAt: "2027-01-02T00:00:00.000Z",
      updatedAt: "2027-01-02T00:01:00.000Z",
    };
    const acceptedRow = DispatchSchema.parse({
      ...base,
      id: "dsp_bbbbbbbbbbbbbbbb",
      title: "Accepted job",
      task: "Do accepted work",
      idempotencyKey: "state-k1",
      digest: sha256("state-k1"),
      state: "done",
      lastReply: "Done",
      notices: [
        {
          messageId: "m-state-1",
          state: "done",
          text: "Done",
          sent: false,
          orphaned: true,
          at: "2027-01-02T00:01:00.000Z",
        },
      ],
    });
    const blockedRow = DispatchSchema.parse({
      ...base,
      id: "dsp_cccccccccccccccc",
      title: "Blocked job",
      task: "Do blocked work",
      idempotencyKey: "state-k2",
      digest: sha256("state-k2"),
      state: "running",
      notices: [],
    });
    const cancelledRow = DispatchSchema.parse({
      ...base,
      id: "dsp_dddddddddddddddd",
      title: "Cancelled job",
      task: "Do cancelled work",
      idempotencyKey: "state-k3",
      digest: sha256("state-k3"),
      state: "running",
      notices: [],
    });
    cp.syncRemoteDispatches([acceptedRow, blockedRow, cancelledRow]);
    expect(cp.store.getOrder(acceptedRow.id)?.status).toBe("awaiting_review");

    cp.store.acceptOrder(acceptedRow.id, { by: "user", note: "ship it" });
    cp.store.blockOrder(blockedRow.id, "manual hold");
    cp.store.cancelOrder(cancelledRow.id, "stop");

    const later = "2027-01-02T09:00:00.000Z";
    cp.syncRemoteDispatches([
      { ...acceptedRow, updatedAt: later },
      { ...blockedRow, updatedAt: later },
      { ...cancelledRow, updatedAt: later },
    ]);

    expect(cp.store.getOrder(acceptedRow.id)?.status).toBe("accepted");
    const blocked = cp.store.getOrder(blockedRow.id);
    expect(blocked?.status).toBe("blocked");
    expect(blocked?.blockedReason).toBe("manual hold");
    expect(cp.store.getOrder(cancelledRow.id)?.status).toBe("cancelled");
  });

  it("rejects misspelled policy gate decisions without mutating the order", () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    const gated = cp.policy.checkAndGate({
      action: "project_dispatch",
      requester: { kind: "bot", botId: "bot-ops", agentId: "chat-ops-1" },
      targetKind: "remote_agent",
      targetBotId: "bot-ops",
      serverId: "srv-prod",
      hostLabel: "prod-1",
      projectName: "billing",
      env: "prod",
      taskText: "Deploy typo check",
      chatId: "chat-ops-1",
    });
    if (gated.verdict !== "require_approval") throw new Error("expected require_approval");
    const before = cp.store.getOrder(gated.order.id);

    expect(() =>
      cp.resolveGate({ gateId: gated.gate.gateId, value: "aproved", by: "user" }),
    ).toThrow(ControlPlaneError);
    expect(cp.store.getOrder(gated.order.id)?.status).toBe(before?.status);
    const detail = cp.store.getOrderDetail(gated.order.id);
    expect(detail?.gates[0]?.status).toBe("pending");
    expect(detail?.receipts).toHaveLength(0);

    // Explicit rejection values remain supported and cancel the gated order.
    const rejected = cp.resolveGate({ gateId: gated.gate.gateId, value: "no", by: "user" });
    expect(rejected.gate.status).toBe("resolved");
    expect(rejected.order.status).toBe("cancelled");
  });

  it("preserves concurrent lifecycle updates and scan-in-flight agents during full chat cache scans", () => {
    const dataDir = createTempDir();
    const base = Date.parse("2027-01-02T12:00:00.000Z");
    let nowMs = base;
    const cp = new ControlPlaneRuntime({ dataDir, chatCache: { now: () => nowMs } });
    runtimes.push(cp);
    const cache = cp.chatCache;

    // 缓存未命中会记录扫描开始时间。
    expect(cache.readFreshBot("bot-a", DEFAULT_CHAT_CACHE_TTL_MS)).toBeNull();
    nowMs = base + 1_000;
    // 扫描尚未完成时，lifecycle 钩子增量更新了一个已有 agent，并新增了一个 agent。
    cache.onPermissionRequested("bot-a", "agent-1", {
      id: "perm-1",
      name: "Edit",
      title: "Edit schema",
    });
    cache.onAgentOpened("bot-a", {
      agentId: "agent-new",
      title: "Opened during scan",
      labels: { [BOT_LABEL]: "bot-a" },
    });

    nowMs = base + 2_000;
    cache.syncBotAgents("bot-a", [
      {
        id: "agent-1",
        title: "Stale snapshot title",
        status: "running",
        labels: { [BOT_LABEL]: "bot-a" },
        pendingPermissions: [],
        updatedAt: new Date(base).toISOString(),
      },
      {
        id: "agent-2",
        title: "Snapshot agent",
        status: "idle",
        labels: { [BOT_LABEL]: "bot-a" },
        pendingPermissions: [],
        updatedAt: new Date(base + 2_000).toISOString(),
      },
    ]);

    // 水位只记到扫描开始时间，不把耗时扫描当成刚刚同步。
    expect(cache.lastSyncedAt("bot-a")).toBe(new Date(base).toISOString());
    const cached = cache.readFreshBot("bot-a", DEFAULT_CHAT_CACHE_TTL_MS);
    expect(cached).not.toBeNull();
    const rows = new Map((cached?.rows ?? []).map((row) => [row.agentId, row]));
    expect(rows.get("agent-1")?.pendingPermissions.map((item) => item.id)).toEqual(["perm-1"]);
    expect(rows.get("agent-1")?.title).not.toBe("Stale snapshot title");
    expect(rows.has("agent-new")).toBe(true);
    expect(rows.get("agent-2")?.title).toBe("Snapshot agent");
  });

  it("returns full filtered countsByGroup even when listOrders is paginated", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();
    const create = (botId: string, objective: string, status?: "awaiting_review") =>
      cp.store.createOrder({
        kind: "orchestrated",
        objective,
        requester: { kind: "user" },
        targetKind: "local_bot",
        targetBotId: botId,
        status,
      });
    create("bot-ops", "A");
    create("bot-ops", "B");
    create("bot-ops", "C");
    create("bot-ops", "D", "awaiting_review");
    create("bot-other", "E");

    const host = new BotsHost({
      read: async () => ({
        status: "ready" as const,
        revision: "1",
        values: { bots: [makeBot({ id: "bot-ops", name: "Ops", provider: "mock" })] },
      }),
      subscribe: () => () => {},
    } as never);
    host.attachControlPlane(cp);
    const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
    registerControlPlane(
      {
        handle: (contract: { name: string }, handler: (i: unknown, c: unknown) => unknown) => {
          handlers.set(contract.name, handler);
        },
      } as never,
      { host, attach: () => {} },
    );
    const call = <T>(name: string, input: unknown): T => handlers.get(name)!(input, {}) as T;
    const listed = call<{
      orders: unknown[];
      countsByGroup: { action: number; active: number; review: number; finished: number };
    }>(controlPlaneListOrdersRpc.name, { botId: "bot-ops", limit: 1, offset: 0 });
    expect(listed.orders).toHaveLength(1);
    expect(listed.countsByGroup).toEqual({ action: 0, active: 3, review: 1, finished: 0 });
  });

  it("keeps projected execution_runs frozen after manual block/accept or terminal settle", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();
    const at = "2027-01-02T00:00:00.000Z";
    const later = "2027-01-02T01:00:00.000Z";
    const base = {
      linkId: "lnk-run",
      projectName: "shop",
      env: "dev",
      botId: "bot-ops",
      chatId: "chat-ops",
      serverId: "srv-dev",
      hostLabel: "dev-1",
      workspaceId: "ws-1",
      workspaceName: "main",
      agentId: "ag-1",
      provider: "mock/mock-1",
      purpose: "task" as const,
      turns: 1,
      followUps: 0,
      pendingPermission: null,
      lastReply: null,
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      notices: [],
      createdAt: at,
      updatedAt: at,
    };
    const blockedRow = DispatchSchema.parse({
      ...base,
      id: "dsp_1111111111111111",
      title: "Blocked job",
      task: "Work",
      idempotencyKey: "run-k1",
      digest: sha256("run-k1"),
      state: "running",
      stateReason: null,
    });
    cp.syncRemoteDispatches([blockedRow]);
    cp.store.blockOrder(blockedRow.id, "manual hold");
    const blockedRun = cp.store.getOrderDetail(blockedRow.id)?.runs[0];
    expect(blockedRun?.state).toBe("abandoned");
    expect(blockedRun?.stateReason).toBe("manual hold");
    cp.syncRemoteDispatches([
      {
        ...blockedRow,
        state: "done",
        lastReply: "done",
        stateReason: "finished",
        updatedAt: later,
      },
    ]);
    const blockedDetail = cp.store.getOrderDetail(blockedRow.id);
    expect(blockedDetail?.order.status).toBe("blocked");
    expect(blockedDetail?.runs[0]?.state).toBe("abandoned");
    expect(blockedDetail?.runs[0]?.stateReason).toBe("manual hold");
    expect(blockedDetail?.runs[0]?.updatedAt).toBe(blockedRun?.updatedAt);
    expect(blockedDetail?.runs[0]?.settledAt).toBe(blockedRun?.settledAt);

    // 已终态 run 即使订单未被人工接管也不再被回退为运行中。
    const settledRow = DispatchSchema.parse({
      ...base,
      id: "dsp_2222222222222222",
      title: "Settled job",
      task: "Work",
      idempotencyKey: "run-k2",
      digest: sha256("run-k2"),
      state: "done",
      stateReason: "ok",
      lastReply: "done",
      notices: [
        {
          messageId: "m-run-2",
          state: "done",
          text: "done",
          sent: false,
          orphaned: true,
          at,
        },
      ],
    });
    cp.syncRemoteDispatches([settledRow]);
    expect(cp.store.getOrderDetail(settledRow.id)?.order.status).toBe("awaiting_review");
    cp.syncRemoteDispatches([
      {
        ...settledRow,
        state: "running",
        stateReason: "regressed",
        turns: 99,
        lastReply: "overwritten",
        updatedAt: later,
      },
    ]);
    const settledDetail = cp.store.getOrderDetail(settledRow.id);
    expect(settledDetail?.order.status).toBe("running");
    expect(settledDetail?.runs[0]?.state).toBe("succeeded");
    expect(settledDetail?.runs[0]?.stateReason).toBe("ok");
    expect(settledDetail?.runs[0]?.turns).toBe(1);
    expect(settledDetail?.runs[0]?.lastReply).toBe("done");
    expect(settledDetail?.runs[0]?.settledAt).toBe(settledRow.updatedAt);
    expect(settledDetail?.runs[0]?.updatedAt).toBe(settledRow.updatedAt);
  });

  it("isolates duplicate request/legacy keys and truncates overlength dispatch fields without aborting the batch", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();
    const at = "2027-01-02T00:00:00.000Z";
    const shared = {
      linkId: "lnk-dup",
      projectName: "shop",
      env: "dev",
      botId: "bot-ops",
      chatId: "chat-ops",
      serverId: "srv-dev",
      hostLabel: "dev-1",
      workspaceId: "ws-1",
      workspaceName: "main",
      agentId: "ag-1",
      provider: "mock",
      purpose: "task" as const,
      turns: 1,
      followUps: 0,
      pendingPermission: null,
      lastReply: null,
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      notices: [],
      state: "running" as const,
      stateReason: null,
      createdAt: at,
      updatedAt: at,
    };
    const first = DispatchSchema.parse({
      ...shared,
      id: "dsp_1111111111111111",
      title: "First",
      task: "A",
      idempotencyKey: "same-key",
      digest: sha256("same-key"),
    });
    const second = DispatchSchema.parse({
      ...shared,
      id: "dsp_2222222222222222",
      title: "Second",
      task: "B",
      idempotencyKey: "same-key",
      digest: sha256("same-key"),
    });
    const longRow = DispatchSchema.parse({
      ...shared,
      id: "dsp_3333333333333333",
      title: "T".repeat(2500),
      task: "C",
      idempotencyKey: "long-key",
      digest: sha256("long-key"),
      env: "e".repeat(80),
      projectName: "p".repeat(300),
      workspaceName: "w".repeat(400),
      stateReason: "r".repeat(3000),
      chatId: "c".repeat(260),
      notices: [
        {
          messageId: "m".repeat(320),
          state: "done",
          text: "x".repeat(12_000),
          sent: false,
          orphaned: true,
          at,
        },
      ],
    });
    const legacyConflictRow = DispatchSchema.parse({
      ...shared,
      id: "dsp_4444444444444444",
      title: "Legacy key conflict",
      task: "D",
      idempotencyKey: "legacy-conflict-key",
      digest: sha256("legacy-conflict-key"),
    });
    // 另一个订单已占用相同的 legacy_source + legacy_id 唯一键。
    cp.store.createOrder({
      id: "legacy-holder",
      kind: "dispatch",
      objective: "Holder",
      requester: { kind: "user" },
      targetKind: "remote_agent",
      targetBotId: "bot-ops",
      legacySource: "projects/dispatches.json",
      legacyId: legacyConflictRow.id,
    });

    expect(() =>
      cp.syncRemoteDispatches([first, second, longRow, legacyConflictRow]),
    ).not.toThrow();
    expect(cp.store.getOrder(first.id)?.requestKeyHash).not.toBeNull();
    const secondOrder = cp.store.getOrder(second.id);
    expect(secondOrder?.requestKeyHash).toBeNull();
    expect(secondOrder?.status).toBe("running");

    const longOrder = cp.store.getOrder(longRow.id);
    expect(longOrder?.objective).toHaveLength(2000);
    expect(longOrder?.env).toHaveLength(48);
    expect(longOrder?.projectName).toHaveLength(200);
    expect(longOrder?.workspaceName).toHaveLength(300);
    const longDetail = cp.store.getOrderDetail(longRow.id);
    expect(longDetail?.runs[0]?.stateReason).toHaveLength(2000);
    expect(longDetail?.deliveries).toHaveLength(1);
    expect(longDetail?.deliveries[0]?.messageId).toHaveLength(300);
    expect(longDetail?.deliveries[0]?.subject).toHaveLength(500);
    expect(longDetail?.deliveries[0]?.body).toHaveLength(12_000);

    const conflictOrder = cp.store.getOrder(legacyConflictRow.id);
    expect(conflictOrder?.status).toBe("running");
    expect(conflictOrder?.legacySource).toBeNull();
    expect(conflictOrder?.legacyId).toBeNull();
    expect(cp.store.getOrder("legacy-holder")).not.toBeNull();
  });

  it("lets cancelled override blocked local tasks and preserves accepted acceptance_json", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();
    const at = "2027-01-02T00:00:00.000Z";
    const task = (patch: Record<string, unknown>) =>
      TaskSchema.parse({
        taskId: "t-aaaaaaaaaaaa",
        objective: "Local task",
        context: "",
        targetBotId: "coder",
        requester: { kind: "user" },
        requestKey: null,
        dependsOn: [],
        maxAttempts: 2,
        status: "ready",
        blockedReason: null,
        result: null,
        acceptance: null,
        activeDispatchId: null,
        attempts: [],
        gates: [],
        createdAt: at,
        updatedAt: at,
        ...patch,
      });

    const blockedTask = task({ status: "blocked", blockedReason: "waiting on user" });
    cp.syncLocalTask(blockedTask);
    expect(cp.store.getOrder(blockedTask.taskId)?.status).toBe("blocked");

    // 非 ready/cancelled 的状态不能覆盖人工阻塞。
    cp.syncLocalTask(task({ status: "failed", updatedAt: "2027-01-02T01:00:00.000Z" }));
    const stillBlocked = cp.store.getOrder(blockedTask.taskId);
    expect(stillBlocked?.status).toBe("blocked");
    expect(stillBlocked?.blockedReason).toBe("waiting on user");

    // cancelled 应能覆盖 blocked。
    cp.syncLocalTask(task({ status: "cancelled", updatedAt: "2027-01-02T02:00:00.000Z" }));
    expect(cp.store.getOrder(blockedTask.taskId)?.status).toBe("cancelled");

    const completedTask = task({
      taskId: "t-bbbbbbbbbbbb",
      status: "completed",
      result: { summary: "Done", files: [], evidence: [] },
    });
    cp.syncLocalTask(completedTask);
    expect(cp.store.getOrder(completedTask.taskId)?.status).toBe("awaiting_review");
    cp.store.acceptOrder(completedTask.taskId, {
      by: "user",
      note: "ship it",
      evidence: [{ kind: "note", text: "verified by reviewer", verification: "runtime_verified" }],
    });
    const accepted = cp.store.getOrder(completedTask.taskId);
    expect(accepted?.status).toBe("accepted");
    expect(accepted?.acceptance?.note).toBe("ship it");

    cp.syncLocalTask(completedTask);
    const afterReprojection = cp.store.getOrder(completedTask.taskId);
    expect(afterReprojection?.status).toBe("accepted");
    expect(afterReprojection?.acceptance?.note).toBe("ship it");
  });

  it("projects the content digest for local tasks instead of leaving it null", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();
    const at = "2027-01-02T00:00:00.000Z";
    const localTask = TaskSchema.parse({
      taskId: "t-cccccccccccc",
      objective: "Digest task",
      context: "ctx",
      targetBotId: "coder",
      requester: { kind: "user" },
      requestKey: null,
      dependsOn: [],
      maxAttempts: 2,
      status: "ready",
      blockedReason: null,
      result: null,
      acceptance: null,
      activeDispatchId: null,
      attempts: [],
      gates: [],
      createdAt: at,
      updatedAt: at,
    });
    cp.syncLocalTask(localTask);
    expect(cp.store.getOrder(localTask.taskId)?.contentDigest).not.toBeNull();
  });

  it("buffers dispatch and task projections during startup migration and flushes them after migration succeeds", async () => {
    const dataDir = createTempDir();
    mkdirSync(join(dataDir, "projects"), { recursive: true });
    const legacyTask = TaskSchema.parse({
      taskId: "t-eeeeeeeeeeee",
      objective: "Legacy task",
      context: "",
      targetBotId: "coder",
      requester: { kind: "user" },
      requestKey: null,
      dependsOn: [],
      maxAttempts: 2,
      status: "ready",
      blockedReason: null,
      result: null,
      acceptance: null,
      activeDispatchId: null,
      attempts: [],
      gates: [],
      createdAt: "2027-01-02T00:00:00.000Z",
      updatedAt: "2027-01-02T00:00:00.000Z",
    });
    writeFileSync(
      join(dataDir, "tasks.json"),
      JSON.stringify({ version: 1, tasks: [legacyTask], receipts: [] }),
    );
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    const at = "2027-01-02T03:00:00.000Z";
    const dispatchRow = DispatchSchema.parse({
      id: "dsp_9999999999999999",
      linkId: "lnk-race",
      projectName: "shop",
      env: "dev",
      botId: "bot-ops",
      chatId: "chat-ops",
      serverId: "srv-dev",
      hostLabel: "dev-1",
      workspaceId: "ws-1",
      workspaceName: "main",
      agentId: "ag-1",
      provider: "mock",
      title: "Race dispatch",
      task: "Work during migration",
      idempotencyKey: "race-k1",
      digest: sha256("race-k1"),
      purpose: "task",
      state: "running",
      stateReason: null,
      turns: 1,
      followUps: 0,
      pendingPermission: null,
      lastReply: null,
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      notices: [],
      createdAt: at,
      updatedAt: at,
    });
    const newTask = TaskSchema.parse({
      taskId: "t-dddddddddddd",
      objective: "Task during migration",
      context: "",
      targetBotId: "coder",
      requester: { kind: "user" },
      requestKey: null,
      dependsOn: [],
      maxAttempts: 2,
      status: "completed",
      blockedReason: null,
      result: { summary: "Done", files: [], evidence: [] },
      acceptance: null,
      activeDispatchId: null,
      attempts: [
        {
          dispatchId: "d-999999999999",
          taskId: "t-dddddddddddd",
          index: 1,
          agentId: "agent-race",
          placement: { kind: "bot-home" },
          state: "succeeded",
          retryOf: null,
          startedAt: at,
          settledAt: at,
          heartbeatAt: null,
        },
      ],
      gates: [],
      createdAt: at,
      updatedAt: at,
    });
    const receipt = {
      taskId: newTask.taskId,
      dispatchId: "d-999999999999",
      outcome: "succeeded" as const,
      summary: "Done",
      files: [],
      evidence: [{ kind: "note" as const, text: "receipt note" }],
      remaining: null,
      reported: true,
      at,
    };

    const starting = cp.start();
    // 迁移完成前的投影请求先入队（同一 dispatch 合并最新状态）。
    cp.syncRemoteDispatches([dispatchRow]);
    cp.syncRemoteDispatches([
      {
        ...dispatchRow,
        state: "done",
        lastReply: "Done during migration",
        updatedAt: "2027-01-02T03:05:00.000Z",
        notices: [
          {
            messageId: "m-race-1",
            state: "done",
            text: "done",
            sent: false,
            orphaned: true,
            at: "2027-01-02T03:05:00.000Z",
          },
        ],
      },
    ]);
    cp.syncLocalTask(newTask, [receipt]);
    expect(cp.store.getOrder(dispatchRow.id)).toBeNull();
    expect(cp.store.getOrder(newTask.taskId)).toBeNull();

    const migrated = await starting;
    expect(migrated.migrated).toBe(true);
    expect(cp.store.getOrder(legacyTask.taskId)?.status).toBe("ready");
    expect(cp.store.getOrder(dispatchRow.id)?.status).toBe("awaiting_review");
    const dispatchDetail = cp.store.getOrderDetail(dispatchRow.id);
    expect(dispatchDetail?.runs[0]?.state).toBe("succeeded");
    expect(dispatchDetail?.deliveries).toHaveLength(1);
    const taskDetail = cp.store.getOrderDetail(newTask.taskId);
    expect(taskDetail?.order.status).toBe("awaiting_review");
    expect(taskDetail?.receipts).toHaveLength(1);
    expect(taskDetail?.receipts[0]?.summary).toBe("Done");
  });

  it("retries migration after failure and preserves queued projections without caching a rejected promise", async () => {
    const dataDir = createTempDir();
    mkdirSync(join(dataDir, "projects"), { recursive: true });
    writeFileSync(join(dataDir, "tasks.json"), "{ bad json");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    const at = "2027-01-02T04:00:00.000Z";
    const makeDispatch = (id: string, key: string) =>
      DispatchSchema.parse({
        id,
        linkId: "lnk-retry",
        projectName: "shop",
        env: "dev",
        botId: "bot-ops",
        chatId: "chat-ops",
        serverId: "srv-dev",
        hostLabel: "dev-1",
        workspaceId: "ws-1",
        workspaceName: "main",
        agentId: "ag-1",
        provider: "mock",
        title: "Retry dispatch",
        task: "Work",
        idempotencyKey: key,
        digest: sha256(key),
        purpose: "task",
        state: "running",
        stateReason: null,
        turns: 1,
        followUps: 0,
        pendingPermission: null,
        lastReply: null,
        misses: 0,
        offlineSince: null,
        offlineNotified: false,
        notices: [],
        createdAt: at,
        updatedAt: at,
      });
    const firstRow = makeDispatch("dsp_8888888888888888", "retry-k1");
    const secondRow = makeDispatch("dsp_7777777777777777", "retry-k2");
    try {
      const first = cp.start();
      const rejection = expect(first).rejects.toThrow(/Couldn't parse legacy JSON/);
      // 迁移进行中与失败后的投影请求都应保留在队列中。
      cp.syncRemoteDispatches([firstRow]);
      await rejection;
      expect(errorSpy).toHaveBeenCalledWith(
        "toolkit-bots: legacy control-plane migration failed",
        expect.any(Error),
      );
      expect(cp.store.getOrder(firstRow.id)).toBeNull();
      cp.syncRemoteDispatches([secondRow]);
      expect(cp.store.getOrder(secondRow.id)).toBeNull();

      writeFileSync(
        join(dataDir, "tasks.json"),
        JSON.stringify({ version: 1, tasks: [], receipts: [] }),
      );
      const second = await cp.start();
      expect(second.migrated).toBe(true);
      expect(cp.store.getOrder(firstRow.id)?.status).toBe("running");
      expect(cp.store.getOrder(secondRow.id)?.status).toBe("running");
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("keeps independent scan start times for concurrent chat-cache misses", () => {
    const dataDir = createTempDir();
    const base = Date.parse("2027-01-02T12:00:00.000Z");
    let nowMs = base;
    const cp = new ControlPlaneRuntime({ dataDir, chatCache: { now: () => nowMs } });
    runtimes.push(cp);
    const cache = cp.chatCache;

    expect(cache.readFreshBot("bot-a", DEFAULT_CHAT_CACHE_TTL_MS)).toBeNull(); // 扫描 1 始于 base
    nowMs = base + 500;
    cache.onAgentOpened("bot-a", {
      agentId: "agent-1",
      title: "Fresh during scan",
      labels: { [BOT_LABEL]: "bot-a" },
    });
    nowMs = base + 1_000;
    expect(cache.readFreshBot("bot-a", DEFAULT_CHAT_CACHE_TTL_MS)).toBeNull(); // 扫描 2 始于 base+1000
    nowMs = base + 2_000;
    cache.syncBotAgents("bot-a", [
      {
        id: "agent-1",
        title: "Stale snapshot",
        status: "running",
        labels: { [BOT_LABEL]: "bot-a" },
        pendingPermissions: [],
        updatedAt: new Date(base).toISOString(),
      },
    ]);
    // 扫描 1 使用自己的开始时间，扫描期间被 lifecycle 更新的 agent-1 不被旧快照覆盖。
    expect(cache.lastSyncedAt("bot-a")).toBe(new Date(base).toISOString());
    const cached = cache.readFreshBot("bot-a", DEFAULT_CHAT_CACHE_TTL_MS);
    expect(cached?.rows.find((row) => row.agentId === "agent-1")?.title).toBe("Fresh during scan");
    // 扫描 2 的 token 仍独立存在，下一次同步使用它自己的开始时间。
    cache.syncBotAgents("bot-a", []);
    expect(cache.lastSyncedAt("bot-a")).toBe(new Date(base + 1_000).toISOString());

    // 失败/取消路径可通过 cancelScan 清理未消费 token，避免污染后续同步水位。
    expect(cache.readFreshBot("bot-b", DEFAULT_CHAT_CACHE_TTL_MS)).toBeNull();
    cache.cancelScan("bot-b");
    nowMs = base + 3_000;
    cache.syncBotAgents("bot-b", []);
    expect(cache.lastSyncedAt("bot-b")).toBe(new Date(base + 3_000).toISOString());
  });

  it("logs background presence probe failures at a bounded rate instead of swallowing them", async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir, presence: { refreshIntervalMs: 1_000 } });
    runtimes.push(cp);
    const failingHosts: Pick<RemoteHosts, "list" | "use"> = {
      list: async () => {
        throw new Error("list failed");
      },
      use: vi.fn() as never,
    };
    try {
      cp.presence.start(
        failingHosts,
        () => true,
        () => new Map(),
      );
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      const failureLogs = errorSpy.mock.calls.filter(
        (call) => call[0] === "toolkit-bots: background host presence probe failed",
      );
      expect(failureLogs).toHaveLength(1);
    } finally {
      await cp.presence.stop();
      errorSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it("protects failed terminal orders and acked deliveries from stale snapshots", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();
    const at = "2027-01-02T00:00:00.000Z";
    const later = "2027-01-02T02:00:00.000Z";
    const failedDispatch = DispatchSchema.parse({
      id: "dsp_f1f1f1f1f1f1f1f1",
      linkId: "lnk-fail",
      projectName: "shop",
      env: "prod",
      botId: "bot-ops",
      chatId: "chat-ops",
      serverId: "srv-prod",
      hostLabel: "prod-1",
      workspaceId: "ws-1",
      workspaceName: "main",
      agentId: "ag-1",
      provider: "mock",
      title: "Original Failed Job",
      task: "Original Context",
      idempotencyKey: "fail-k1",
      digest: sha256("fail-k1"),
      purpose: "task",
      state: "failed",
      stateReason: "boom token=sk_fail_111",
      turns: 2,
      followUps: 0,
      pendingPermission: null,
      lastReply: null,
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      notices: [
        {
          messageId: "m-ack-1",
          state: "failed",
          text: "Failed with token=sk_notice_222",
          sent: true,
          orphaned: false,
          at,
        },
      ],
      createdAt: at,
      updatedAt: at,
    });
    cp.syncRemoteDispatches([failedDispatch]);
    const original = cp.store.getOrder(failedDispatch.id)!;
    expect(original.status).toBe("failed");

    // 滞后快照不得修改终态 failed 的任何字段，也不得把已确认的 acked_at 覆盖回 NULL
    cp.syncRemoteDispatches([
      {
        ...failedDispatch,
        title: "Stale Overwrite",
        task: "Stale Context",
        env: "dev",
        state: "running",
        notices: [
          {
            messageId: "m-ack-1",
            state: "running",
            text: "late unsent snapshot",
            sent: false,
            orphaned: true,
            at: later,
          },
        ],
        updatedAt: later,
      },
    ]);
    const after = cp.store.getOrderDetail(failedDispatch.id)!;
    expect(after.order.status).toBe("failed");
    expect(after.order.objective).toBe("Original Failed Job");
    expect(after.order.context).toBe("Original Context");
    expect(after.order.env).toBe("prod");
    expect(after.order.contentDigest).toBe(original.contentDigest);
    expect(after.deliveries[0]?.ackedAt).toBe(at);
    expect(after.deliveries[0]?.orphaned).toBe(false);
    expect(after.deliveries[0]?.body).not.toContain("sk_notice_222");
    expect(after.runs[0]?.stateReason).not.toContain("sk_fail_111");
  });

  it("syncs local task dependsOn into work_order_deps (both in-order and out-of-order) and buffers idle projections", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    const at = "2027-01-02T00:00:00.000Z";
    const makeTask = (taskId: string, dependsOn: string[] = []) =>
      TaskSchema.parse({
        taskId,
        objective: `Task ${taskId}`,
        context: "",
        targetBotId: "coder",
        requester: { kind: "user" },
        requestKey: null,
        dependsOn,
        maxAttempts: 2,
        status: "ready",
        blockedReason: null,
        result: null,
        acceptance: null,
        activeDispatchId: null,
        attempts: [],
        gates: [],
        createdAt: at,
        updatedAt: at,
      });

    const child = makeTask("t-222222222222", ["t-111111111111"]);
    const parent = makeTask("t-111111111111");

    // idle 阶段调用 syncLocalTask 会先缓冲，不直接落库
    cp.syncLocalTask(child);
    expect(cp.store.getOrder(child.taskId)).toBeNull();

    // start() 后刷盘 child，此时 parent 尚未到达也不会触发外键错误
    await cp.start();
    expect(cp.store.getOrder(child.taskId)).not.toBeNull();
    expect(cp.store.getOrderDetail(child.taskId)?.dependsOn).toEqual([]);

    // parent 随后同步，自动补建 child -> parent 的依赖边
    cp.syncLocalTask(parent);
    expect(cp.store.getOrderDetail(child.taskId)?.dependsOn).toEqual([parent.taskId]);
    expect(cp.store.listReadyOrders().map((order) => order.id)).toEqual([parent.taskId]);
  });

  it("projects bot delegations via syncDelegation and enforces terminal state protection", async () => {
    const dataDir = createTempDir();
    const cp = new ControlPlaneRuntime({ dataDir });
    runtimes.push(cp);
    await cp.start();

    const key = sha256("delegation-realtime-1");
    cp.syncDelegation({
      key,
      requesterBotId: "coord",
      requesterAgentId: "chat-coord",
      targetBotId: "ops",
      digest: sha256("payload"),
      agentId: "agent-ops-1",
      state: "reserved",
      at: "2027-01-02T05:00:00.000Z",
    });
    const orderId = `ho_${key.slice(0, 16)}`;
    expect(cp.store.getOrder(orderId)).toMatchObject({
      kind: "handoff",
      status: "ready",
      targetBotId: "ops",
    });

    cp.syncDelegation({
      key,
      requesterBotId: "coord",
      requesterAgentId: "chat-coord",
      targetBotId: "ops",
      digest: sha256("payload"),
      agentId: "agent-ops-1",
      state: "failed",
      at: "2027-01-02T05:01:00.000Z",
    });
    expect(cp.store.getOrder(orderId)?.status).toBe("failed");

    // 终态 failed 后滞后 reserved 快照不得回退状态
    cp.syncDelegation({
      key,
      requesterBotId: "coord",
      requesterAgentId: "chat-coord",
      targetBotId: "ops",
      digest: sha256("payload"),
      agentId: "agent-ops-1",
      state: "reserved",
      at: "2027-01-02T05:02:00.000Z",
    });
    expect(cp.store.getOrder(orderId)?.status).toBe("failed");
  });

  it("supports token-bound chat cache scans, status truncation, timezone-normalized comparisons, and full countsByGroup when statuses filter is set", async () => {
    const dataDir = createTempDir();
    const base = Date.parse("2027-01-02T12:00:00.000Z");
    let nowMs = base;
    const cp = new ControlPlaneRuntime({ dataDir, chatCache: { now: () => nowMs } });
    runtimes.push(cp);
    await cp.start();

    const cache = cp.chatCache;
    const token1 = cache.beginScan("bot-token")!;
    nowMs = base + 1_000;
    const token2 = cache.beginScan("bot-token")!;
    expect(token1).not.toBeNull();
    expect(token2).not.toBe(token1);

    // 乱序完成：token2 先完成，然后取消 token1（模拟扫描 1 中止），再用 +08:00 与超长 status 测试规范化
    cache.syncBotAgents(
      "bot-token",
      [
        {
          id: "ag-tz",
          title: "TZ Test",
          status: "s".repeat(120),
          labels: { [BOT_LABEL]: "bot-token" },
          updatedAt: "2027-01-02T20:00:00+08:00", // 等于 12:00:00.000Z
        },
      ],
      { token: token2 },
    );
    cache.cancelScan("bot-token", token1);
    expect(cache.lastSyncedAt("bot-token")).toBe(new Date(base + 1_000).toISOString());
    const storedRow = cp.store.listBotChatCache("bot-token", true)[0];
    expect(storedRow?.status).toHaveLength(64);
    expect(storedRow?.agentUpdatedAt).toBe("2027-01-02T12:00:00.000Z");

    // 增量钩子更新成较新时间后，旧水位扫描不得覆盖
    nowMs = base + 5_000;
    cache.onTurnStarted("bot-token", { id: "ag-tz", title: "Live Running" });
    cache.syncBotAgents(
      "bot-token",
      [
        {
          id: "ag-tz",
          title: "Older Snapshot",
          status: "idle",
          labels: { [BOT_LABEL]: "bot-token" },
          updatedAt: "2027-01-02T12:00:00Z",
        },
      ],
      { startedAt: base + 1_000 },
    );
    expect(cp.store.listBotChatCache("bot-token", true)[0]?.title).toBe("Live Running");

    // listOrders RPC 传入 statuses 过滤时，countsByGroup 仍返回不受 statuses 影响的全量计数
    cp.store.createOrder({
      kind: "orchestrated",
      objective: "Active one",
      requester: { kind: "user" },
      targetKind: "local_bot",
      targetBotId: "bot-ops",
    });
    cp.store.createOrder({
      kind: "orchestrated",
      objective: "Review one",
      requester: { kind: "user" },
      targetKind: "local_bot",
      targetBotId: "bot-ops",
      status: "awaiting_review",
    });
    const host = new BotsHost({
      read: async () => ({
        status: "ready" as const,
        revision: "1",
        values: { bots: [makeBot({ id: "bot-ops", name: "Ops", provider: "mock" })] },
      }),
      subscribe: () => () => {},
    } as never);
    host.attachControlPlane(cp);
    const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
    registerControlPlane(
      {
        handle: (contract: { name: string }, handler: (i: unknown, c: unknown) => unknown) => {
          handlers.set(contract.name, handler);
        },
      } as never,
      { host, attach: () => {} },
    );
    const listed = handlers.get(controlPlaneListOrdersRpc.name)!(
      { botId: "bot-ops", statuses: ["awaiting_review"] },
      {},
    ) as {
      orders: unknown[];
      countsByGroup: { action: number; active: number; review: number; finished: number };
    };
    expect(listed.orders).toHaveLength(1);
    expect(listed.countsByGroup).toEqual({ action: 0, active: 1, review: 1, finished: 0 });
  });
});
