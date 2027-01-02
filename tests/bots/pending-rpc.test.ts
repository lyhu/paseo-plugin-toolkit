import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_LABEL } from "../../shared/bots/bot";
import {
  ASKED_BY_LABEL,
  ASKED_IN_LABEL,
  HANDOFF_REQUEST_METADATA,
} from "../../shared/bots/handoff";
import { DispatchSchema } from "../../shared/bots/projects";
import { pendingListRpc } from "../../shared/bots/rpc/pending";
import { TASK_WORKER_LABEL, TaskSchema } from "../../shared/bots/tasks";
import { pluginDataPath } from "../../server/bots/bot-home";
import { ControlPlaneStore } from "../../server/bots/control-plane";
import { PolicyEngine } from "../../server/bots/policy";
import { listPendingWork, diagnoseBots } from "../../server/bots/pending";
import { RemoteServices } from "../../server/bots/remote";
import { resetTaskStore } from "../../server/bots/tasks";
import { fakeHost, makeBot } from "./helpers";

let home: string;
let previousHome: string | undefined;
let previousTasks: string | undefined;

beforeAll(() => {
  previousHome = process.env.PASEO_HOME;
  previousTasks = process.env.PASEO_BOTS_TASKS;
});

afterAll(() => {
  if (previousTasks === undefined) delete process.env.PASEO_BOTS_TASKS;
  else process.env.PASEO_BOTS_TASKS = previousTasks;
  if (previousHome === undefined) delete process.env.PASEO_HOME;
  else process.env.PASEO_HOME = previousHome;
});

beforeEach(async () => {
  const temporary = process.env.HS_TEMP || join(homedir(), "Temp");
  await mkdir(temporary, { recursive: true });
  home = await mkdtemp(join(temporary, "paseo-pending-"));
  process.env.PASEO_HOME = home;
});

afterEach(async () => {
  vi.restoreAllMocks();
  resetTaskStore();
  if (previousTasks === undefined) delete process.env.PASEO_BOTS_TASKS;
  else process.env.PASEO_BOTS_TASKS = previousTasks;
  if (previousHome === undefined) delete process.env.PASEO_HOME;
  else process.env.PASEO_HOME = previousHome;
  await rm(home, { recursive: true, force: true });
});

interface FakeAgent {
  id: string;
  pendingPermissions: { id: string; kind: string; name: string; title?: string }[];
}

function fakePaseo(entries: Record<string, FakeAgent[]>) {
  return {
    agents: {
      list: async (options: { filter: { labels: Record<string, string> } }) => {
        const botId = options.filter.labels[BOT_LABEL]!;
        return {
          entries: (entries[botId] ?? []).map((agent) => ({
            agent: {
              id: agent.id,
              labels: { [BOT_LABEL]: botId },
              pendingPermissions: agent.pendingPermissions,
            },
          })),
          pageInfo: { hasMore: false, nextCursor: null },
        };
      },
    },
  } as never;
}

const interactionCard = (id: string, botId: string, agentId: string, status = "pending") => ({
  id,
  botId,
  agentId,
  spec: { kind: "draft", title: "Reply to Ada", text: "Hello Ada." },
  status,
  response: null,
  createdAt: "2026-09-27T00:00:00.000Z",
  resolvedAt: status === "pending" ? null : "2026-09-27T01:00:00.000Z",
  error: null,
});

const proposalRecord = (id: string, botId: string, status = "pending") => ({
  id,
  botId,
  agentId: "chat-proposal",
  kind: "skill",
  status,
  createdAt: "2026-09-27T02:00:00.000Z",
  resolvedAt: status === "pending" ? null : "2026-09-27T03:00:00.000Z",
  data: {
    name: "weekly-report",
    description: "Weekly report",
    text: "---\nname: weekly-report\n---\n",
  },
});

async function writeInteraction(card: ReturnType<typeof interactionCard>): Promise<void> {
  const directory = join(pluginDataPath(), "interactions");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${card.id}.json`), JSON.stringify(card), "utf8");
}

async function writeProposals(proposals: ReturnType<typeof proposalRecord>[]): Promise<void> {
  await mkdir(pluginDataPath(), { recursive: true });
  await writeFile(join(pluginDataPath(), "proposals.json"), JSON.stringify({ proposals }), "utf8");
}

describe("pending list RPC data", () => {
  it("按需检查只返回本机审批数量与迁移、调度状态，冲突消除后可重新检查", async () => {
    const host = fakeHost([makeBot()]);
    host.attach(
      fakePaseo({
        "bot-1": [
          {
            id: "chat",
            pendingPermissions: [{ id: "request", kind: "tool", name: "private command" }],
          },
        ],
      }),
    );
    const legacy = join(home, "plugin-data", "paseo-bots");
    await mkdir(legacy, { recursive: true });
    expect(await diagnoseBots(host, true)).toEqual({
      approvals: 1,
      migration: true,
      scheduler: true,
    });
    await rm(legacy, { recursive: true });
    expect(await diagnoseBots(host, false)).toEqual({
      approvals: 1,
      migration: false,
      scheduler: false,
    });
  });

  it("跨页重复的委派仅采用最新会话的权限，不把其他机器人的卡片算作待输入", async () => {
    const host = fakeHost([makeBot({ id: "lead" }), makeBot({ id: "ops" })]);
    host.attachRemote(new RemoteServices(host));
    const worker = {
      id: "worker",
      status: "running",
      labels: { [BOT_LABEL]: "ops", [ASKED_BY_LABEL]: "lead", [ASKED_IN_LABEL]: "original" },
      updatedAt: "2026-09-27T04:00:00.000Z",
      pendingPermissions: [],
    };
    const old = {
      ...worker,
      updatedAt: "2026-09-27T03:00:00.000Z",
      pendingPermissions: [{ id: "resolved", name: "Run" }],
    };
    const list = vi.fn(async ({ filter, page }) => {
      if (filter.labels[BOT_LABEL] !== "ops") return { entries: [] };
      if (!page.cursor)
        return { entries: [{ agent: old }], pageInfo: { hasMore: true, nextCursor: "next" } };
      return { entries: [{ agent: worker }, { agent: old }] };
    });
    host.attach({ agents: { list } } as never);
    await writeInteraction(interactionCard("i-123456789012345678901234", "lead", "worker"));
    const result = await listPendingWork(host, undefined, true);
    expect(result.items.map((item) => item.kind)).toEqual(["interaction"]);
    expect(result.work?.items).toMatchObject([{ id: "worker", state: "running" }]);
    Object.assign(worker, { archivedAt: worker.updatedAt });
    expect((await listPendingWork(host, undefined, true)).work?.items).toEqual([]);
  });

  it("任务编排开启后区分完成、验收和阻塞，账本不可用也保留其余工作项", async () => {
    const host = fakeHost([makeBot()]);
    host.attach(fakePaseo({ "bot-1": [{ id: "worker", pendingPermissions: [] }] }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const at = "2026-09-27T04:00:00.000Z";
    const task = TaskSchema.parse({
      taskId: "t-aaaaaaaaaaaa",
      objective: "Run tests",
      status: "completed",
      targetBotId: "bot-1",
      requester: { kind: "user" },
      requestKey: null,
      activeDispatchId: null,
      result: { summary: "PASS", evidence: ["log"], files: [] },
      createdAt: at,
      updatedAt: at,
      attempts: [
        {
          taskId: "t-aaaaaaaaaaaa",
          dispatchId: "d-aaaaaaaaaaaa",
          index: 1,
          agentId: "worker",
          placement: { kind: "bot-home" },
          state: "succeeded",
          retryOf: null,
          startedAt: at,
          settledAt: at,
          heartbeatAt: null,
        },
      ],
    });
    await mkdir(pluginDataPath(), { recursive: true });
    await writeFile(
      join(pluginDataPath(), "tasks.json"),
      JSON.stringify([
        task,
        {
          ...task,
          taskId: "t-bbbbbbbbbbbb",
          attempts: [],
          acceptance: { at, by: "lead", evidence: [], note: null },
        },
        {
          ...task,
          taskId: "t-cccccccccccc",
          attempts: [],
          status: "blocked",
          result: null,
          blockedReason: "token=private",
        },
      ]),
    );
    process.env.PASEO_BOTS_TASKS = "0";
    expect((await listPendingWork(host, undefined, true)).work?.items).toEqual([]);
    delete process.env.PASEO_BOTS_TASKS;
    const { work } = pendingListRpc.output.parse(await listPendingWork(host, undefined, true));
    expect(work?.dispatchesOk).toBe(false);
    expect(work?.items).toMatchObject([
      { kind: "task", state: "blocked", detail: "token=[redacted]" },
      { kind: "task", state: "completed", agentId: "worker", detail: "PASS" },
      { kind: "task", state: "accepted", agentId: null },
    ]);
  });

  it("远端派发只投影本机负责人的坐标和进度，审批仍在目标节点，报告不进待办", async () => {
    const host = fakeHost([makeBot(), makeBot({ id: "old", archived: true })]);
    const remote = new RemoteServices(host);
    host.attachRemote(remote);
    host.attach(fakePaseo({ "bot-1": [{ id: "origin", pendingPermissions: [] }] }));
    const at = "2026-09-27T04:00:00.000Z";
    const row = DispatchSchema.parse({
      id: "dsp_0123456789abcdef",
      botId: "bot-1",
      chatId: "origin",
      serverId: "node-2",
      agentId: "worker",
      workspaceId: "w",
      workspaceName: "release",
      projectName: "shop",
      env: "prod",
      title: "部署检查",
      state: "needs_input",
      pendingPermission: { id: "p1", title: "token=private" },
      digest: "private",
      idempotencyKey: "private",
      linkId: null,
      lastReply: "private",
      task: "private",
      createdAt: at,
      updatedAt: at,
    });
    await remote.dispatches.change((rows) =>
      rows.push(
        row,
        { ...row, id: "dsp_0000000000000000", botId: "old" },
        { ...row, id: "dsp_1111111111111111", purpose: "bootstrap" },
        { ...row, id: "dsp_2222222222222222", state: "host_offline", chatId: "missing" },
        {
          ...row,
          id: "dsp_3333333333333333",
          state: "pending",
          updatedAt: "2026-09-27T05:00:00.000Z",
          pendingPermission: null,
        },
        { ...row, id: "dsp_4444444444444444", state: "running", pendingPermission: null },
      ),
    );
    const result = pendingListRpc.output.parse(await listPendingWork(host, undefined, true));
    expect(result.items).toEqual([]);
    expect(result.work?.items.map((item) => item.state)).toEqual([
      "needs_input",
      "host_offline",
      "running",
      "pending",
    ]);
    expect(result.work?.items[0]).toMatchObject({
      kind: "dispatch",
      id: row.id,
      state: "needs_input",
      botId: "bot-1",
      origin: { botId: "bot-1", agentId: "origin" },
      remote: {
        serverId: "node-2",
        agentId: "worker",
        location: "shop@prod · node-2 · release",
        requestId: "p1",
      },
    });
    expect(result.work?.items[1]).toMatchObject({
      state: "host_offline",
      origin: null,
      remote: { requestId: null },
    });
    expect(JSON.stringify(result.work)).not.toContain("private");
    expect((await remote.dispatches.get(row.id))?.pendingPermission?.id).toBe("p1");
  });

  it("仅按需汇总普通委派，沿用续聊来源和侧栏状态，排除普通聊天与任务执行会话", async () => {
    const host = fakeHost([makeBot({ id: "lead" }), makeBot({ id: "ops" })]);
    host.attachRemote(new RemoteServices(host));
    const requester = { requesterBotId: "lead", requesterAgentId: "current", notify: true };
    const worker = {
      labels: { [BOT_LABEL]: "ops", [ASKED_BY_LABEL]: "lead", [ASKED_IN_LABEL]: "old" },
      metadata: { [HANDOFF_REQUEST_METADATA]: requester },
      updatedAt: "2026-09-27T04:00:00.000Z",
      title: "Check staging token=private",
      status: "idle",
    };
    const list = vi.fn(async ({ filter }: { filter: { labels: Record<string, string> } }) => ({
      entries: (filter.labels[BOT_LABEL] === "lead"
        ? [{ id: "current", labels: { [BOT_LABEL]: "lead" } }]
        : [
            { ...worker, id: "unread", requiresAttention: true },
            { ...worker, id: "busy", status: "running" },
            { ...worker, id: "question" },
            { ...worker, id: "archived", archivedAt: worker.updatedAt },
            { ...worker, id: "task", labels: { ...worker.labels, [TASK_WORKER_LABEL]: "t-1" } },
          ]
      ).map((agent) => ({ agent })),
      pageInfo: { hasMore: false, nextCursor: null },
    }));
    host.attach({ agents: { list } } as never);
    await writeInteraction(interactionCard("i-123456789012345678901234", "ops", "question"));
    expect((await listPendingWork(host)).work).toBeUndefined();
    list.mockClear();
    const result = await listPendingWork(host, undefined, true);
    expect(list).toHaveBeenCalledTimes(2);
    expect(result.work?.items.map((item) => [item.id, item.state])).toEqual([
      ["question", "needs_input"],
      ["busy", "running"],
      ["unread", "attention"],
    ]);
    expect(result.work?.items[0]).toMatchObject({
      kind: "handoff",
      botId: "ops",
      agentId: "question",
      origin: { botId: "lead", agentId: "current" },
    });
    expect(JSON.stringify(result.work)).not.toContain("private");
  });

  it("collects pending permissions, proposals and interactions with full coverage", async () => {
    const host = fakeHost([
      makeBot({ id: "bot-1", name: "Inbox" }),
      makeBot({ id: "bot-remote", hostId: "another-host" }),
    ]);
    host.attach(
      fakePaseo({
        "bot-1": [
          {
            id: "chat-1",
            pendingPermissions: [{ id: "perm-1", kind: "tool", name: "Bash", title: "Run tests" }],
          },
          { id: "chat-empty", pendingPermissions: [] },
        ],
      }),
    );
    await writeInteraction(interactionCard("i-123456789012345678901234", "bot-1", "chat-card"));
    await writeInteraction(
      interactionCard("i-aaaaaaaaaaaaaaaaaaaaaaaa", "bot-1", "chat-card", "answered"),
    );
    await writeProposals([
      proposalRecord("p-aaaaaaaaaa", "bot-1"),
      proposalRecord("p-bbbbbbbbbb", "bot-1", "accepted"),
    ]);

    const result = await listPendingWork(host);
    expect(result.coverage).toEqual({
      permissions: true,
      proposals: true,
      interactions: true,
      tasks: true,
      gates: true,
    });
    expect(result.remoteSkipped).toBe(1);
    expect(result.items.map((item) => `${item.kind}:${item.requestId}`).sort()).toEqual([
      "interaction:i-123456789012345678901234",
      "permission:perm-1",
      "proposal:p-aaaaaaaaaa",
    ]);
    const permission = result.items.find((item) => item.kind === "permission")!;
    expect(permission).toMatchObject({
      botId: "bot-1",
      agentId: "chat-1",
      title: "Run tests",
      createdAt: null,
    });
  });

  it("marks only the unreadable source as missing and keeps the rest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const host = fakeHost([makeBot({ id: "bot-1" })]);
    host.attach(
      fakePaseo({
        "bot-1": [
          {
            id: "chat-1",
            pendingPermissions: [{ id: "perm-1", kind: "tool", name: "Bash", title: "Run tests" }],
          },
        ],
      }),
    );
    await writeInteraction(interactionCard("i-123456789012345678901234", "bot-1", "chat-card"));
    await mkdir(pluginDataPath(), { recursive: true });
    await writeFile(join(pluginDataPath(), "proposals.json"), "not json", "utf8");

    const result = await listPendingWork(host);
    expect(result.coverage).toEqual({
      permissions: true,
      proposals: false,
      interactions: true,
      tasks: true,
      gates: true,
    });
    expect(result.items.map((item) => item.kind).sort()).toEqual(["interaction", "permission"]);
  });

  it("leaves out proposals and cards of a bot that is no longer installed", async () => {
    const host = fakeHost([makeBot({ id: "bot-1" })]);
    host.attach(fakePaseo({ "bot-1": [] }));
    await writeProposals([
      proposalRecord("p-aaaaaaaaaa", "bot-1"),
      proposalRecord("p-cccccccccc", "bot-gone"),
    ]);
    await writeInteraction(interactionCard("i-123456789012345678901234", "bot-gone", "chat-card"));

    const result = await listPendingWork(host);
    expect(result.coverage).toEqual({
      permissions: true,
      proposals: true,
      interactions: true,
      tasks: true,
      gates: true,
    });
    expect(result.items.map((item) => `${item.botId}:${item.requestId}`)).toEqual([
      "bot-1:p-aaaaaaaaaa",
    ]);
  });

  it("filters by bot id without reading other bots' chats", async () => {
    const host = fakeHost([makeBot({ id: "bot-1" }), makeBot({ id: "bot-2" })]);
    const list = vi.fn(async (options: { filter: { labels: Record<string, string> } }) => ({
      entries: [
        {
          agent: {
            id: `chat-${options.filter.labels[BOT_LABEL]}`,
            labels: {},
            pendingPermissions: [{ id: "perm-1", kind: "tool", name: "Bash" }],
          },
        },
      ],
      pageInfo: { hasMore: false, nextCursor: null },
    }));
    host.attach({ agents: { list } } as never);
    await writeProposals([
      proposalRecord("p-aaaaaaaaaa", "bot-1"),
      proposalRecord("p-bbbbbbbbbb", "bot-2"),
    ]);

    const result = await listPendingWork(host, "bot-2");
    expect(list).toHaveBeenCalledTimes(1);
    expect(list.mock.calls[0]![0].filter.labels[BOT_LABEL]).toBe("bot-2");
    expect(result.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ botId: "bot-2", kind: "permission", agentId: "chat-bot-2" }),
        expect.objectContaining({ botId: "bot-2", kind: "proposal", requestId: "p-bbbbbbbbbb" }),
      ]),
    );
    expect(result.items.every((item) => item.botId === "bot-2")).toBe(true);
  });

  it("把策略审批门禁按请求方 Bot 归属，并提示到控制面审批", async () => {
    const host = fakeHost([makeBot({ id: "builder", fleetAdmin: true }), makeBot({ id: "ops" })]);
    host.attach(fakePaseo({ builder: [], ops: [] }));
    const store = new ControlPlaneStore(join(home, "policy-pending.sqlite"));
    try {
      const engine = new PolicyEngine(store);
      host.attachControlPlane({ policy: engine } as never);
      const gated = engine.checkAndGate({
        action: "project_manage",
        requester: { kind: "bot", botId: "builder", agentId: "chat-builder" },
        targetKind: "remote_agent",
        targetBotId: "ops",
        orderKind: "dispatch",
        serverId: "srv-prod",
        hostLabel: "prod-1",
        projectName: "shop",
        env: "prod",
        taskText: "Create workspace hotfix",
        chatId: "chat-builder-2",
      });
      if (gated.verdict !== "require_approval") throw new Error("expected require_approval");

      const all = await listPendingWork(host);
      const gates = all.items.filter((item) => item.kind === "gate");
      expect(gates).toHaveLength(1);
      // fleetAdmin 替 ops 操作时，聊天仍在请求方 builder 名下，不能挂到目标 Bot ops。
      expect(gates[0]).toMatchObject({
        botId: "builder",
        agentId: "chat-builder-2",
        requestId: gated.gate.gateId,
      });
      expect(gates[0]?.detail).toContain("Approve in Control Plane");
      expect(gates[0]?.action).toBe("control-plane");
      expect((await listPendingWork(host, "ops")).items).toHaveLength(0);
      expect((await listPendingWork(host, "builder")).items.map((item) => item.requestId)).toEqual([
        gated.gate.gateId,
      ]);
    } finally {
      store.close();
    }
  });

  it("策略审批门禁与普通待办按同一约定排序", async () => {
    const host = fakeHost([makeBot({ id: "builder", fleetAdmin: true }), makeBot({ id: "ops" })]);
    host.attach(fakePaseo({ builder: [], ops: [] }));
    const store = new ControlPlaneStore(join(home, "policy-sort.sqlite"));
    try {
      const engine = new PolicyEngine(store);
      host.attachControlPlane({ policy: engine } as never);
      await writeProposals([
        { ...proposalRecord("p-older00000", "builder"), createdAt: "2000-01-01T00:00:00.000Z" },
      ]);
      const gated = engine.checkAndGate({
        action: "project_manage",
        requester: { kind: "bot", botId: "builder", agentId: "chat-builder" },
        targetKind: "remote_agent",
        targetBotId: "ops",
        orderKind: "dispatch",
        serverId: "srv-prod",
        hostLabel: "prod-1",
        projectName: "shop",
        env: "prod",
        taskText: "Create workspace hotfix",
        chatId: "chat-builder-2",
      });
      if (gated.verdict !== "require_approval") throw new Error("expected require_approval");

      const result = await listPendingWork(host);
      // 门禁的时间比旧提案新，必须排到前面，而不是被直接追加到列表末尾。
      expect(result.items.map((item) => `${item.kind}:${item.requestId}`)).toEqual([
        `gate:${gated.gate.gateId}`,
        "proposal:p-older00000",
      ]);
    } finally {
      store.close();
    }
  });

  it("策略审批门禁与任务门禁按完整身份去重", async () => {
    process.env.PASEO_BOTS_TASKS = "1";
    const host = fakeHost([makeBot({ id: "builder", fleetAdmin: true }), makeBot({ id: "ops" })]);
    host.attach(fakePaseo({ builder: [], ops: [] }));
    const earlier = "2026-09-27T04:00:00.000Z";
    const approval = {
      gate: {
        gateId: "g-aaaaaaaaaaaa",
        kind: "policy_approval",
        question: "Duplicate from policy",
        status: "pending",
        chatId: "chat-gate",
        createdAt: earlier,
      },
      order: {
        requester: { kind: "bot", botId: "builder", agentId: "chat-builder" },
        targetBotId: "ops",
        objective: "Ship the release",
      },
    };
    const unique = {
      gate: {
        gateId: "pg_bbbbbbbbbbbb",
        kind: "policy_approval",
        question: "Policy gate only",
        status: "pending",
        chatId: "chat-builder-2",
        createdAt: earlier,
      },
      order: {
        requester: { kind: "bot", botId: "builder", agentId: "chat-builder" },
        targetBotId: "ops",
        objective: "Approve once",
      },
    };
    host.attachControlPlane({
      policy: { listPendingApprovals: () => [approval, approval, unique, unique] },
    } as never);
    const tasks = [
      TaskSchema.parse({
        taskId: "t-gate00000001",
        objective: "Task gate already in the list",
        targetBotId: "builder",
        requester: { kind: "user" },
        requestKey: null,
        result: null,
        status: "waiting-gate",
        activeDispatchId: null,
        gates: [
          {
            gateId: "g-aaaaaaaaaaaa",
            taskId: "t-gate00000001",
            question: "Ship the release?",
            status: "pending",
            interactionId: "i-1",
            chatId: "chat-gate",
            resolution: null,
            createdAt: earlier,
          },
        ],
        createdAt: earlier,
        updatedAt: earlier,
      }),
    ];
    await mkdir(pluginDataPath(), { recursive: true });
    await writeFile(join(pluginDataPath(), "tasks.json"), JSON.stringify(tasks), "utf8");

    const result = await listPendingWork(host);
    const gates = result.items.filter((item) => item.kind === "gate");
    expect(gates).toHaveLength(2);
    // 已存在的任务门禁优先保留，重复出现的策略门禁都按完整身份去重，不重复追加。
    const taskGate = gates.find((item) => item.requestId === "g-aaaaaaaaaaaa");
    expect(taskGate).toMatchObject({
      botId: "builder",
      agentId: "chat-gate",
      requestId: "g-aaaaaaaaaaaa",
      detail: "Task gate already in the list",
    });
    expect(taskGate?.action).toBeUndefined();
    expect(gates.find((item) => item.requestId === "pg_bbbbbbbbbbbb")).toMatchObject({
      botId: "builder",
      agentId: "chat-builder-2",
      action: "control-plane",
    });
  });

  it("aggregates attention tasks and pending gates, leaving out a deleted bot's rows", async () => {
    process.env.PASEO_BOTS_TASKS = "1";
    const host = fakeHost([makeBot({ id: "bot-1" })]);
    host.attach(fakePaseo({ "bot-1": [] }));
    const at = "2026-09-27T04:00:00.000Z";
    const tasks = [
      TaskSchema.parse({
        taskId: "t-failed000001",
        objective: "Fix the build",
        targetBotId: "bot-1",
        requester: { kind: "user" },
        requestKey: null,
        result: null,
        status: "failed",
        activeDispatchId: "d-aaaaaaaaaaaa",
        attempts: [
          {
            dispatchId: "d-aaaaaaaaaaaa",
            taskId: "t-failed000001",
            index: 1,
            agentId: "chat-worker",
            placement: { kind: "bot-home" },
            state: "failed",
            retryOf: null,
            startedAt: at,
            settledAt: at,
            heartbeatAt: null,
          },
        ],
        createdAt: at,
        updatedAt: at,
      }),
      TaskSchema.parse({
        taskId: "t-gone00000001",
        objective: "Deleted requester",
        targetBotId: "bot-gone",
        requester: { kind: "user" },
        requestKey: null,
        result: null,
        status: "failed",
        activeDispatchId: "d-bbbbbbbbbbbb",
        attempts: [
          {
            dispatchId: "d-bbbbbbbbbbbb",
            taskId: "t-gone00000001",
            index: 1,
            agentId: "chat-gone",
            placement: { kind: "bot-home" },
            state: "failed",
            retryOf: null,
            startedAt: at,
            settledAt: at,
            heartbeatAt: null,
          },
        ],
        createdAt: at,
        updatedAt: at,
      }),
      TaskSchema.parse({
        taskId: "t-gated0000001",
        objective: "Ask before shipping",
        targetBotId: "bot-1",
        requester: { kind: "user" },
        requestKey: null,
        result: null,
        status: "waiting-gate",
        activeDispatchId: null,
        gates: [
          {
            gateId: "g-aaaaaaaaaaaa",
            taskId: "t-gated0000001",
            question: "Ship the release?",
            status: "pending",
            interactionId: "i-1",
            chatId: "chat-gate",
            resolution: null,
            createdAt: at,
          },
        ],
        createdAt: at,
        updatedAt: at,
      }),
    ];
    await mkdir(pluginDataPath(), { recursive: true });
    await writeFile(join(pluginDataPath(), "tasks.json"), JSON.stringify(tasks), "utf8");

    const result = await listPendingWork(host);
    expect(result.coverage).toEqual({
      permissions: true,
      proposals: true,
      interactions: true,
      tasks: true,
      gates: true,
    });
    expect(result.items.map((item) => `${item.kind}:${item.requestId}`)).toEqual([
      "task:t-failed000001",
      "gate:g-aaaaaaaaaaaa",
    ]);
    expect(result.items.find((item) => item.kind === "gate")).toMatchObject({
      botId: "bot-1",
      agentId: "chat-gate",
      detail: "Ask before shipping",
    });
    expect(result.items.some((item) => item.requestId === "t-gone00000001")).toBe(false);
  });
});
