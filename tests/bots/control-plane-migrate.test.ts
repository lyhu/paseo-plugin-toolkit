import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DispatchSchema } from "../../shared/bots/projects";
import { TaskSchema } from "../../shared/bots/tasks";
import {
  ControlPlaneStore,
  computeOrderContentDigest,
  localTaskReceiptId,
  migrateLegacyControlPlane,
  projectDispatch,
  projectLocalTask,
  remoteDispatchReceiptId,
} from "../../server/bots/control-plane";
import { ControlPlaneRuntime } from "../../server/bots/control-plane/runtime";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "paseo-cp-migrate-"));
  tempDirs.push(dir);
  return dir;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("migrateLegacyControlPlane", () => {
  it("backs up and atomically imports tasks, inbox, dispatches, and delegations while preserving IDs and originals", async () => {
    const dataDir = createTempDir();
    mkdirSync(join(dataDir, "projects"), { recursive: true });

    const tasksPayload = {
      version: 1,
      revision: 4,
      tasks: [
        {
          taskId: "t-aaaaaaaaaaaa",
          objective: "Build API",
          context: "v1 endpoints",
          targetBotId: "coder",
          requester: { kind: "user" },
          dependsOn: [],
          status: "completed",
          blockedReason: null,
          maxAttempts: 3,
          activeDispatchId: null,
          attempts: [
            {
              dispatchId: "d-111111111111",
              taskId: "t-aaaaaaaaaaaa",
              index: 1,
              agentId: "agent-a1",
              placement: { kind: "bot-home" },
              startedAt: "2027-01-01T01:00:00.000Z",
              heartbeatAt: "2027-01-01T01:01:00.000Z",
              settledAt: "2027-01-01T01:02:00.000Z",
              state: "timed-out",
              retryOf: null,
            },
            {
              dispatchId: "d-222222222222",
              taskId: "t-aaaaaaaaaaaa",
              index: 2,
              agentId: "agent-a2",
              placement: { kind: "bot-home" },
              startedAt: "2027-01-01T01:03:00.000Z",
              heartbeatAt: "2027-01-01T01:04:00.000Z",
              settledAt: "2027-01-01T01:05:00.000Z",
              state: "succeeded",
              retryOf: "d-111111111111",
            },
          ],
          gates: [
            {
              gateId: "g-333333333333",
              taskId: "t-aaaaaaaaaaaa",
              question: "Use REST or RPC?",
              options: ["REST", "RPC"],
              status: "resolved",
              interactionId: "int-1",
              chatId: "chat-1",
              createdAt: "2027-01-01T01:00:30.000Z",
              resolution: {
                value: "REST",
                note: null,
                by: "user",
                at: "2027-01-01T01:00:45.000Z",
              },
            },
          ],
          result: {
            summary: "API built",
            files: ["server/api.ts"],
            evidence: ["unit tests pass"],
          },
          acceptance: {
            at: "2027-01-01T01:06:00.000Z",
            by: "coord",
            evidence: [{ kind: "test", text: "vitest ok" }],
            note: "Ship it",
          },
          requestKey: "api-v1",
          createdAt: "2027-01-01T01:00:00.000Z",
          updatedAt: "2027-01-01T01:06:00.000Z",
        },
        {
          taskId: "t-bbbbbbbbbbbb",
          objective: "Wire frontend",
          context: "",
          targetBotId: "ui-bot",
          requester: { kind: "bot", botId: "coord", agentId: "agent-coord" },
          dependsOn: ["t-aaaaaaaaaaaa"],
          status: "completed",
          blockedReason: null,
          maxAttempts: 2,
          activeDispatchId: null,
          attempts: [
            {
              dispatchId: "d-444444444444",
              taskId: "t-bbbbbbbbbbbb",
              index: 1,
              agentId: "agent-b1",
              placement: { kind: "bot-home" },
              startedAt: "2027-01-01T02:00:00.000Z",
              heartbeatAt: null,
              settledAt: "2027-01-01T02:05:00.000Z",
              state: "succeeded",
              retryOf: null,
            },
          ],
          gates: [],
          result: { summary: "UI wired", files: ["client/app.tsx"], evidence: [] },
          acceptance: null,
          requestKey: null,
          createdAt: "2027-01-01T02:00:00.000Z",
          updatedAt: "2027-01-01T02:05:00.000Z",
        },
      ],
      receipts: [
        {
          taskId: "t-aaaaaaaaaaaa",
          dispatchId: "d-222222222222",
          outcome: "succeeded",
          summary: "API built",
          files: ["server/api.ts"],
          evidence: [{ kind: "command", text: "npm test" }],
          remaining: null,
          reported: true,
          at: "2027-01-01T01:05:00.000Z",
        },
      ],
    };

    const inboxPayload = {
      version: 1,
      revision: 1,
      deliveries: [
        {
          deliveryId: "worker_done:t-bbbbbbbbbbbb:d-444444444444",
          kind: "worker_done",
          taskId: "t-bbbbbbbbbbbb",
          dispatchId: "d-444444444444",
          subject: "Wire frontend completed",
          body: "Ready for review",
          createdAt: "2027-01-01T02:05:01.000Z",
          ackedAt: null,
        },
      ],
    };

    const dispatchesPayload = {
      version: 1,
      dispatches: [
        {
          id: "dsp_0123456789abcdef",
          linkId: "lnk-1",
          projectName: "billing",
          env: "staging",
          botId: "ops",
          chatId: "chat-ops-1",
          serverId: "srv-staging",
          hostLabel: "staging-1",
          workspaceId: "ws-1",
          workspaceName: "billing-staging",
          agentId: "remote-agent-1",
          provider: "claude",
          title: "Run smoke suite",
          task: "Execute smoke checks",
          idempotencyKey: "smoke-1",
          digest: sha256("smoke-1"),
          purpose: "task",
          state: "done",
          stateReason: null,
          turns: 3,
          followUps: 0,
          pendingPermission: null,
          lastReply: "All checks passed",
          misses: 0,
          offlineSince: null,
          offlineNotified: false,
          notices: [
            {
              messageId: "msg-1",
              state: "done",
              at: "2027-01-01T03:05:00.000Z",
              text: "Smoke suite passed",
              sent: true,
              orphaned: false,
            },
          ],
          createdAt: "2027-01-01T03:00:00.000Z",
          updatedAt: "2027-01-01T03:05:00.000Z",
        },
        {
          id: "dsp_fedcba9876543210",
          linkId: "lnk-2",
          projectName: "billing",
          env: "prod",
          botId: "ops",
          chatId: "chat-ops-2",
          serverId: "srv-prod",
          hostLabel: "prod-1",
          workspaceId: "ws-2",
          workspaceName: "billing-prod",
          agentId: "remote-agent-2",
          provider: "codex",
          title: "Verify prod health",
          task: "Check metrics",
          idempotencyKey: "health-1",
          digest: sha256("health-1"),
          purpose: "task",
          state: "done",
          stateReason: null,
          turns: 1,
          followUps: 0,
          pendingPermission: null,
          lastReply: "Healthy",
          misses: 0,
          offlineSince: null,
          offlineNotified: false,
          notices: [
            {
              messageId: "msg-2",
              state: "done",
              at: "2027-01-01T04:05:00.000Z",
              text: "Prod health check done",
              sent: false,
              orphaned: true,
            },
          ],
          createdAt: "2027-01-01T04:00:00.000Z",
          updatedAt: "2027-01-01T04:05:00.000Z",
        },
      ],
    };

    const delegationKey = sha256("handoff-1");
    const delegationsPayload = {
      [delegationKey]: {
        key: delegationKey,
        requesterBotId: "coord",
        requesterAgentId: "agent-coord",
        targetBotId: "reviewer",
        digest: sha256("review PR"),
        agentId: "agent-reviewer-1",
        state: "dispatched",
        at: "2027-01-01T05:00:00.000Z",
      },
    };

    const tasksJson = JSON.stringify(tasksPayload, null, 2);
    writeFileSync(join(dataDir, "tasks.json"), tasksJson);
    writeFileSync(join(dataDir, "inbox.json"), JSON.stringify(inboxPayload, null, 2));
    writeFileSync(
      join(dataDir, "projects", "dispatches.json"),
      JSON.stringify(dispatchesPayload, null, 2),
    );
    writeFileSync(join(dataDir, "delegations.json"), JSON.stringify(delegationsPayload, null, 2));

    const store = new ControlPlaneStore(join(dataDir, "control-plane.sqlite"));
    try {
      const result = await migrateLegacyControlPlane(store, {
        dataDir,
        now: () => new Date("2027-01-01T06:00:00.000Z"),
      });

      expect(result.migrated).toBe(true);
      expect(result.alreadyDone).toBe(false);
      expect(result.backupDir).not.toBeNull();
      expect(result.counts).toEqual({
        tasks: 2,
        taskDeps: 1,
        taskRuns: 3,
        taskReceipts: 1,
        taskGates: 1,
        inboxDeliveries: 1,
        dispatches: 2,
        dispatchDeliveries: 2,
        dispatchReceipts: 2,
        delegations: 1,
        skippedInvalidRows: 0,
      });

      // Backup exists with exact contents & 0600 permissions, and original files stay untouched
      expect(readFileSync(join(result.backupDir!, "tasks.json"), "utf8")).toBe(tasksJson);
      expect(existsSync(join(result.backupDir!, "projects", "dispatches.json"))).toBe(true);
      expect(readFileSync(join(dataDir, "tasks.json"), "utf8")).toBe(tasksJson);
      if (process.platform !== "win32") {
        expect(statSync(join(result.backupDir!, "tasks.json")).mode & 0o777).toBe(0o600);
      }

      // Preserved IDs & status mapping
      const taskA = store.getOrderDetail("t-aaaaaaaaaaaa");
      expect(taskA?.order.status).toBe("accepted");
      expect(taskA?.runs.map((r) => [r.runId, r.state, r.retryOfRunId])).toEqual([
        ["d-111111111111", "timed_out", null],
        ["d-222222222222", "succeeded", "d-111111111111"],
      ]);
      expect(taskA?.gates[0]?.gateId).toBe("g-333333333333");
      expect(taskA?.receipts).toHaveLength(1);
      // 回执 ID 与 runtime 投影的确定性 ID 一致，重放时按主键幂等去重
      expect(taskA?.receipts[0]?.id).toBe(localTaskReceiptId("d-222222222222"));
      // 迁移订单按完整订单字段计算 content_digest，避免 NULL 跳过后续 requestKey 冲突检测
      expect(taskA?.order.contentDigest).toBe(
        computeOrderContentDigest({
          objective: "Build API",
          context: "v1 endpoints",
          targetKind: "local_bot",
          targetBotId: "coder",
          serverId: null,
          workspaceId: null,
          linkId: null,
          env: "",
          projectName: "",
          purpose: "task",
          goalId: null,
          parentOrderId: null,
          dependsOn: [],
          maxAttempts: 3,
        }),
      );
      expect(taskA?.order.contentDigest).not.toBeNull();

      const taskB = store.getOrderDetail("t-bbbbbbbbbbbb");
      expect(taskB?.order.status).toBe("awaiting_review");
      expect(taskB?.dependsOn).toEqual(["t-aaaaaaaaaaaa"]);
      expect(taskB?.deliveries[0]?.deliveryId).toBe("worker_done:t-bbbbbbbbbbbb:d-444444444444");

      // Dispatch with sent notice -> accepted; dispatch with orphaned unsent notice -> awaiting_review
      expect(store.getOrder("dsp_0123456789abcdef")?.status).toBe("accepted");
      expect(store.getOrder("dsp_fedcba9876543210")?.status).toBe("awaiting_review");
      const dispatchDetail = store.getOrderDetail("dsp_0123456789abcdef");
      expect(dispatchDetail?.deliveries[0]?.deliveryId).toBe("dlv_msg-1");
      expect(dispatchDetail?.deliveries[0]?.deliveryKey).toBe(
        "dispatch:dsp_0123456789abcdef:msg-1",
      );
      expect(dispatchDetail?.order.contentDigest).toBe(
        computeOrderContentDigest({
          objective: "Run smoke suite",
          context: "Execute smoke checks",
          targetKind: "remote_agent",
          targetBotId: "ops",
          serverId: "srv-staging",
          workspaceId: "ws-1",
          linkId: "lnk-1",
          env: "staging",
          projectName: "billing",
          purpose: "task",
          goalId: null,
          parentOrderId: null,
          dependsOn: [],
          maxAttempts: 1,
        }),
      );
      // 历史已结算 dispatch 迁移时补写与 runtime 一致的确定性回执，避免 Accept 永远缺证据。
      expect(dispatchDetail?.receipts).toHaveLength(1);
      expect(dispatchDetail?.receipts[0]?.id).toBe(remoteDispatchReceiptId("dsp_0123456789abcdef"));
      expect(dispatchDetail?.receipts[0]?.evidence[0]?.verification).toBe("runtime_verified");

      // Handoff delegation imported
      const handoff = store.getOrder(`ho_${delegationKey.slice(0, 16)}`);
      expect(handoff?.kind).toBe("handoff");
      expect(handoff?.status).toBe("running");

      // Second invocation is idempotent (alreadyDone: true, no duplicate rows)
      const second = await migrateLegacyControlPlane(store, {
        dataDir,
        now: () => new Date("2027-01-01T07:00:00.000Z"),
      });
      expect(second.alreadyDone).toBe(true);
      expect(second.migrated).toBe(false);
      expect(second.backupDir).toBeNull();
      expect(store.listOrders()).toHaveLength(5);
    } finally {
      store.close();
    }
  });

  it("aborts cleanly on corrupt legacy JSON without writing partial SQLite rows", async () => {
    const dataDir = createTempDir();
    writeFileSync(join(dataDir, "tasks.json"), "{ not valid json");

    const store = new ControlPlaneStore(join(dataDir, "control-plane.sqlite"));
    try {
      await expect(migrateLegacyControlPlane(store, { dataDir })).rejects.toThrow(
        /Couldn't parse legacy JSON/,
      );
      expect(store.getMeta("legacy_import_v1")).toBeNull();
      expect(store.listOrders()).toHaveLength(0);
      expect(readFileSync(join(dataDir, "tasks.json"), "utf8")).toBe("{ not valid json");
    } finally {
      store.close();
    }
  });

  it("records meta cleanly when no legacy JSON files exist", async () => {
    const dataDir = createTempDir();
    const store = new ControlPlaneStore(join(dataDir, "control-plane.sqlite"));
    try {
      const result = await migrateLegacyControlPlane(store, { dataDir });
      expect(result.migrated).toBe(false);
      expect(result.alreadyDone).toBe(false);
      expect(result.backupDir).toBeNull();
      expect(store.getMeta("legacy_import_v1")).not.toBeNull();
    } finally {
      store.close();
    }
  });

  it("throws on malformed legacy root structures instead of silently importing nothing", async () => {
    const dataDir = createTempDir();
    writeFileSync(join(dataDir, "tasks.json"), "[]");
    const store = new ControlPlaneStore(join(dataDir, "control-plane.sqlite"));
    try {
      await expect(migrateLegacyControlPlane(store, { dataDir })).rejects.toThrow(
        /must contain a JSON object/,
      );
      expect(store.getMeta("legacy_import_v1")).toBeNull();

      writeFileSync(join(dataDir, "tasks.json"), JSON.stringify({ tasks: { bad: true } }));
      await expect(migrateLegacyControlPlane(store, { dataDir })).rejects.toThrow(
        /must be an array/,
      );
      expect(store.getMeta("legacy_import_v1")).toBeNull();
    } finally {
      store.close();
    }
  });

  it("warns and records skipped invalid rows without marking a silent lossless migration", async () => {
    const dataDir = createTempDir();
    const validTask = {
      taskId: "t-cccccccccccc",
      objective: "Valid task",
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
      createdAt: "2027-01-01T01:00:00.000Z",
      updatedAt: "2027-01-01T01:00:00.000Z",
    };
    writeFileSync(
      join(dataDir, "tasks.json"),
      JSON.stringify({ version: 1, tasks: [validTask, { taskId: "not-a-valid-task" }] }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new ControlPlaneStore(join(dataDir, "control-plane.sqlite"));
    try {
      const result = await migrateLegacyControlPlane(store, {
        dataDir,
        now: () => new Date("2027-01-01T06:00:00.000Z"),
      });
      expect(result.migrated).toBe(true);
      expect(result.counts.tasks).toBe(1);
      expect(result.counts.skippedInvalidRows).toBe(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("skipped 1 invalid legacy row"));
      const meta = JSON.parse(store.getMeta("legacy_import_v1") ?? "{}") as {
        counts?: { skippedInvalidRows?: number };
      };
      expect(meta.counts?.skippedInvalidRows).toBe(1);
      expect(store.listOrders()).toHaveLength(1);
    } finally {
      warn.mockRestore();
      store.close();
    }
  });

  it("migrates 200 evidence items and keeps deterministic receipts idempotent on replay", async () => {
    const dataDir = createTempDir();
    const evidence = Array.from({ length: 200 }, (_, index) => `evidence-${index}`);
    writeFileSync(
      join(dataDir, "tasks.json"),
      JSON.stringify({
        version: 1,
        tasks: [
          {
            taskId: "t-dddddddddddd",
            objective: "Large evidence task",
            context: "",
            targetBotId: "coder",
            requester: { kind: "user" },
            requestKey: null,
            dependsOn: [],
            maxAttempts: 2,
            status: "completed",
            blockedReason: null,
            activeDispatchId: null,
            attempts: [
              {
                dispatchId: "d-555555555555",
                taskId: "t-dddddddddddd",
                index: 1,
                agentId: "agent-d1",
                placement: { kind: "bot-home" },
                state: "succeeded",
                retryOf: null,
                startedAt: "2027-01-01T01:00:00.000Z",
                settledAt: "2027-01-01T01:02:00.000Z",
                heartbeatAt: null,
              },
            ],
            gates: [],
            result: { summary: "Done", files: [], evidence },
            acceptance: null,
            createdAt: "2027-01-01T01:00:00.000Z",
            updatedAt: "2027-01-01T01:02:00.000Z",
          },
        ],
        receipts: [
          {
            taskId: "t-dddddddddddd",
            dispatchId: "d-555555555555",
            outcome: "succeeded",
            summary: "Done",
            files: [],
            evidence: [{ kind: "note", text: "receipt note" }],
            remaining: null,
            reported: true,
            at: "2027-01-01T01:02:00.000Z",
          },
        ],
      }),
    );
    const store = new ControlPlaneStore(join(dataDir, "control-plane.sqlite"));
    try {
      const first = await migrateLegacyControlPlane(store, {
        dataDir,
        now: () => new Date("2027-01-01T06:00:00.000Z"),
      });
      expect(first.migrated).toBe(true);
      expect(first.counts.taskReceipts).toBe(1);
      const detail = store.getOrderDetail("t-dddddddddddd");
      expect(detail?.order.result?.evidence).toHaveLength(200);
      expect(detail?.receipts).toHaveLength(1);
      expect(detail?.receipts[0]?.id).toBe(localTaskReceiptId("d-555555555555"));

      // 删除 meta 模拟重放：确定性回执 ID 与 INSERT OR IGNORE 保证不产生重复行且不报误导性冲突
      store.deleteMeta("legacy_import_v1");
      const replay = await migrateLegacyControlPlane(store, {
        dataDir,
        now: () => new Date("2027-01-01T07:00:00.000Z"),
      });
      expect(replay.migrated).toBe(true);
      expect(replay.conflicts).toEqual([]);
      const replayed = store.getOrderDetail("t-dddddddddddd");
      expect(replayed?.receipts).toHaveLength(1);
      expect(replayed?.receipts[0]?.id).toBe(localTaskReceiptId("d-555555555555"));
      expect(store.listOrders()).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it("records conflicts and skips child rows when an order insert is ignored", async () => {
    const dataDir = createTempDir();
    mkdirSync(join(dataDir, "projects"), { recursive: true });
    const baseDispatch = {
      id: "dsp_1111111111111111",
      linkId: "lnk-dup",
      projectName: "shop",
      env: "dev",
      botId: "ops",
      chatId: "chat-ops",
      serverId: "srv-dev",
      hostLabel: "dev-1",
      workspaceId: "ws-1",
      workspaceName: "main",
      agentId: "ag-1",
      provider: "mock",
      title: "First",
      task: "Run first",
      idempotencyKey: "dup-1",
      digest: sha256("dup-1"),
      purpose: "task",
      state: "done",
      stateReason: null,
      turns: 1,
      followUps: 0,
      pendingPermission: null,
      lastReply: "ok",
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      notices: [
        {
          messageId: "msg-dup-1",
          state: "done",
          at: "2027-01-01T00:05:00.000Z",
          text: "done",
          sent: true,
          orphaned: false,
        },
      ],
      createdAt: "2027-01-01T00:00:00.000Z",
      updatedAt: "2027-01-01T00:05:00.000Z",
    };
    writeFileSync(
      join(dataDir, "projects", "dispatches.json"),
      JSON.stringify({
        version: 1,
        dispatches: [
          baseDispatch,
          {
            ...baseDispatch,
            id: "dsp_2222222222222222",
            title: "Duplicate",
            task: "Run second",
            notices: [
              {
                messageId: "msg-dup-2",
                state: "done",
                at: "2027-01-01T00:06:00.000Z",
                text: "ignored",
                sent: true,
                orphaned: false,
              },
            ],
          },
        ],
      }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new ControlPlaneStore(join(dataDir, "control-plane.sqlite"));
    try {
      const result = await migrateLegacyControlPlane(store, { dataDir });
      expect(result.migrated).toBe(true);
      expect(result.counts.dispatches).toBe(1);
      expect(result.counts.dispatchDeliveries).toBe(1);
      expect(result.conflicts).toEqual([
        expect.objectContaining({ entity: "work_order", id: "dsp_2222222222222222" }),
      ]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("recorded 1 conflict"));
      expect(store.listOrders()).toHaveLength(1);
      expect(store.getOrderDetail("dsp_1111111111111111")?.deliveries).toHaveLength(1);
      expect(store.getOrderDetail("dsp_2222222222222222")).toBeNull();
    } finally {
      warn.mockRestore();
      store.close();
    }
  });

  it("checks migration meta inside the transaction so concurrent starts only migrate once", async () => {
    const dataDir = createTempDir();
    writeFileSync(
      join(dataDir, "tasks.json"),
      JSON.stringify({
        version: 1,
        tasks: [],
        receipts: [],
      }),
    );
    const store = new ControlPlaneStore(join(dataDir, "control-plane.sqlite"));
    try {
      const [a, b] = await Promise.all([
        migrateLegacyControlPlane(store, {
          dataDir,
          now: () => new Date("2027-01-01T06:00:00.000Z"),
        }),
        migrateLegacyControlPlane(store, {
          dataDir,
          now: () => new Date("2027-01-01T06:00:00.000Z"),
        }),
      ]);
      const results = [a, b];
      expect(results.filter((item) => item.migrated)).toHaveLength(1);
      expect(results.filter((item) => item.alreadyDone)).toHaveLength(1);
      expect(store.getMeta("legacy_import_v1")).not.toBeNull();
    } finally {
      store.close();
    }
  });

  it("skips rows that fail target schema validation without rolling back the rest of the migration", async () => {
    const dataDir = createTempDir();
    mkdirSync(join(dataDir, "projects"), { recursive: true });
    const validDispatch = DispatchSchema.parse({
      id: "dsp_abcdefabcdefabcd",
      linkId: "lnk-ok",
      projectName: "shop",
      env: "dev",
      botId: "ops",
      chatId: "chat-ops",
      serverId: "srv-dev",
      hostLabel: "dev-1",
      workspaceId: "ws-1",
      workspaceName: "main",
      agentId: "ag-1",
      provider: "mock",
      title: "Valid dispatch",
      task: "Do valid work",
      idempotencyKey: "valid-1",
      digest: sha256("valid-1"),
      purpose: "task",
      state: "done",
      lastReply: "done",
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      notices: [],
      createdAt: "2027-01-01T00:00:00.000Z",
      updatedAt: "2027-01-01T00:05:00.000Z",
    });
    const invalidDispatch = DispatchSchema.parse({
      ...validDispatch,
      id: "dsp_aaaaaaaaaaaaaaaa",
      idempotencyKey: "bad-1",
      title: "",
    });
    const validKey = sha256("handoff-ok");
    const invalidKey = sha256("handoff-bad");
    writeFileSync(
      join(dataDir, "projects", "dispatches.json"),
      JSON.stringify({
        version: 1,
        dispatches: [validDispatch, invalidDispatch],
      }),
    );
    writeFileSync(
      join(dataDir, "delegations.json"),
      JSON.stringify({
        [validKey]: {
          key: validKey,
          requesterBotId: "coord",
          requesterAgentId: "agent-coord",
          targetBotId: "reviewer",
          digest: sha256("review"),
          agentId: "agent-reviewer",
          state: "dispatched",
          at: "2027-01-01T05:00:00.000Z",
        },
        [invalidKey]: {
          key: invalidKey,
          requesterBotId: "coord",
          requesterAgentId: "agent-coord",
          targetBotId: "",
          digest: sha256("review-bad"),
          agentId: "agent-reviewer",
          state: "dispatched",
          at: "2027-01-01T05:00:00.000Z",
        },
      }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new ControlPlaneStore(join(dataDir, "control-plane.sqlite"));
    try {
      const result = await migrateLegacyControlPlane(store, { dataDir });
      expect(result.migrated).toBe(true);
      expect(result.counts.dispatches).toBe(1);
      expect(result.counts.dispatchReceipts).toBe(1);
      expect(result.counts.delegations).toBe(1);
      expect(result.counts.skippedInvalidRows).toBe(2);
      expect(store.getOrder("dsp_abcdefabcdefabcd")?.status).toBe("accepted");
      expect(store.getOrder("dsp_aaaaaaaaaaaaaaaa")).toBeNull();
      expect(store.getOrder(`ho_${validKey.slice(0, 16)}`)).not.toBeNull();
      expect(store.getOrder(`ho_${invalidKey.slice(0, 16)}`)).toBeNull();
      expect(result.conflicts).toEqual([
        expect.objectContaining({ entity: "work_order", id: "dsp_aaaaaaaaaaaaaaaa" }),
        expect.objectContaining({ entity: "work_order", id: `ho_${invalidKey.slice(0, 16)}` }),
      ]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("skipped 2 invalid legacy row"));
    } finally {
      warn.mockRestore();
      store.close();
    }
  });

  it("merges dependencies and child rows idempotently when orders already exist before migration", async () => {
    const dataDir = createTempDir();
    mkdirSync(join(dataDir, "projects"), { recursive: true });
    const taskA = TaskSchema.parse({
      taskId: "t-aaaa1111aaaa",
      objective: "Task A",
      context: "",
      targetBotId: "coder",
      requester: { kind: "user" },
      requestKey: "pre-a",
      dependsOn: [],
      maxAttempts: 2,
      status: "completed",
      blockedReason: null,
      result: { summary: "A done", files: [], evidence: [] },
      acceptance: null,
      activeDispatchId: null,
      attempts: [
        {
          dispatchId: "d-111111111111",
          taskId: "t-aaaa1111aaaa",
          index: 1,
          agentId: "agent-a1",
          placement: { kind: "bot-home" },
          state: "succeeded",
          retryOf: null,
          startedAt: "2027-01-01T01:00:00.000Z",
          settledAt: "2027-01-01T01:02:00.000Z",
          heartbeatAt: null,
        },
      ],
      gates: [],
      createdAt: "2027-01-01T01:00:00.000Z",
      updatedAt: "2027-01-01T01:02:00.000Z",
    });
    const taskB = TaskSchema.parse({
      taskId: "t-bbbb2222bbbb",
      objective: "Task B",
      context: "",
      targetBotId: "coder",
      requester: { kind: "user" },
      requestKey: "pre-b",
      dependsOn: ["t-aaaa1111aaaa"],
      maxAttempts: 2,
      status: "ready",
      blockedReason: null,
      result: null,
      acceptance: null,
      activeDispatchId: null,
      attempts: [],
      gates: [],
      createdAt: "2027-01-01T01:00:00.000Z",
      updatedAt: "2027-01-01T01:00:00.000Z",
    });
    const dispatchA = DispatchSchema.parse({
      id: "dsp_1234123412341234",
      linkId: "lnk-pre",
      projectName: "shop",
      env: "dev",
      botId: "ops",
      chatId: "chat-ops",
      serverId: "srv-dev",
      hostLabel: "dev-1",
      workspaceId: "ws-1",
      workspaceName: "main",
      agentId: "ag-1",
      provider: "mock",
      title: "Pre-projected dispatch",
      task: "Already projected work",
      idempotencyKey: "pre-dsp-1",
      digest: sha256("pre-dsp-1"),
      purpose: "task",
      state: "done",
      lastReply: "ok",
      misses: 0,
      offlineSince: null,
      offlineNotified: false,
      notices: [
        {
          messageId: "msg-pre-1",
          state: "done",
          text: "done",
          sent: true,
          orphaned: false,
          at: "2027-01-01T00:05:00.000Z",
        },
      ],
      createdAt: "2027-01-01T00:00:00.000Z",
      updatedAt: "2027-01-01T00:05:00.000Z",
    });
    const dispatchB = DispatchSchema.parse({
      ...dispatchA,
      id: "dsp_5678567856785678",
      idempotencyKey: "pre-dsp-2",
      title: "Fresh dispatch",
      notices: [
        {
          messageId: "msg-new-1",
          state: "done",
          text: "done",
          sent: true,
          orphaned: false,
          at: "2027-01-01T00:06:00.000Z",
        },
      ],
    });
    writeFileSync(
      join(dataDir, "tasks.json"),
      JSON.stringify({
        version: 1,
        tasks: [taskA, taskB],
        receipts: [
          {
            taskId: "t-aaaa1111aaaa",
            dispatchId: "d-111111111111",
            outcome: "succeeded",
            summary: "A done",
            files: [],
            evidence: [{ kind: "note", text: "receipt note" }],
            remaining: null,
            reported: true,
            at: "2027-01-01T01:02:00.000Z",
          },
        ],
      }),
    );
    writeFileSync(
      join(dataDir, "projects", "dispatches.json"),
      JSON.stringify({ version: 1, dispatches: [dispatchA, dispatchB] }),
    );

    const runtime = new ControlPlaneRuntime({ dataDir });
    try {
      // 模拟迁移前实时投影：同 id 订单与运行、通知已存在，但任务回执尚未写入。
      runtime.store.projectRemoteDispatches([projectDispatch(dispatchA)]);
      runtime.store.projectLocalTask(projectLocalTask(taskA));
      expect(runtime.store.getOrderDetail("t-aaaa1111aaaa")?.receipts).toHaveLength(0);

      const result = await runtime.start();
      expect(result.migrated).toBe(true);
      expect(result.counts).toMatchObject({
        tasks: 1,
        taskDeps: 1,
        taskRuns: 0,
        taskReceipts: 1,
        dispatches: 1,
        dispatchDeliveries: 1,
        dispatchReceipts: 1,
        skippedInvalidRows: 0,
      });
      // 同 ID 已存在主记录幂等补齐子表，不推送误导性 conflicts。
      expect(result.conflicts).toEqual([]);
      // 已存在订单仍被补齐回执与依赖边。
      const taskADetail = runtime.store.getOrderDetail("t-aaaa1111aaaa");
      expect(taskADetail?.receipts).toHaveLength(1);
      expect(taskADetail?.receipts[0]?.id).toBe(localTaskReceiptId("d-111111111111"));
      expect(runtime.store.getOrderDetail("t-bbbb2222bbbb")?.dependsOn).toEqual(["t-aaaa1111aaaa"]);
      const dispatchADetail = runtime.store.getOrderDetail("dsp_1234123412341234");
      expect(dispatchADetail?.receipts[0]?.id).toBe(
        remoteDispatchReceiptId("dsp_1234123412341234"),
      );
      expect(dispatchADetail?.deliveries).toHaveLength(1);
      expect(runtime.store.getOrder("dsp_5678567856785678")?.status).toBe("accepted");

      // 删除 meta 重放：全部写入保持幂等，不新增行、不丢依赖边。
      runtime.store.deleteMeta("legacy_import_v1");
      const replay = await migrateLegacyControlPlane(runtime.store, { dataDir });
      expect(replay.migrated).toBe(true);
      expect(replay.conflicts).toEqual([]);
      expect(replay.counts).toMatchObject({
        tasks: 0,
        taskDeps: 0,
        taskRuns: 0,
        taskReceipts: 0,
        dispatches: 0,
        dispatchDeliveries: 0,
        dispatchReceipts: 0,
        delegations: 0,
      });
      expect(runtime.store.listOrders()).toHaveLength(4);
      expect(runtime.store.getOrderDetail("t-aaaa1111aaaa")?.receipts).toHaveLength(1);
      expect(runtime.store.getOrderDetail("t-bbbb2222bbbb")?.dependsOn).toEqual(["t-aaaa1111aaaa"]);
      expect(runtime.store.getOrderDetail("dsp_1234123412341234")?.deliveries).toHaveLength(1);
    } finally {
      await runtime.close();
    }
  });

  it("writes empty-directory meta inside transaction and redacts secrets in legacy task summaries", async () => {
    const emptyDir = createTempDir();
    const store = new ControlPlaneStore(join(emptyDir, "control-plane.sqlite"));
    try {
      const [first, second] = await Promise.all([
        migrateLegacyControlPlane(store, { dataDir: emptyDir }),
        migrateLegacyControlPlane(store, { dataDir: emptyDir }),
      ]);
      expect([first.alreadyDone, second.alreadyDone].sort()).toEqual([false, true]);
      expect(store.getMeta("legacy_import_v1")).not.toBeNull();
    } finally {
      store.close();
    }

    const secretDir = createTempDir();
    writeFileSync(
      join(secretDir, "tasks.json"),
      JSON.stringify({
        version: 1,
        tasks: [
          TaskSchema.parse({
            taskId: "t-999988887777",
            objective: "Legacy secret check",
            context: "",
            targetBotId: "coder",
            requester: { kind: "user" },
            requestKey: null,
            dependsOn: [],
            maxAttempts: 2,
            status: "completed",
            blockedReason: null,
            result: {
              summary: "Done with token=sk_legacy_secret_000",
              files: [],
              evidence: ["api_key=key_legacy_111"],
            },
            acceptance: null,
            activeDispatchId: null,
            attempts: [],
            gates: [],
            createdAt: "2027-01-01T00:00:00.000Z",
            updatedAt: "2027-01-01T00:01:00.000Z",
          }),
        ],
        receipts: [],
      }),
    );
    const store2 = new ControlPlaneStore(join(secretDir, "control-plane.sqlite"));
    try {
      await migrateLegacyControlPlane(store2, { dataDir: secretDir });
      const order = store2.getOrder("t-999988887777");
      expect(order?.result?.summary).not.toContain("sk_legacy_secret_000");
      expect(order?.result?.evidence[0]?.text).not.toContain("key_legacy_111");
    } finally {
      store2.close();
    }
  });
});
