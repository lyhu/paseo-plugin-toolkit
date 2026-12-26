import { getEventListeners } from "node:events";
import { expect, it, vi } from "vitest";
import type { PaseoApi } from "@getpaseo/client";
import { createSessionTurnCounter } from "./turns";
const page = {
  epoch: "e",
  window: { maxSeq: 24 },
  hasOlder: false,
  error: null,
  staleCursor: false,
  gap: false,
  entries: Array.from({ length: 24 }, (_, index) => ({
    seqStart: index + 1,
    item: {
      type: index % 2 ? "assistant_message" : "user_message",
      text: "text",
      messageId: String(index),
    },
  })),
};
it("counts the whole conversation beyond the naming window, without any model call", async () => {
  const refetch = vi.fn().mockResolvedValue(page);
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { workspaceId: "w" } }),
        timeline: { refetch },
      }),
    },
  } as unknown as PaseoApi;
  const count = createSessionTurnCounter();
  expect(await count(paseo, "a", "w")).toEqual({ count: 12 });
  expect(refetch).toHaveBeenCalledWith(expect.objectContaining({ projection: "canonical" }));
  expect(await count(paseo, "a", "other")).toEqual({ count: null });
  expect(refetch).toHaveBeenCalledOnce();
});
it("uses unknown for unavailable or incomplete history instead of a misleading zero", async () => {
  const refetch = vi
    .fn()
    .mockRejectedValueOnce(new Error("thread not loaded"))
    .mockResolvedValueOnce({ ...page, gap: true });
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { workspaceId: "w" } }),
        timeline: { refetch },
      }),
    },
  } as unknown as PaseoApi;
  const count = createSessionTurnCounter();
  expect(await count(paseo, "a", "w")).toEqual({ count: null });
  expect(await count(paseo, "a", "w")).toEqual({ count: null });
});
it("limits provider history reads to two while visible rows load", async () => {
  let active = 0,
    peak = 0,
    release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const refetch = vi.fn(async () => {
    peak = Math.max(peak, ++active);
    await gate;
    active--;
    return page;
  });
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { workspaceId: "w" } }),
        timeline: { refetch },
      }),
    },
  } as unknown as PaseoApi;
  const count = createSessionTurnCounter();
  const requests = ["a", "b", "c", "d"].map((id) => count(paseo, id, "w"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(refetch).toHaveBeenCalledTimes(2);
  release();
  expect(await Promise.all(requests)).toEqual(Array(4).fill({ count: 12 }));
  expect(peak).toBe(2);
});

it("cancels queued and active reads when the shared AbortSignal aborts", async () => {
  const controller = new AbortController();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const refetch = vi.fn(async () => {
    await gate;
    return page;
  });
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { workspaceId: "w" } }),
        timeline: { refetch },
      }),
    },
  } as unknown as PaseoApi;
  const count = createSessionTurnCounter({ signal: controller.signal });
  const requests = ["a", "b", "c", "d"].map((id) => count(paseo, id, "w"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  controller.abort();
  release();
  expect(await Promise.all(requests)).toEqual([
    { count: null },
    { count: null },
    { count: null },
    { count: null },
  ]);
  expect(refetch).toHaveBeenCalledTimes(2);
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
});

it("re-reads only the new tail after a cached count instead of walking the whole timeline", async () => {
  const message = (seq: number, type: "user_message" | "assistant_message") => ({
    seqStart: seq,
    item: { type, text: "text", messageId: `m${seq}` },
  });
  const entries = Array.from({ length: 300 }, (_, index) =>
    message(index + 1, index % 2 ? "assistant_message" : "user_message"),
  );
  // A timeline handle that pages backwards over `entries`, 100 at a time.
  const pages = (all: typeof entries) =>
    vi.fn(async (request: { direction: string; cursor?: { seq: number }; limit: number }) => {
      const before = request.direction === "tail" ? Infinity : request.cursor!.seq;
      const older = all.filter((entry) => entry.seqStart < before);
      const slice = older.slice(-request.limit);
      return {
        epoch: "e",
        window: { maxSeq: all.at(-1)!.seqStart },
        hasOlder: older.length > slice.length,
        startCursor: slice.length ? { epoch: "e", seq: slice[0]!.seqStart } : undefined,
        error: null,
        staleCursor: false,
        gap: false,
        entries: slice,
      };
    });
  let refetch = pages(entries);
  const paseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { workspaceId: "w" } }),
        timeline: { refetch: (request: never) => refetch(request) },
      }),
    },
  } as unknown as PaseoApi;
  const count = createSessionTurnCounter();
  expect(await count(paseo, "a", "w")).toEqual({ count: 150 });
  expect(refetch).toHaveBeenCalledTimes(3);
  // Two more turns: one page is enough to reach the cached boundary.
  const grown = [...entries, message(301, "user_message"), message(302, "assistant_message")];
  refetch = pages(grown);
  expect(await count(paseo, "a", "w")).toEqual({ count: 151 });
  expect(refetch).toHaveBeenCalledTimes(1);
  // A new epoch (history rewritten) falls back to a full count.
  const rewritten = grown.slice(0, 10);
  refetch = vi.fn(async (request) => ({
    ...(await pages(rewritten)(request)),
    epoch: "f",
    startCursor: undefined,
    hasOlder: false,
  }));
  expect(await count(paseo, "a", "w")).toEqual({ count: 5 });
});

it("同一取消信号连续四批轮次查询，各批出队和异常都解除监听", async () => {
  const { signal } = new AbortController();
  const count = createSessionTurnCounter({ signal });
  let active = 0,
    peak = 0;
  const paseo = {
    agents: {
      ref: (id: string) => ({
        refresh: async () => ({ agent: { workspaceId: "w" } }),
        timeline: {
          refetch: async () => {
            peak = Math.max(peak, ++active);
            await Promise.resolve();
            active--;
            if (id === "3") throw Error("失败");
            return page;
          },
        },
      }),
    },
  } as unknown as PaseoApi;
  for (let batch = 0; batch < 4; batch++) {
    const result = await Promise.all(
      Array.from({ length: 8 }, (_, index) => count(paseo, String(index), "w")),
    );
    expect(result[3]).toEqual({ count: null });
    expect(result.filter((x) => x.count === 12)).toHaveLength(7);
    expect(getEventListeners(signal, "abort")).toHaveLength(0);
  }
  expect(peak).toBe(2);
});
it("宿主请求没有返回时，停止插件也能结束在读及排队统计", async () => {
  const controller = new AbortController();
  const count = createSessionTurnCounter({ signal: controller.signal });
  const refresh = vi.fn(() => new Promise(() => {}));
  const paseo = { agents: { ref: () => ({ refresh }) } } as unknown as PaseoApi;
  const pending = Promise.all(["a", "b", "c", "d"].map((id) => count(paseo, id, "w")));
  controller.abort();
  expect(await Promise.race([pending, new Promise((resolve) => setImmediate(resolve))])).toEqual(
    Array(4).fill({ count: null }),
  );
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
});
