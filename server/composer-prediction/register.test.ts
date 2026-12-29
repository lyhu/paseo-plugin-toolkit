import { describe, expect, it, vi } from "vitest";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerComposerPrediction } from "./register";
import { emptyPredictionStats } from "./stats";

/** 内存中的统计替身，避免测试写入真实的 ~/.paseo。 */
function fakeStats() {
  const counts = emptyPredictionStats(new Date("2026-12-27T00:00:00.000Z"));
  return {
    record: vi.fn((key: Exclude<keyof typeof counts, "since">) => {
      counts[key] += 1;
    }),
    read: vi.fn(() => ({ ...counts })),
    reset: vi.fn(() => emptyPredictionStats(new Date("2026-12-28T00:00:00.000Z"))),
    flush: vi.fn(),
    dispose: vi.fn(),
  };
}

const page = {
  epoch: "e",
  reset: false,
  staleCursor: false,
  gap: false,
  error: null,
  window: { maxSeq: 2 },
  hasOlder: false,
  startCursor: null,
  entries: [
    { seqStart: 1, item: { type: "user_message", text: "问题" } },
    { seqStart: 2, item: { type: "assistant_message", text: "回答" } },
  ],
};

function setup(options: { serverPaseo?: unknown } = {}) {
  const handlers = new Map<string, (...args: never[]) => unknown>();
  const hooks = new Map<string, (...args: never[]) => unknown>();
  const removed: string[] = [];
  const server = {
    ...(options.serverPaseo ? { paseo: options.serverPaseo } : {}),
    handle: (contract: { name: string }, handler: (...args: never[]) => unknown) => {
      handlers.set(contract.name, handler);
      return () => {};
    },
    addHook: (name: string, handler: (...args: never[]) => unknown) => {
      hooks.set(name, handler);
      return () => {
        removed.push(name);
      };
    },
  } as unknown as PluginServerContext;
  const completeJson = vi.fn().mockResolvedValue({ suggestion: "下一步" });
  const refetch = vi.fn().mockResolvedValue(page);
  const paseo = { agents: { ref: () => ({ timeline: { refetch } }) } };
  const unsubscribe = vi.fn();
  const stats = fakeStats();
  const cleanup = registerComposerPrediction(
    server,
    {
      resolve: () => ({
        baseUrl: "https://model.example",
        model: "m",
        apiKey: "",
      }),
    },
    async () => ({ composerPredictionEnabled: true }),
    () => unsubscribe,
    { client: () => ({ completeJson }), stats },
  );
  const watcher = watch(handlers, paseo);
  const read = () => ({ prediction: watcher.latest() });
  return {
    handlers,
    hooks,
    removed,
    completeJson,
    refetch,
    paseo,
    unsubscribe,
    cleanup,
    read,
    watcher,
    stats,
  };
}

type Prediction = { text: string; sourceTurnId: string } | null;

/** 像宿主一样订阅 `composer-prediction.watch`，记录推送的全部事件。 */
function watch(
  handlers: Map<string, (...args: never[]) => unknown>,
  paseo: unknown,
  agentId = "a",
) {
  const events: Prediction[] = [];
  const controller = new AbortController();
  const cleanup = handlers.get("composer-prediction.watch")!(
    { agentId } as never,
    {
      paseo,
      signal: controller.signal,
      push: async (event: { prediction: Prediction }) => {
        events.push(event.prediction);
      },
    } as never,
  ) as (() => void) | undefined;
  return {
    events,
    latest: () => (events.length ? events[events.length - 1]! : null),
    stop: () => {
      controller.abort();
      cleanup?.();
    },
  };
}

const agent = {
  id: "a",
  workspaceId: "w",
  parentAgentId: null,
  background: false,
};

describe("register composer prediction", () => {
  it("generates only after a completed live turn with a turn id", async () => {
    const { hooks, completeJson, paseo, read, cleanup } = setup();
    const after = hooks.get("agent.turn.after")!;
    await after(
      {
        agent: { ...agent, background: true },
        turnId: "t0",
        outcome: { kind: "completed" },
      } as never,
      { paseo } as never,
    );
    await after(
      {
        agent: { ...agent, parentAgentId: "root" },
        turnId: "t0",
        outcome: { kind: "completed" },
      } as never,
      { paseo } as never,
    );
    await after(
      {
        agent,
        turnId: "t0",
        outcome: { kind: "failed", error: { message: "x" } },
      } as never,
      { paseo } as never,
    );
    await after(
      {
        agent,
        turnId: "t0",
        outcome: { kind: "canceled", reason: "x" },
      } as never,
      { paseo } as never,
    );
    await after(
      { agent, turnId: null, outcome: { kind: "completed" } } as never,
      { paseo } as never,
    );
    expect(completeJson).not.toHaveBeenCalled();

    await after(
      { agent, turnId: "t1", outcome: { kind: "completed" } } as never,
      { paseo } as never,
    );
    await vi.waitFor(() => expect(read().prediction).not.toBeNull());
    expect(read().prediction).toMatchObject({
      text: "下一步",
      sourceTurnId: "t1",
    });
    expect(completeJson).toHaveBeenCalledTimes(1);
    await cleanup();
  });

  it("clears predictions when a turn starts or the agent is archived, closed or created", async () => {
    const { hooks, paseo, read, cleanup } = setup();
    const after = hooks.get("agent.turn.after")!;
    for (const [name, payload] of [
      ["agent.turn.before", { agent, turnId: "t2" }],
      ["agent.archive.after", { agent, archivedAt: "now" }],
      ["agent.close.after", { agent }],
      ["agent.create.after", { agent }],
    ] as const) {
      await after(
        { agent, turnId: "t1", outcome: { kind: "completed" } } as never,
        { paseo } as never,
      );
      await vi.waitFor(() => expect(read().prediction).not.toBeNull());
      await hooks.get(name)!(payload as never, { paseo } as never);
      expect(read().prediction).toBeNull();
    }
    await cleanup();
  });

  it("uses the settings subscription to disable reads and generation", async () => {
    let listener: ((enabled: boolean) => void) | undefined;
    const handlers = new Map<string, (...args: never[]) => unknown>();
    const hooks = new Map<string, (...args: never[]) => unknown>();
    const server = {
      handle: (contract: { name: string }, handler: (...args: never[]) => unknown) => {
        handlers.set(contract.name, handler);
        return () => {};
      },
      addHook: (name: string, handler: (...args: never[]) => unknown) => {
        hooks.set(name, handler);
        return () => {};
      },
    } as unknown as PluginServerContext;
    const completeJson = vi.fn().mockResolvedValue({ suggestion: "下一步" });
    const cleanup = registerComposerPrediction(
      server,
      {
        resolve: () => ({
          baseUrl: "https://model.example",
          model: "m",
          apiKey: "",
        }),
      },
      async () => ({ composerPredictionEnabled: true }),
      (next) => {
        listener = next;
        return () => {};
      },
      { client: () => ({ completeJson }), stats: fakeStats() },
    );
    listener?.(false);
    const paseo = {
      agents: {
        ref: () => ({ timeline: { refetch: vi.fn().mockResolvedValue(page) } }),
      },
    };
    await hooks.get("agent.turn.after")!(
      { agent, turnId: "t1", outcome: { kind: "completed" } } as never,
      { paseo } as never,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(completeJson).not.toHaveBeenCalled();
    expect(watch(handlers, paseo).latest()).toBeNull();
    listener?.(true);
    await hooks.get("agent.turn.after")!(
      { agent, turnId: "t2", outcome: { kind: "completed" } } as never,
      { paseo } as never,
    );
    await vi.waitFor(() => expect(completeJson).toHaveBeenCalledTimes(1));
    await cleanup();
  });

  it("pushes the current value on subscribe and every later change, per agent", async () => {
    const { handlers, hooks, paseo, watcher, cleanup } = setup();
    const other = watch(handlers, paseo, "b");
    expect(watcher.events).toEqual([null]);
    await hooks.get("agent.turn.after")!(
      { agent, turnId: "t1", outcome: { kind: "completed" } } as never,
      { paseo } as never,
    );
    await vi.waitFor(() => expect(watcher.latest()).toMatchObject({ text: "下一步" }));
    // 迟到的订阅者立即拿到当前值。
    expect(watch(handlers, paseo).events[0]).toMatchObject({
      sourceTurnId: "t1",
    });
    handlers.get("composer-prediction.dismiss")!(
      { agentId: "a", sourceTurnId: "t1" } as never,
      { paseo } as never,
    );
    expect(watcher.latest()).toBeNull();
    expect(other.events).toEqual([null]);

    watcher.stop();
    const count = watcher.events.length;
    await hooks.get("agent.turn.after")!(
      { agent, turnId: "t2", outcome: { kind: "completed" } } as never,
      { paseo } as never,
    );
    const fresh = watch(handlers, paseo);
    await vi.waitFor(() => expect(fresh.latest()).toMatchObject({ sourceTurnId: "t2" }));
    expect(watcher.events).toHaveLength(count);
    await cleanup();
  });

  it("defers generation until a composer subscribes to the agent", async () => {
    const { handlers, hooks, completeJson, paseo, watcher, cleanup } = setup();
    watcher.stop();
    // 没有输入框在看这个会话（移动端、CLI、未打开的会话）：不调用模型。
    await hooks.get("agent.turn.after")!(
      { agent, turnId: "t1", outcome: { kind: "completed" } } as never,
      { paseo } as never,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(completeJson).not.toHaveBeenCalled();

    // 生成使用订阅上下文中的 paseo，而不是早已结束的钩子上下文。
    const refetch = vi.fn().mockResolvedValue(page);
    const late = watch(handlers, { agents: { ref: () => ({ timeline: { refetch } }) } });
    expect(late.events[0]).toBeNull();
    await vi.waitFor(() => expect(late.latest()).toMatchObject({ sourceTurnId: "t1" }));
    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenCalled();
    await cleanup();
  });

  it("prefers the plugin's long-lived server.paseo over the subscription scope (Paseo 0.23+)", async () => {
    // 0.23 起订阅上下文的 paseo 在订阅释放后失效，生成不应依赖它。
    const serverRefetch = vi.fn().mockResolvedValue(page);
    const { handlers, hooks, completeJson, paseo, watcher, cleanup } = setup({
      serverPaseo: { agents: { ref: () => ({ timeline: { refetch: serverRefetch } }) } },
    });
    watcher.stop();
    await hooks.get("agent.turn.after")!(
      { agent, turnId: "t1", outcome: { kind: "completed" } } as never,
      { paseo } as never,
    );
    const scopedRefetch = vi.fn().mockResolvedValue(page);
    const late = watch(handlers, {
      agents: { ref: () => ({ timeline: { refetch: scopedRefetch } }) },
    });
    await vi.waitFor(() => expect(late.latest()).toMatchObject({ sourceTurnId: "t1" }));
    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(serverRefetch).toHaveBeenCalled();
    expect(scopedRefetch).not.toHaveBeenCalled();
    await cleanup();
  });

  it("records shown, dismissal reasons and post-accept sends, and serves the stats", async () => {
    const { handlers, hooks, paseo, refetch, watcher, stats, cleanup } = setup();
    await hooks.get("agent.turn.after")!(
      { agent, turnId: "t1", outcome: { kind: "completed" } } as never,
      { paseo } as never,
    );
    await vi.waitFor(() => expect(watcher.latest()).toMatchObject({ sourceTurnId: "t1" }));
    expect(
      handlers.get("composer-prediction.shown")!({ agentId: "a", sourceTurnId: "t1" } as never),
    ).toEqual({ recorded: true });
    expect(
      handlers.get("composer-prediction.dismiss")!({
        agentId: "a",
        sourceTurnId: "t1",
        reason: "accepted",
      } as never),
    ).toEqual({ dismissed: true });

    // 发送的那一轮即使被取消，也按实际发出的用户消息计入统计。
    refetch.mockResolvedValueOnce({
      ...page,
      entries: [{ seqStart: 3, turnId: "t2", item: { type: "user_message", text: "下一步" } }],
    });
    await hooks.get("agent.turn.before")!({ agent, turnId: "t2" } as never, { paseo } as never);
    await hooks.get("agent.turn.after")!(
      { agent, turnId: "t2", outcome: { kind: "canceled" } } as never,
      { paseo } as never,
    );
    await vi.waitFor(() => expect(stats.record).toHaveBeenCalledWith("sentUnchanged"));
    expect(stats.record.mock.calls.flat()).toEqual([
      "generated",
      "shown",
      "accepted",
      "sentUnchanged",
    ]);
    expect(handlers.get("composer-prediction.stats.read")!({} as never)).toMatchObject({
      shown: 1,
      accepted: 1,
      sentUnchanged: 1,
    });
    expect(handlers.get("composer-prediction.stats.reset")!({} as never)).toMatchObject({
      shown: 0,
    });
    await cleanup();
    expect(stats.dispose).toHaveBeenCalledTimes(1);
  });

  it("removes hooks, unsubscribes and disposes on cleanup", async () => {
    const { removed, unsubscribe, cleanup } = setup();
    await cleanup();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(removed.sort()).toEqual(
      [
        "agent.turn.before",
        "agent.turn.after",
        "agent.create.after",
        "agent.archive.after",
        "agent.close.after",
      ].sort(),
    );
  });
});
