import { describe, expect, it, vi } from "vitest";
import {
  listAllBotChats,
  listBotChats,
  mergeStoredChats,
  unarchiveBotChat,
} from "../../client/bots/chat-directory";
import type { StoredBotChatMeta } from "../../shared/bots/chat-records";
vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

const agent = (id: string, updatedAt: string, archivedAt: string | null = null) => ({
  agent: { id, updatedAt, archivedAt },
});
describe("bot chat directory", () => {
  it("loads all pages, deduplicates live updates and excludes archived chats", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({
        entries: [agent("first", "2026-11-16"), agent("archived", "2026-11-15", "2026-11-16")],
        pageInfo: { hasMore: true, nextCursor: "next" },
      })
      .mockResolvedValueOnce({
        entries: [agent("first", "2026-11-17"), agent("old", "2026-01-01")],
        pageInfo: { hasMore: false, nextCursor: null },
      });
    const abort = new AbortController();
    const result = await listBotChats({ agents: { list } } as never, "bot-x", abort.signal);
    expect(result.map((item) => item.id)).toEqual(["first", "old"]);
    expect(result[0]?.updatedAt).toBe("2026-11-17");
    expect(list.mock.calls[1]?.[0]).toMatchObject({
      page: { cursor: "next" },
      filter: { labels: { "paseo-bots.bot": "bot-x" }, includeBackground: true },
      signal: abort.signal,
    });
  });
  it("does not silently truncate on a broken pagination response", async () => {
    const list = vi
      .fn()
      .mockResolvedValue({ entries: [], pageInfo: { hasMore: true, nextCursor: "same" } });
    await expect(listBotChats({ agents: { list } } as never, "bot-x")).rejects.toThrow("next page");
    expect(list).toHaveBeenCalledTimes(2);
  });
  it("keeps the newest duplicate and honors an archive observed on a later page", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({
        entries: [agent("live", "2026-11-16"), agent("removed", "2026-11-15")],
        pageInfo: { hasMore: true, nextCursor: "next" },
      })
      .mockResolvedValueOnce({
        entries: [agent("live", "2026-11-01"), agent("removed", "2026-11-17", "2026-11-17")],
        pageInfo: { hasMore: false },
      });
    const result = await listBotChats({ agents: { list } } as never, "bot-x");
    expect(result.map((item) => item.id)).toEqual(["live"]);
    expect(result[0]?.updatedAt).toBe("2026-11-16");
  });
  it("stops before requesting more pages after cancellation", async () => {
    const abort = new AbortController();
    const list = vi.fn().mockImplementation(async () => {
      abort.abort();
      return { entries: [], pageInfo: { hasMore: true, nextCursor: "next" } };
    });
    await expect(
      listBotChats({ agents: { list } } as never, "bot-x", abort.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(list).toHaveBeenCalledTimes(1);
  });
  it("lists live and archived chats, newest user message first", async () => {
    const entry = (
      id: string,
      archivedAt: string | null,
      createdAt: string,
      lastUserMessageAt: string | null = null,
    ) => ({ agent: { id, updatedAt: createdAt, archivedAt, createdAt, lastUserMessageAt } });
    const list = vi.fn().mockResolvedValueOnce({
      entries: [
        entry("live", null, "2026-11-20"),
        entry("older", "2026-11-18", "2026-11-01", "2026-11-10"),
        entry("newer", "2026-11-17", "2026-11-02", "2026-11-15"),
        entry("fresh", "2026-11-19", "2026-11-12"),
      ],
      pageInfo: { hasMore: false },
    });
    const result = await listAllBotChats({ agents: { list } } as never, "bot-x");
    expect(result.map((item) => item.id)).toEqual(["live", "newer", "fresh", "older"]);
    expect(list.mock.calls[0]?.[0]).toMatchObject({
      filter: { labels: { "paseo-bots.bot": "bot-x" }, includeArchived: true },
    });
  });
  it("unarchives through the handle when Paseo offers it, else through reload", async () => {
    const refresh = vi.fn(async () => ({ agent: { archivedAt: null } }));
    const unarchive = vi.fn(async () => undefined);
    const reload = vi.fn(async () => null);
    await unarchiveBotChat(
      { agents: { ref: () => ({ unarchive, reload, refresh }) } } as never,
      "chat-1",
    );
    expect(unarchive).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();

    await unarchiveBotChat({ agents: { ref: () => ({ reload, refresh }) } } as never, "chat-1");
    expect(reload).toHaveBeenCalledOnce();

    const stillArchived = vi.fn(async () => ({ agent: { archivedAt: "2026-11-20" } }));
    await expect(
      unarchiveBotChat(
        { agents: { ref: () => ({ reload, refresh: stillArchived }) } } as never,
        "c",
      ),
    ).rejects.toThrow("could not unarchive");
  });
  it("does not request archived chats for the live directory", async () => {
    const list = vi.fn().mockResolvedValue({ entries: [], pageInfo: { hasMore: false } });
    await listBotChats({ agents: { list } } as never, "bot-x");
    expect(list.mock.calls[0]?.[0].filter).not.toHaveProperty("includeArchived");
  });
});

describe("saved chat ledger in the directory", () => {
  const meta = (id: string, patch: Partial<StoredBotChatMeta> = {}): StoredBotChatMeta => ({
    id,
    botId: "bot-x",
    title: `存档 ${id}`,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    archivedAt: null,
    provider: "dsh-pi",
    presence: "detached",
    lastSeenAt: null,
    lastProbedAt: null,
    probeStreak: 0,
    messageCount: 0,
    transcript: { state: "none", capturedAt: null, activityAt: null, truncated: false },
    ...patch,
  });

  it("左侧机器人会话目录只显示 Paseo 当前列出的会话", async () => {
    const list = vi.fn().mockResolvedValue({
      entries: [
        {
          agent: {
            id: "live",
            updatedAt: "2026-12-22T00:00:00.000Z",
            createdAt: "2026-12-20T00:00:00.000Z",
            archivedAt: null,
          },
        },
      ],
      pageInfo: { hasMore: false },
    });
    const result = await listBotChats({ agents: { list } } as never, "bot-x", undefined, "local");
    expect(result.map((chat) => chat.id)).toEqual(["live"]);
  });

  it("会话列表补入账本里已脱离或仅本地保存的会话，同 id 以 Paseo 为准，并一并排序", async () => {
    const list = vi.fn().mockResolvedValue({
      entries: [
        {
          agent: {
            id: "live",
            title: "Paseo 最新标题",
            updatedAt: "2026-12-22T00:00:00.000Z",
            createdAt: "2026-12-22T00:00:00.000Z",
            lastUserMessageAt: "2026-12-22T00:00:00.000Z",
            archivedAt: null,
          },
        },
      ],
      pageInfo: { hasMore: false },
    });
    const result = await listAllBotChats({ agents: { list } } as never, "bot-x", undefined, [
      meta("live", { title: "旧的账本标题", presence: "listed" }),
      meta("detached-old", {
        archivedAt: "2026-12-21T00:00:00.000Z",
        lastUserMessageAt: "2026-12-19T00:00:00.000Z",
      }),
      meta("gone-newer", {
        presence: "gone",
        archivedAt: "2026-12-22T00:00:00.000Z",
        lastUserMessageAt: "2026-12-21T00:00:00.000Z",
      }),
    ]);
    expect(result.map((chat) => chat.id)).toEqual(["live", "gone-newer", "detached-old"]);
    expect(result[0]?.title).toBe("Paseo 最新标题");
    expect(result[0]?.archivePresence).toBeUndefined();
    expect(result[1]?.archivePresence).toBe("gone");
    expect(result[2]).toMatchObject({
      archivePresence: "detached",
      archivedAt: "2026-12-21T00:00:00.000Z",
      labels: { "paseo-bots.bot": "bot-x" },
    });
  });

  it("账本仍标为 listed 但 Paseo 本次没返回的会话按已脱离展示", () => {
    const merged = mergeStoredChats([], [meta("stale", { presence: "listed" })], "bot-x");
    expect(merged[0]?.archivePresence).toBe("detached");
  });
});
