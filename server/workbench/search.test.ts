import { mkdtempSync, readdirSync, rmSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  registerWorkbenchSearch,
  collectSessionHistory,
  createHistoryIndex,
  createIndexJobs,
} from "./search";
import {
  indexWorkbenchSession,
  type SearchHit,
  type SearchSession,
} from "../../shared/workbench/search";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function home() {
  const root = mkdtempSync(join(tmpdir(), "workbench-index-"));
  roots.push(root);
  return root;
}
const session: SearchSession = {
  serverId: "host",
  workspaceId: "workspace",
  agentId: "agent",
  title: "Conversation",
};
const hit = (seq: number, text: string, s = session): SearchHit => ({
  ...s,
  seq,
  text,
  epoch: "epoch",
  indexedAt: "2026-10-24T00:00:00Z",
});
const entry = (seq: number, text: string, type = "user_message") => ({
  seqStart: seq,
  item: { type, text },
});
function page(entries: ReturnType<typeof entry>[], next?: number, epoch = "epoch") {
  return {
    entries,
    epoch,
    hasOlder: next !== undefined,
    startCursor: next === undefined ? undefined : { epoch, seq: next },
    error: null,
    gap: false,
    staleCursor: false,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

it("indexes exact normalized phrases, handles host identity, replacement, deletion and restart", () => {
  const root = home(),
    index = createHistoryIndex(root);
  index.replace(session, [hit(1, "Ｆｕｌｌ width and 中文検索"), hit(2, "alpha beta")]);
  const other = { ...session, serverId: "other" };
  index.replace(other, [hit(1, "alpha beta", other)]);
  expect(index.search("full WIDTH").map((h) => h.seq)).toEqual([1]);
  expect(index.search("中文")).toHaveLength(1);
  expect(index.search("alpha beta", "host")).toHaveLength(1);
  expect(index.search("alpha gamma")).toEqual([]);
  index.replace(session, [hit(3, "changed")]);
  expect(index.search("alpha", "host")).toEqual([]);
  expect(index.search("alpha", "other")).toHaveLength(1);
  expect(createHistoryIndex(root).search("changed")).toHaveLength(1);
  index.remove(other);
  expect(index.search("alpha")).toEqual([]);
});
it("reports corrupt shards and safely clears only the recorded file", () => {
  const root = home(),
    directory = join(root, "toolkit", "workbench", "search");
  mkdirSync(directory, { recursive: true });
  const filename = "a".repeat(64) + ".json",
    target = join(directory, filename);
  writeFileSync(target, "corrupt");
  const index = createHistoryIndex(root),
    status = index.statuses()[0]!;
  expect(status.status).toBe("failed");
  expect(existsSync(target)).toBe(true);
  index.remove({ ...status, agentId: "../outside" });
  expect(existsSync(target)).toBe(true);
  index.remove(status);
  expect(index.statuses()).toEqual([]);
  expect(existsSync(target)).toBe(false);
});
it("deduplicates overlapping history pages and preserves complete long messages", async () => {
  const refetch = vi
    .fn()
    .mockResolvedValueOnce(
      page(
        [entry(4, "Recent"), entry(3, "x".repeat(9000) + "tail keyword"), entry(2, "overlap")],
        2,
      ),
    )
    .mockResolvedValueOnce(
      page([entry(2, "overlap"), entry(1, "old"), entry(0, "skip", "tool_call")]),
    );
  const hits = await collectSessionHistory(
    { refetch } as never,
    session,
    new AbortController().signal,
  );
  expect(hits.map((h) => h.seq)).toEqual([4, 3, 2, 1]);
  expect(hits.find((h) => h.seq === 3)?.text.endsWith("tail keyword")).toBe(true);
  expect(refetch.mock.calls[1]?.[0]).toMatchObject({
    direction: "before",
    cursor: { epoch: "epoch", seq: 2 },
  });
});
it.each(["epoch", "gap", "stale", "stuck"])(
  "rejects %s history pages without a partial success",
  async (kind) => {
    const second = page(
      [entry(1, "old")],
      kind === "stuck" ? 2 : undefined,
      kind === "epoch" ? "changed" : "epoch",
    );
    if (kind === "gap") second.gap = true;
    if (kind === "stale") second.staleCursor = true;
    const refetch = vi
      .fn()
      .mockResolvedValueOnce(page([entry(2, "recent")], 2))
      .mockResolvedValueOnce(second);
    await expect(
      collectSessionHistory({ refetch } as never, session, new AbortController().signal),
    ).rejects.toThrow();
  },
);
it("honors cancellation before and during refetch and rejects an oversized message", async () => {
  const abort = new AbortController(),
    refetch = vi.fn();
  abort.abort();
  await expect(collectSessionHistory({ refetch } as never, session, abort.signal)).rejects.toThrow(
    "取消",
  );
  expect(refetch).not.toHaveBeenCalled();
  const active = new AbortController();
  refetch.mockImplementation(async () => {
    active.abort();
    return page([entry(1, "text")]);
  });
  await expect(collectSessionHistory({ refetch } as never, session, active.signal)).rejects.toThrow(
    "取消",
  );
  refetch.mockResolvedValue(page([entry(1, "x".repeat(16_000_001))]));
  await expect(
    collectSessionHistory({ refetch } as never, session, new AbortController().signal),
  ).rejects.toThrow("字符预算");
});
it("allows two global jobs and only one per host, then drains the queue", async () => {
  const index = createHistoryIndex(home());
  const pending = new Map<string, ReturnType<typeof deferred<ReturnType<typeof page>>>>();
  const disposed: string[] = [];
  const acquire = vi.fn(async (serverId: string) => ({
    agents: {
      ref: (id: string) => {
        const d = deferred<ReturnType<typeof page>>();
        pending.set(id, d);
        return {
          refresh: async () => ({ agent: { id, workspaceId: "workspace" } }),
          timeline: { refetch: () => d.promise },
        };
      },
    },
    dispose: async () => {
      disposed.push(serverId);
    },
  }));
  const jobs = createIndexJobs(index, acquire as never);
  jobs.start({ ...session, agentId: "a" });
  jobs.start({ ...session, agentId: "b" });
  jobs.start({ ...session, serverId: "other", agentId: "c" });
  jobs.start({ ...session, serverId: "third", agentId: "d" });
  await flush();
  expect([...pending.keys()]).toEqual(["a", "c"]);
  pending.get("a")!.resolve(page([entry(1, "a")]));
  await flush();
  expect([...pending.keys()]).toEqual(["a", "c", "b"]);
  pending.get("c")!.resolve(page([entry(1, "c")]));
  await flush();
  expect([...pending.keys()]).toEqual(["a", "c", "b", "d"]);
  pending.get("b")!.resolve(page([]));
  pending.get("d")!.resolve(page([]));
  await flush();
  expect(jobs.statuses().every((s) => s.status === "ready")).toBe(true);
  expect(disposed).toHaveLength(4);
  jobs.dispose();
});
it("clears active jobs without late resurrection and contains connection disposal failures", async () => {
  const index = createHistoryIndex(home()),
    waiting = deferred<ReturnType<typeof page>>();
  const dispose = vi.fn(async () => {
    throw new Error("dispose failed");
  });
  const acquire = async () => ({
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { id: session.agentId, workspaceId: "workspace" } }),
        timeline: { refetch: () => waiting.promise },
      }),
    },
    dispose,
  });
  const jobs = createIndexJobs(index, acquire as never);
  jobs.start(session);
  await flush();
  jobs.clear(session);
  waiting.resolve(page([entry(1, "late")]));
  await flush();
  expect(index.statuses()).toEqual([]);
  expect(jobs.statuses()).toEqual([]);
  expect(dispose).toHaveBeenCalledOnce();
  jobs.start(session);
  await flush();
  expect(jobs.statuses()[0]?.status).toBe("ready");
  // dispose() 失败仅记录日志，不覆盖已完成任务的成功态或 error 字段。
  expect(jobs.statuses()[0]?.error).toBeUndefined();
  jobs.dispose();
});
it("rejects an agent that moved workspaces and keeps the prior successful index", async () => {
  const index = createHistoryIndex(home());
  index.replace(session, [hit(1, "preserved")]);
  const refetch = vi.fn(),
    dispose = vi.fn();
  const jobs = createIndexJobs(index, (async () => ({
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { id: session.agentId, workspaceId: "moved" } }),
        timeline: { refetch },
      }),
    },
    dispose,
  })) as never);
  jobs.start(session);
  await flush();
  expect(jobs.statuses()[0]?.status).toBe("failed");
  expect(refetch).not.toHaveBeenCalled();
  expect(index.search("preserved")).toHaveLength(1);
  expect(dispose).toHaveBeenCalledOnce();
  jobs.dispose();
});

it("releases full text after the idle window and reloads it from shards on the next search", () => {
  vi.useFakeTimers();
  try {
    const root = home(),
      index = createHistoryIndex(root);
    index.replace(session, [hit(1, "Persisted ALPHA"), hit(2, "beta")]);
    expect(index.search("alpha").map((h) => h.seq)).toEqual([1]);
    vi.advanceTimersByTime(3 * 60_000);
    // Statuses come from metadata only; search reloads the shard transparently.
    expect(index.statuses()[0]).toMatchObject({ status: "ready", count: 2 });
    expect(index.search("alpha")).toEqual([
      expect.objectContaining({
        seq: 1,
        text: "Persisted ALPHA",
        serverId: "host",
        epoch: "epoch",
      }),
    ]);
    index.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it("永久删除只清除当前主机和工作区匹配的会话分片", () => {
  const root = home();
  vi.stubEnv("PASEO_HOME", root);
  try {
    const index = createHistoryIndex(root);
    const h2 = { ...session, serverId: "h2" };
    for (const s of [session, h2, { ...h2, agentId: "b" }]) index.replace(s, [hit(1, "正文", s)]);
    index.dispose();
    const registration = registerWorkbenchSearch({ handle: vi.fn() } as never);
    registration.removeSession({ ...session, workspaceId: "另一工作区" });
    expect(createHistoryIndex(root).statuses()).toHaveLength(3);
    registration.removeSession(session);
    registration();
    const remaining = createHistoryIndex(root).statuses();
    expect(remaining).toHaveLength(2);
    expect(remaining.every((x) => x.serverId === "h2")).toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
});
it("索引任务使用插件长期客户端，不捕获首个调用方的作用域客户端", async () => {
  const root = home();
  vi.stubEnv("PASEO_HOME", root);
  const handlers = new Map<unknown, (input: any, context: any) => any>();
  const remote = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { id: session.agentId, workspaceId: session.workspaceId } }),
        timeline: { refetch: async () => page([entry(1, "正文")]) },
      }),
    },
    dispose: async () => {},
  };
  const client = vi.fn(async () => remote);
  const scopedClient = vi.fn(async () => {
    throw new Error("Caller-scoped context.paseo cannot be used after its handler returned");
  });
  const registration = registerWorkbenchSearch({
    paseo: { hosts: { client } },
    handle: (contract: unknown, handler: any) => handlers.set(contract, handler),
  } as never);
  try {
    handlers.get(indexWorkbenchSession)!(session, { paseo: { hosts: { client: scopedClient } } });
    await flush();
    expect(scopedClient).not.toHaveBeenCalled();
    expect(client).toHaveBeenCalledWith(session.serverId);
  } finally {
    registration();
    vi.unstubAllEnvs();
  }
});
it("空闲释放后损坏的分片取代旧任务成功状态且能重试", async () => {
  const root = home(),
    index = createHistoryIndex(root);
  const jobs = createIndexJobs(index, (async () => ({
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { id: session.agentId, workspaceId: session.workspaceId } }),
        timeline: { refetch: async () => page([entry(1, "正文")]) },
      }),
    },
    dispose: async () => {},
  })) as never);
  jobs.start(session);
  await flush();
  expect(jobs.statuses()[0]?.status).toBe("ready");
  index.dispose();
  const dir = join(root, "toolkit", "workbench", "search");
  writeFileSync(join(dir, readdirSync(dir)[0]!), "{");
  expect(index.search("正文")).toEqual([]);
  expect(jobs.statuses()).toMatchObject([{ ...session, status: "failed", count: 0 }]);
  jobs.start(session);
  await flush();
  expect(jobs.statuses()).toMatchObject([{ ...session, status: "ready", count: 1 }]);
  expect(index.search("正文")).toHaveLength(1);
  jobs.dispose();
  index.dispose();
});
it("仅凭旧工作区属性不能索引已不存在的会话", async () => {
  const index = createHistoryIndex(home());
  const refetch = vi.fn(async () => page([entry(1, "旧内容")]));
  const jobs = createIndexJobs(index, (async () => ({
    agents: {
      ref: () => ({
        workspaceId: session.workspaceId,
        refresh: async () => null,
        timeline: { refetch },
      }),
    },
    dispose: vi.fn(),
  })) as never);
  jobs.start(session);
  await flush();
  expect(refetch).not.toHaveBeenCalled();
  expect(jobs.statuses()[0]?.status).toBe("failed");
  expect(index.search("旧内容")).toEqual([]);
  jobs.dispose();
  index.dispose();
});
it("读状态时也能发现释放后丢失的索引，命中结果按时间和序号限量", () => {
  const root = home(),
    index = createHistoryIndex(root);
  index.replace(session, [
    hit(3, "命中"),
    hit(1, "命中"),
    hit(2, "命中"),
    { ...hit(0, "命中"), indexedAt: "2026-11-01T00:00:00Z" },
  ]);
  expect(index.search("命中", session.serverId, 2).map((x) => x.seq)).toEqual([0, 3]);
  index.dispose();
  const dir = join(root, "toolkit", "workbench", "search");
  rmSync(join(dir, readdirSync(dir)[0]!));
  expect(index.statuses()).toMatchObject([{ ...session, status: "failed", count: 0 }]);
});
