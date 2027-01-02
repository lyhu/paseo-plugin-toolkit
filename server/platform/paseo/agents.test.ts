import { describe, expect, it, vi } from "vitest";
import { listMatchingAgents, type AgentListOptions, type ListedAgent } from "./agents";
import type { PaseoApi } from "./types";

function makeAgent(overrides: Partial<ListedAgent> & { id: string }): ListedAgent {
  return {
    workspaceId: null,
    parentAgentId: null,
    provider: "claude",
    status: "idle",
    cwd: "/tmp/repo",
    title: null,
    updatedAt: "2026-09-27T00:00:00.000Z",
    createdAt: "2026-09-27T00:00:00.000Z",
    lastActivityAt: "2026-09-27T00:00:00.000Z",
    archivedAt: null,
    labels: {},
    pendingPermissions: [],
    ...overrides,
  } as unknown as ListedAgent;
}

describe("server/platform/paseo/agents listMatchingAgents", () => {
  it("支持多页游标翻页并透传分页、可见性与排序参数", async () => {
    const calls: AgentListOptions[] = [];
    const pages = new Map<
      string | undefined,
      { agents: ListedAgent[]; hasMore: boolean; nextCursor: string | null }
    >([
      [
        undefined,
        {
          agents: [makeAgent({ id: "a1" }), makeAgent({ id: "a2" })],
          hasMore: true,
          nextCursor: "c1",
        },
      ],
      [
        "c1",
        {
          agents: [makeAgent({ id: "a3" })],
          hasMore: false,
          nextCursor: null,
        },
      ],
    ]);

    const paseo = {
      agents: {
        list: async (options: AgentListOptions = {}) => {
          calls.push(options);
          const page = pages.get(options.page?.cursor)!;
          return {
            requestId: "req",
            entries: page.agents.map((agent) => ({ agent })),
            pageInfo: { hasMore: page.hasMore, nextCursor: page.nextCursor },
          };
        },
      },
    } as unknown as PaseoApi;

    const result = await listMatchingAgents(paseo, {
      filter: { statuses: ["running", "initializing"] },
      requiredLabels: { "paseo-bots.bot": "bot-1" },
      includeArchived: true,
      includeInternal: true,
      includeBackground: true,
      sort: [{ key: "updated_at", direction: "desc" }],
      pageLimit: 50,
    });

    // a1/a2/a3 未带 requiredLabels，验证传参时先不设 labels（下面专门测 labels 过滤）
    expect(result).toEqual([]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      filter: {
        statuses: ["running", "initializing"],
        labels: { "paseo-bots.bot": "bot-1" },
        includeArchived: true,
        includeInternal: true,
        includeBackground: true,
      },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: 50 },
    });
    expect(calls[1]?.page).toEqual({ limit: 50, cursor: "c1" });
  });

  it("在多页翻页时合并所有页面并通过 requiredLabels 对旧宿主漏过滤做本地兜底", async () => {
    const a1 = makeAgent({ id: "a1", labels: { bot: "bot-1", notify: "true" } });
    const leakedWrongLabel = makeAgent({ id: "a2", labels: { bot: "bot-2", notify: "true" } });
    const leakedMissingLabel = makeAgent({ id: "a3", labels: { bot: "bot-1" } });
    const a4 = makeAgent({ id: "a4", labels: { bot: "bot-1", notify: "true", extra: "1" } });

    const paseo = {
      agents: {
        list: async (options: AgentListOptions = {}) => {
          const cursor = options.page?.cursor;
          if (!cursor) {
            return {
              requestId: "req",
              entries: [{ agent: a1 }, { agent: leakedWrongLabel }],
              pageInfo: { hasMore: true, nextCursor: "page-2" },
            };
          }
          return {
            requestId: "req",
            entries: [{ agent: leakedMissingLabel }, { agent: a4 }],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
    } as unknown as PaseoApi;

    const result = await listMatchingAgents(paseo, {
      requiredLabels: { bot: "bot-1", notify: "true" },
    });

    expect(result.map((agent) => agent.id)).toEqual(["a1", "a4"]);
  });

  it("检测到重复游标或缺失游标时抛出异常防止死循环", async () => {
    const repeatingPaseo = {
      agents: {
        list: async () => ({
          requestId: "req",
          entries: [{ agent: makeAgent({ id: "a1" }) }],
          pageInfo: { hasMore: true, nextCursor: "same-cursor" },
        }),
      },
    } as unknown as PaseoApi;

    await expect(listMatchingAgents(repeatingPaseo)).rejects.toThrow("cursor did not advance");

    const nullCursorPaseo = {
      agents: {
        list: async () => ({
          requestId: "req",
          entries: [{ agent: makeAgent({ id: "a1" }) }],
          pageInfo: { hasMore: true, nextCursor: null },
        }),
      },
    } as unknown as PaseoApi;

    await expect(listMatchingAgents(nullCursorPaseo)).rejects.toThrow("cursor did not advance");
  });

  it("支持 timeoutMs 超时中止与外部 AbortSignal 组合中止", async () => {
    const neverEndingPaseo = {
      agents: {
        list: vi.fn(
          () =>
            new Promise(() => {
              // 故意永不 resolve，验证超时兜底能主动中止
            }),
        ),
      },
    } as unknown as PaseoApi;

    await expect(listMatchingAgents(neverEndingPaseo, { timeoutMs: 25 })).rejects.toThrow(
      "timed out",
    );

    const outer = new AbortController();
    const slowPaseo = {
      agents: {
        list: vi.fn(
          (options: AgentListOptions = {}) =>
            new Promise((_resolve, reject) => {
              options.signal?.addEventListener(
                "abort",
                () => reject(options.signal?.reason ?? new Error("aborted")),
                { once: true },
              );
            }),
        ),
      },
    } as unknown as PaseoApi;

    const promise = listMatchingAgents(slowPaseo, {
      timeoutMs: 5_000,
      signal: outer.signal,
    });
    outer.abort(new Error("user cancelled"));
    await expect(promise).rejects.toThrow("user cancelled");
  });

  it("按 agent.id 去重并保留 updatedAt 较新的记录", async () => {
    const oldFirst = makeAgent({
      id: "shared-1",
      title: "stale",
      updatedAt: "2026-09-27T01:00:00.000Z",
    });
    const newSecond = makeAgent({
      id: "shared-1",
      title: "fresh",
      updatedAt: "2026-09-27T02:00:00.000Z",
    });
    const newFirst = makeAgent({
      id: "shared-2",
      title: "newest",
      updatedAt: "2026-09-27T03:00:00.000Z",
    });
    const oldSecond = makeAgent({
      id: "shared-2",
      title: "older",
      updatedAt: "2026-09-27T00:30:00.000Z",
    });

    const paseo = {
      agents: {
        list: async (options: AgentListOptions = {}) => {
          if (!options.page?.cursor) {
            return {
              requestId: "req",
              entries: [{ agent: oldFirst }, { agent: newFirst }],
              pageInfo: { hasMore: true, nextCursor: "p2" },
            };
          }
          return {
            requestId: "req",
            entries: [{ agent: newSecond }, { agent: oldSecond }],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        },
      },
    } as unknown as PaseoApi;

    const result = await listMatchingAgents(paseo);
    expect(result).toHaveLength(2);
    expect(result.find((a) => a.id === "shared-1")?.title).toBe("fresh");
    expect(result.find((a) => a.id === "shared-2")?.title).toBe("newest");
  });

  it("支持 stopWhen、onPage 与 maxPages 提前终止翻页", async () => {
    const listMock = vi.fn(async (options: AgentListOptions = {}) => {
      if (!options.page?.cursor) {
        return {
          requestId: "req",
          entries: [
            { agent: makeAgent({ id: "a1", status: "idle" }) },
            { agent: makeAgent({ id: "a2", status: "running" }) },
          ],
          pageInfo: { hasMore: true, nextCursor: "p2" },
        };
      }
      return {
        requestId: "req",
        entries: [{ agent: makeAgent({ id: "a3", status: "idle" }) }],
        pageInfo: { hasMore: true, nextCursor: "p3" },
      };
    });
    const paseo = { agents: { list: listMock } } as unknown as PaseoApi;

    // 1. stopWhen 命中第一页即停止翻下一页
    const stopped = await listMatchingAgents(paseo, {
      stopWhen: (agent) => agent.status === "running",
    });
    expect(listMock).toHaveBeenCalledTimes(1);
    expect(stopped.map((a) => a.id)).toEqual(["a1", "a2"]);

    // 2. maxPages 限制翻页数
    listMock.mockClear();
    const capped = await listMatchingAgents(paseo, { maxPages: 2 });
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(capped.map((a) => a.id)).toEqual(["a1", "a2", "a3"]);

    // 3. onPage 返回 true 停止翻页
    listMock.mockClear();
    const seenPages: number[] = [];
    await listMatchingAgents(paseo, {
      onPage: (_agents, pageIndex) => {
        seenPages.push(pageIndex);
        return true;
      },
    });
    expect(seenPages).toEqual([0]);
    expect(listMock).toHaveBeenCalledTimes(1);
  });
});
