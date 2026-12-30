import { expect, it, vi } from "vitest";
import type { PaseoAgent } from "@getpaseo/client";
import { observeAgents } from "./agent-directory";

it("shares a subscription and preserves live updates while reconciling paginated snapshots", async () => {
  let observer: any;
  let complete!: (page: unknown) => void;
  const release = vi.fn();
  const a = { id: "a", workspaceId: "w" } as PaseoAgent;
  const b = { id: "b", workspaceId: "w" } as PaseoAgent;
  const list = vi
    .fn()
    .mockResolvedValueOnce({
      subscription: {
        release,
        subscribe(next: unknown) {
          observer = next;
        },
      },
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
  const paseo = { agents: { list } } as never;
  const first = { upsert: vi.fn(), remove: vi.fn() };
  const second = { upsert: vi.fn(), remove: vi.fn() };
  const stopFirst = observeAgents(paseo, first);
  const stopSecond = observeAgents(paseo, second);
  await Promise.resolve();
  expect(list).toHaveBeenCalledOnce();
  observer.snapshot({ entries: [{ agent: a }], pageInfo: { nextCursor: "next" } });
  observer.update({
    type: "agent_update",
    payload: { kind: "upsert", agent: { ...b, workspaceId: "moved" } },
  });
  complete({ entries: [{ agent: b }], pageInfo: { nextCursor: null } });
  await Promise.resolve();
  expect(first.upsert.mock.calls.at(-1)![0].workspaceId).toBe("moved");
  observer.snapshot({ entries: [{ agent: a }], pageInfo: { nextCursor: null } });
  expect(first.remove).toHaveBeenCalledWith("b");
  stopFirst();
  expect(release).not.toHaveBeenCalled();
  stopSecond();
  await Promise.resolve();
  expect(release).toHaveBeenCalledOnce();
  const before = second.upsert.mock.calls.length;
  observer.update({ type: "agent_update", payload: { kind: "upsert", agent: b } });
  expect(second.upsert).toHaveBeenCalledTimes(before);
});

it("reports loading -> ready -> error phases and allows reconnect after error", async () => {
  let observer: any;
  const release = vi.fn();
  const phases: string[] = [];
  const list = vi
    .fn()
    .mockResolvedValueOnce({
      subscription: {
        release,
        subscribe(next: unknown) {
          observer = next;
        },
      },
    })
    .mockResolvedValueOnce({
      subscription: {
        release,
        subscribe(next: unknown) {
          observer = next;
        },
      },
    });
  const paseo = { agents: { list } } as never;
  const stop1 = observeAgents(paseo, {
    upsert: vi.fn(),
    remove: vi.fn(),
    phase: (value) => phases.push(value),
  });
  expect(phases).toEqual(["loading"]);
  await Promise.resolve();
  observer.snapshot({ entries: [], pageInfo: { nextCursor: null } });
  await Promise.resolve();
  expect(phases).toEqual(["loading", "ready"]);
  observer.error(new Error("boom"));
  expect(phases).toEqual(["loading", "ready", "error"]);
  stop1();

  // 错误后再次订阅应重新建立连接，而不是复用失败实例
  const phases2: string[] = [];
  const stop2 = observeAgents(paseo, {
    upsert: vi.fn(),
    remove: vi.fn(),
    phase: (value) => phases2.push(value),
  });
  expect(list).toHaveBeenCalledTimes(2);
  expect(phases2).toEqual(["loading"]);
  stop2();
});

it("releases subscription only once, isolates listener errors, and auto-reconnects with backoff", async () => {
  vi.useFakeTimers();
  try {
    const observers: any[] = [];
    const releases = [vi.fn(), vi.fn()];
    const list = vi
      .fn()
      .mockResolvedValueOnce({
        subscription: {
          release: releases[0],
          subscribe(next: unknown) {
            observers.push(next);
          },
        },
      })
      .mockResolvedValueOnce({
        subscription: {
          release: releases[1],
          subscribe(next: unknown) {
            observers.push(next);
          },
        },
      });
    const paseo = { agents: { list } } as never;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = {
      upsert: vi.fn(() => {
        throw new Error("listener boom");
      }),
      remove: vi.fn(),
      phase: vi.fn(() => {
        throw new Error("phase boom");
      }),
    };
    const healthy = { upsert: vi.fn(), remove: vi.fn(), phase: vi.fn() };
    const stopBroken = observeAgents(paseo, broken);
    const stopHealthy = observeAgents(paseo, healthy);
    await vi.advanceTimersByTimeAsync(0);
    observers[0].snapshot({
      entries: [{ agent: { id: "a", workspaceId: "w" } as PaseoAgent }],
      pageInfo: { nextCursor: null },
    });
    await vi.advanceTimersByTimeAsync(0);
    // listener 异常不应阻断其他 listener
    expect(healthy.upsert).toHaveBeenCalledOnce();
    expect(healthy.phase).toHaveBeenLastCalledWith("ready");

    // 触发错误后应仅释放一次，并退避自动重连
    observers[0].error(new Error("stream lost"));
    expect(releases[0]).toHaveBeenCalledTimes(1);
    expect(healthy.phase).toHaveBeenLastCalledWith("error");
    await vi.advanceTimersByTimeAsync(1000);
    expect(list).toHaveBeenCalledTimes(2);
    observers[1].snapshot({ entries: [], pageInfo: { nextCursor: null } });
    await vi.advanceTimersByTimeAsync(0);
    expect(healthy.phase).toHaveBeenLastCalledWith("ready");

    // 全部退订时旧订阅不会重复释放，新订阅只释放一次
    stopBroken();
    stopHealthy();
    await vi.advanceTimersByTimeAsync(0);
    expect(releases[0]).toHaveBeenCalledTimes(1);
    expect(releases[1]).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});

it("逐页展示只回放当前快照，旧分页和断线不保留会话", async () => {
  let observer: any;
  let finish!: (page: unknown) => void;
  const list = vi
    .fn()
    .mockResolvedValueOnce({
      subscription: {
        release: vi.fn(),
        subscribe(next: unknown) {
          observer = next;
        },
      },
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const api = { agents: { list } } as never;
  const rows = new Set<string>();
  const listener = {
    reset: () => rows.clear(),
    upsert: (agent: PaseoAgent) => rows.add(agent.id),
    remove: (id: string) => rows.delete(id),
    phase: vi.fn(),
  };
  const stop = observeAgents(api, listener);
  await Promise.resolve();
  const page = (id: string, nextCursor: string | null = null) => ({
    entries: [{ agent: { id } }],
    pageInfo: { nextCursor },
  });
  observer.snapshot(page("old"));
  observer.snapshot(page("new", "more"));
  expect([...rows]).toEqual(["new"]);
  expect(listener.phase).toHaveBeenLastCalledWith("loading");
  const replay = vi.fn();
  const leave = observeAgents(api, { ...listener, upsert: replay });
  expect(replay.mock.calls).toEqual([[{ id: "new" }]]);
  leave();
  observer.snapshot(page("latest"));
  finish(page("late"));
  await Promise.resolve();
  expect([...rows]).toEqual(["latest"]);
  expect(listener.phase).toHaveBeenLastCalledWith("ready");
  observer.error(new Error("断线"));
  expect(rows.size).toBe(0);
  stop();
});
