import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BotChatArchive,
  appendMessages,
  mergeCapture,
} from "../../server/bots/chat-archive/service";
import { ChatArchiveStore, chatArchiveRoot } from "../../server/bots/chat-archive/store";

const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "toolkit-chat-archive-"));
  roots.push(root);
  return root;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

type Agent = {
  id: string;
  provider?: string;
  title?: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
  workspaceId?: string | null;
  lastActivityAt?: string | null;
  lastUserMessageAt?: string | null;
  status?: string;
};

type Entry = {
  item: Record<string, unknown>;
  timestamp?: string;
  seqStart: number;
  turnId?: string;
};

function agent(id: string, patch: Partial<Agent> = {}): Agent {
  return {
    id,
    provider: "dsh-pi",
    title: `会话 ${id}`,
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T01:00:00.000Z",
    archivedAt: null,
    workspaceId: "wks_bots",
    lastActivityAt: "2026-12-28T01:00:00.000Z",
    status: "idle",
    ...patch,
  };
}

/** 一个回合：用户消息、推理、工具调用与助手回复。 */
function turn(seq: number, turnId: string, user: string, reply: string): Entry[] {
  return [
    { item: { type: "user_message", text: user, messageId: `u-${turnId}` }, seqStart: seq, turnId },
    { item: { type: "reasoning", text: "内部推理不保存" }, seqStart: seq + 1, turnId },
    { item: { type: "tool_call", name: "bash" }, seqStart: seq + 2, turnId },
    {
      item: { type: "assistant_message", text: reply },
      timestamp: "2026-12-28T00:31:00.000Z",
      seqStart: seq + 3,
      turnId,
    },
  ];
}

interface FakeOptions {
  listed?: Agent[];
  /** 只能按 id 读取、列表里没有的会话（项目被移除）。 */
  detached?: Agent[];
  timelines?: Record<string, Entry[]>;
  listError?: boolean;
  probeError?: Set<string>;
}

function fakePaseo(options: FakeOptions) {
  const calls = { refresh: [] as string[], refetch: [] as { id: string; options: unknown }[] };
  const all = () => [...(options.listed ?? []), ...(options.detached ?? [])];
  const paseo = {
    agents: {
      list: async () => {
        if (options.listError) throw new Error("Paseo is offline");
        return {
          entries: (options.listed ?? []).map((item) => ({ agent: item })),
          pageInfo: { hasMore: false, nextCursor: null },
        };
      },
      ref: (id: string) => ({
        refresh: async () => {
          calls.refresh.push(id);
          if (options.probeError?.has(id)) throw new Error("socket closed");
          const found = all().find((item) => item.id === id);
          return found ? { agent: found } : null;
        },
        timeline: {
          refetch: async (request: {
            direction: "tail" | "before";
            limit: number;
            cursor?: { seq: number };
            wholeTurns?: boolean;
          }) => {
            calls.refetch.push({ id, options: request });
            const entries = options.timelines?.[id] ?? [];
            const snapshot = all().find((item) => item.id === id) ?? null;
            if (request.limit === 1 && request.wholeTurns) {
              const last = entries.at(-1);
              return {
                entries: last ? entries.filter((entry) => entry.turnId === last.turnId) : [],
                agent: snapshot,
                hasOlder: false,
                startCursor: null,
              };
            }
            const window =
              request.direction === "before"
                ? entries.filter((entry) => entry.seqStart < (request.cursor?.seq ?? 0))
                : entries;
            const page = window.slice(-request.limit);
            const first = page[0];
            return {
              entries: page,
              agent: snapshot,
              hasOlder: window.length > page.length,
              startCursor: first ? { epoch: "e1", seq: first.seqStart } : null,
            };
          },
        },
      }),
    },
  };
  return { paseo: paseo as never, calls };
}

async function archiveAt(
  root: string,
  options: Partial<ConstructorParameters<typeof BotChatArchive>[0]> = {},
) {
  return new BotChatArchive({ store: new ChatArchiveStore(root), ...options });
}

describe("会话存档：登记与逐轮追加", () => {
  it("新会话登记后逐轮只读取该回合，正文完整且只含用户与助手消息", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root);
    const timelines: Record<string, Entry[]> = {
      "chat-1": turn(1, "t1", "你好", "你好，我是助手"),
    };
    const { paseo, calls } = fakePaseo({ listed: [agent("chat-1")], timelines });

    await archive.register("bot-a", {
      agentId: "chat-1",
      title: "新会话",
      provider: "dsh-pi",
      cwd: "/tmp/Bots",
      workspaceId: "wks_bots",
      fresh: true,
    });
    // 登记不访问 Paseo。
    expect(calls.refresh).toHaveLength(0);
    expect(calls.refetch).toHaveLength(0);

    const hookAgent = {
      id: "chat-1",
      title: "新会话",
      provider: "dsh-pi",
      cwd: "/tmp/Bots",
      workspaceId: "wks_bots",
    };
    await archive.captureTurn(paseo, "bot-a", hookAgent, "t1");
    timelines["chat-1"] = [...timelines["chat-1"]!, ...turn(5, "t2", "查一下磁盘", "磁盘已满")];
    await archive.captureTurn(paseo, "bot-a", hookAgent, "t2");

    expect(calls.refetch.every((call) => (call.options as { limit: number }).limit === 1)).toBe(
      true,
    );
    const { chat, messages } = await archive.get("bot-a", "chat-1", true);
    expect(messages?.map((message) => [message.role, message.text, message.seq])).toEqual([
      ["user", "你好", 1],
      ["assistant", "你好，我是助手", 4],
      ["user", "查一下磁盘", 5],
      ["assistant", "磁盘已满", 8],
    ]);
    expect(chat).toMatchObject({
      presence: "listed",
      messageCount: 4,
      preview: "磁盘已满",
      transcript: { state: "complete", truncated: false },
    });
    const file = join(root, "bot-a", "transcripts", "chat-1.json");
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(join(root, "bot-a", "index.json"))).mode & 0o777).toBe(0o600);
  });

  it("老会话第一次回合结束时按页完整抓取，之后再逐轮追加", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root);
    const entries: Entry[] = [];
    for (let index = 0; index < 120; index++)
      entries.push(...turn(index * 4, `t${index}`, `问题 ${index}`, `回答 ${index}`));
    const { paseo, calls } = fakePaseo({ listed: [agent("old")], timelines: { old: entries } });

    await archive.register("bot-a", { agentId: "old", fresh: false });
    await archive.captureTurn(
      paseo,
      "bot-a",
      { id: "old", title: null, provider: "dsh-pi", cwd: "/tmp", workspaceId: "wks_bots" },
      "t119",
    );

    // 480 个条目，每页 200：tail + 2 次 before。
    expect(calls.refetch.map((call) => (call.options as { direction: string }).direction)).toEqual([
      "tail",
      "before",
      "before",
    ]);
    const { chat, messages } = await archive.get("bot-a", "old", true);
    expect(messages).toHaveLength(240);
    expect(messages?.[0]?.text).toBe("问题 0");
    expect(chat?.transcript.state).toBe("complete");
  });

  it("读不到该回合时标记为待对账，下次对账完整补齐", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root);
    const timelines = { "chat-1": turn(1, "t1", "你好", "在的") };
    const { paseo } = fakePaseo({ listed: [agent("chat-1")], timelines });
    await archive.register("bot-a", { agentId: "chat-1", fresh: true });
    await archive.captureTurn(
      paseo,
      "bot-a",
      { id: "chat-1", title: null, provider: "dsh-pi", cwd: "/tmp", workspaceId: null },
      null,
    );
    expect((await archive.get("bot-a", "chat-1", false)).chat?.transcript.state).toBe("partial");

    await archive.reconcile(paseo, "bot-a");
    const { chat, messages } = await archive.get("bot-a", "chat-1", true);
    expect(chat?.transcript.state).toBe("complete");
    expect(messages?.map((message) => message.text)).toEqual(["你好", "在的"]);
  });

  it("关闭正文副本时只保存账本，不写正文文件", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root, { transcriptsEnabled: async () => false });
    const { paseo, calls } = fakePaseo({
      listed: [agent("chat-1")],
      timelines: { "chat-1": turn(1, "t1", "你好", "在的") },
    });
    await archive.register("bot-a", { agentId: "chat-1", fresh: true });
    await archive.captureTurn(
      paseo,
      "bot-a",
      { id: "chat-1", title: "标题", provider: "dsh-pi", cwd: "/tmp", workspaceId: null },
      "t1",
    );
    await archive.reconcile(paseo, "bot-a");
    expect(calls.refetch).toHaveLength(0);
    expect((await archive.list("bot-a")).map((chat) => chat.id)).toEqual(["chat-1"]);
    await expect(readdir(join(root, "bot-a", "transcripts"))).rejects.toThrow();
  });
});

describe("会话存档：与 Paseo 对账", () => {
  it("列表不再返回的会话按 id 探测：能读到为 detached，读不到为 gone，网络错误保持原状", async () => {
    const root = await tempRoot();
    let now = Date.parse("2026-12-29T07:00:00.000Z");
    const archive = await archiveAt(root, { now: () => now });
    for (const id of ["live", "moved", "deleted", "flaky"])
      await archive.register("bot-a", { agentId: id, fresh: false });

    const { paseo, calls } = fakePaseo({
      listed: [agent("live")],
      detached: [agent("moved", { archivedAt: "2026-12-29T06:26:46.995Z" })],
      timelines: { live: turn(1, "t1", "在线", "好"), moved: turn(1, "t1", "旧问题", "旧回答") },
      probeError: new Set(["flaky"]),
    });
    await archive.reconcile(paseo, "bot-a");

    const byId = new Map((await archive.list("bot-a")).map((chat) => [chat.id, chat]));
    expect(byId.get("live")?.presence).toBe("listed");
    expect(byId.get("moved")).toMatchObject({
      presence: "detached",
      archivedAt: "2026-12-29T06:26:46.995Z",
      transcript: { state: "complete" },
    });
    expect(byId.get("deleted")?.presence).toBe("gone");
    expect(byId.get("flaky")?.presence).toBe("listed");
    // 已脱离的会话正文也按 id 从 Paseo 补齐。
    expect((await archive.get("bot-a", "moved", true)).messages?.map((m) => m.text)).toEqual([
      "旧问题",
      "旧回答",
    ]);

    // 退避：马上再次对账不会重复探测。
    const probes = calls.refresh.length;
    now += 60_000;
    await archive.reconcile(paseo, "bot-a");
    expect(calls.refresh.length).toBe(probes);
    // 首次探测后 probeStreak=1，退避为 10 分钟 × 2 = 20 分钟。
    now += 20 * 60_000;
    await archive.reconcile(paseo, "bot-a");
    expect(calls.refresh.length).toBeGreaterThan(probes);
  });

  it("Paseo 离线时不改动账本，列表仍返回已保存的会话", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root);
    await archive.register("bot-a", { agentId: "chat-1", title: "保留", fresh: false });
    const { paseo } = fakePaseo({ listError: true });
    const result = await archive.records(paseo, "bot-a");
    expect(result.reconciling).toBe(false);
    expect(result.chats).toMatchObject([{ id: "chat-1", title: "保留", presence: "listed" }]);
  });

  it("对账超出等待时间时先返回账本，并告知仍在对账", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root, { reconcileBudgetMs: 10 });
    await archive.register("bot-a", { agentId: "chat-1", fresh: false });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const paseo = {
      agents: {
        list: async () => {
          await gate;
          return { entries: [], pageInfo: { hasMore: false } };
        },
      },
    } as never;
    const result = await archive.records(paseo, "bot-a");
    expect(result.reconciling).toBe(true);
    expect(result.chats.map((chat) => chat.id)).toEqual(["chat-1"]);
    release();
    // 等后台对账写完，避免临时目录删除后仍有写入。
    await archive.reconcile(paseo, "bot-a");
  });

  it("合并导入脚本留下的待导入会话，并在合并后删除待导入文件", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root);
    await mkdir(join(root, "bot-a"), { recursive: true });
    await writeFile(
      join(root, "bot-a", "pending-import.json"),
      JSON.stringify({
        version: 1,
        chats: [
          {
            id: "old-1",
            title: "历史会话",
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-02T00:00:00.000Z",
            archivedAt: "2026-12-29T06:26:46.995Z",
          },
        ],
      }),
    );
    const { paseo } = fakePaseo({
      detached: [agent("old-1", { archivedAt: "2026-12-29T06:26:46.995Z" })],
      timelines: { "old-1": turn(1, "t1", "旧问题", "旧回答") },
    });
    await archive.reconcile(paseo, "bot-a");
    const [chat] = await archive.list("bot-a");
    expect(chat).toMatchObject({ id: "old-1", title: "会话 old-1", presence: "detached" });
    expect(chat?.messageCount).toBe(2);
    await expect(stat(join(root, "bot-a", "pending-import.json"))).rejects.toThrow();
  });
});

describe("会话存档：归档、损坏与迁移", () => {
  it("会话归档时记录归档时间并完整抓取", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root);
    const { paseo } = fakePaseo({
      listed: [agent("chat-1")],
      timelines: { "chat-1": turn(1, "t1", "最后一个问题", "最后的回答") },
    });
    await archive.captureArchived(
      paseo,
      "bot-a",
      { id: "chat-1", title: "要归档的", provider: "dsh-pi", cwd: "/tmp", workspaceId: "wks" },
      "2026-12-29T06:26:46.995Z",
    );
    const { chat, messages } = await archive.get("bot-a", "chat-1", true);
    expect(chat?.archivedAt).toBe("2026-12-29T06:26:46.995Z");
    expect(messages?.map((message) => message.text)).toEqual(["最后一个问题", "最后的回答"]);
  });

  it("账本损坏时改名保留，并从正文文件自带的元数据重建", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root);
    const { paseo } = fakePaseo({
      listed: [agent("chat-1")],
      timelines: { "chat-1": turn(1, "t1", "你好", "在的") },
    });
    await archive.captureArchived(
      paseo,
      "bot-a",
      { id: "chat-1", title: null, provider: "dsh-pi", cwd: "/tmp", workspaceId: null },
      "2026-12-29T00:00:00.000Z",
    );
    await writeFile(join(root, "bot-a", "index.json"), "{ not json");

    const chats = await archive.list("bot-a");
    expect(chats.map((chat) => chat.id)).toEqual(["chat-1"]);
    const names = await readdir(join(root, "bot-a"));
    expect(names.some((name) => name.startsWith("index.json.corrupt-"))).toBe(true);
    expect((await archive.stats()).corrupt).toBe(1);
  });

  it("把 v1 存档迁移为账本与正文，原文件改名保留", async () => {
    const root = await tempRoot();
    const legacy = await tempRoot();
    const archive = await archiveAt(root);
    await writeFile(
      join(legacy, "bot-a.json"),
      JSON.stringify({
        version: 1,
        chats: [
          {
            id: "chat-1",
            botId: "bot-a",
            title: "v1 会话",
            createdAt: "2026-12-28T00:00:00.000Z",
            updatedAt: "2026-12-28T01:00:00.000Z",
            archivedAt: null,
            messages: [{ id: "m1", role: "user", text: "旧消息" }],
          },
        ],
      }),
    );
    expect(await archive.migrateLegacy(legacy)).toBe(1);
    const { chat, messages } = await archive.get("bot-a", "chat-1", true);
    expect(chat).toMatchObject({ title: "v1 会话", transcript: { state: "partial" } });
    expect(messages?.map((message) => message.text)).toEqual(["旧消息"]);
    expect(await readdir(legacy)).toEqual(["bot-a.json.migrated-v1"]);
  });

  it("统计活跃会话数、占用空间，清除正文后账本保留", async () => {
    const root = await tempRoot();
    const archive = await archiveAt(root);
    const { paseo } = fakePaseo({
      listed: [agent("a"), agent("b", { archivedAt: "2026-12-29T00:00:00.000Z" })],
      timelines: { a: turn(1, "t1", "问", "答"), b: turn(1, "t1", "问", "答") },
    });
    await archive.reconcile(paseo, "bot-a");
    expect(await archive.activeChatsIn("wks_bots")).toBe(1);
    const stats = await archive.stats();
    expect(stats).toMatchObject({ bots: 1, chats: 2, transcripts: 2, enabled: true });
    expect(stats.bytes).toBeGreaterThan(0);

    expect(await archive.purgeTranscripts()).toBe(2);
    const chats = await archive.list("bot-a");
    expect(chats).toHaveLength(2);
    expect(chats.every((chat) => chat.transcript.state === "none")).toBe(true);
    const index = JSON.parse(await readFile(join(root, "bot-a", "index.json"), "utf8"));
    expect(index.version).toBe(2);
  });

  it("存档目录位于 $PASEO_HOME/plugin-data/toolkit-bots/chats", async () => {
    const home = await tempRoot();
    vi.stubEnv("PASEO_HOME", home);
    expect(chatArchiveRoot()).toBe(join(home, "plugin-data", "toolkit-bots", "chats"));
  });
});

describe("正文合并规则", () => {
  it("同 id 覆盖并按序号排序", () => {
    expect(
      appendMessages(
        [
          { id: "a", role: "user", text: "1", seq: 1 },
          { id: "b", role: "assistant", text: "旧", seq: 3 },
        ],
        [
          { id: "b", role: "assistant", text: "新", seq: 3 },
          { id: "c", role: "user", text: "2", seq: 2 },
        ],
      ).map((message) => message.text),
    ).toEqual(["1", "2", "新"]);
  });

  it("只抓到最近一段时保留更早的已存消息", () => {
    expect(
      mergeCapture(
        [
          { id: "old", role: "user", text: "很早", seq: 1 },
          { id: "mid", role: "assistant", text: "旧版", seq: 5 },
        ],
        {
          complete: false,
          messages: [
            { id: "mid", role: "assistant", text: "新版", seq: 5 },
            { id: "new", role: "user", text: "最近", seq: 9 },
          ],
        },
      ).map((message) => message.text),
    ).toEqual(["很早", "新版", "最近"]);
  });
});
