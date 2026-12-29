import { describe, expect, it, vi } from "vitest";
import type { ModelConnection } from "../../shared/models/contracts";
import { PREDICTION_MAX_LENGTH } from "../../shared/composer-prediction/contracts";
import { ProviderFailure } from "../../shared/models/failure";
import { createComposerPredictionService, type PredictionClient } from "./service";

const connection: ModelConnection = {
  baseUrl: "https://model.example/v1",
  model: "prediction-model",
  apiKey: "secret",
};

function timelinePage(texts: string[]) {
  return {
    epoch: "e",
    reset: false,
    staleCursor: false,
    gap: false,
    error: null,
    window: { maxSeq: texts.length },
    hasOlder: false,
    startCursor: null,
    entries: texts.map((text, index) => ({
      seqStart: index + 1,
      item: {
        type: index % 2 === 0 ? "user_message" : "assistant_message",
        text,
      },
    })),
  };
}

function setup(
  options: {
    enabled?: boolean;
    texts?: string[];
    client?: PredictionClient;
    connection?: ModelConnection;
  } = {},
) {
  const refetch = vi.fn().mockResolvedValue(timelinePage(options.texts ?? ["你好", "在"]));
  const paseo = { agents: { ref: () => ({ timeline: { refetch } }) } };
  const resolve = vi.fn().mockReturnValue(options.connection ?? connection);
  const readFeatures = vi
    .fn()
    .mockResolvedValue({ composerPredictionEnabled: options.enabled ?? true });
  const fallbackComplete = vi.fn().mockResolvedValue({ suggestion: "帮我跑测试" });
  const client: PredictionClient = options.client ?? {
    completeJson: fallbackComplete,
  };
  const log = vi.fn();
  const stats = { record: vi.fn() };
  const service = createComposerPredictionService({
    models: { resolve } as never,
    readFeatures,
    client: () => client,
    now: () => new Date("2025-01-02T03:04:05.000Z"),
    log,
    stats,
  });
  return {
    service,
    paseo: paseo as never,
    refetch,
    resolve,
    readFeatures,
    client,
    log,
    stats,
  };
}

describe("composer prediction service", () => {
  it("generates and caches a prediction for the completed turn", async () => {
    const completeJson = vi.fn().mockResolvedValue({ suggestion: "  帮我跑测试  " });
    const { service, paseo, refetch } = setup({
      texts: ["修复构建", "已经修好", "帮我跑测试看看"],
      client: { completeJson },
    });
    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    expect(service.read("a")).toEqual({
      text: "帮我跑测试",
      sourceTurnId: "turn-1",
      generatedAt: "2025-01-02T03:04:05.000Z",
    });
    expect(refetch).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: "tail",
        projection: "canonical",
        limit: 100,
      }),
    );
    const [messages, options] = completeJson.mock.calls[0]!;
    expect(messages.map((message: { role: string }) => message.role)).toEqual(["system", "user"]);
    const payload = JSON.parse(messages[1].content) as {
      history: Array<{ role: string; text: string }>;
    };
    expect(payload.history).toEqual([
      { role: "user", text: "修复构建" },
      { role: "assistant", text: "已经修好" },
      { role: "user", text: "帮我跑测试看看" },
    ]);
    expect(options).toMatchObject({ maxTokens: 1024, temperature: 0.4 });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect("tools" in options).toBe(false);
  });

  it("does not call the model when the feature is disabled or no model is configured", async () => {
    const disabledComplete = vi.fn();
    const disabled = setup({
      enabled: false,
      client: { completeJson: disabledComplete },
    });
    await disabled.service.generate(disabled.paseo, { id: "a", workspaceId: "w" }, "t");
    expect(disabledComplete).not.toHaveBeenCalled();
    expect(disabled.service.read("a")).toBeNull();

    const noModelComplete = vi.fn();
    const noModel = setup({
      connection: { baseUrl: "", model: "", apiKey: "" },
      client: { completeJson: noModelComplete },
    });
    await noModel.service.generate(noModel.paseo, { id: "a", workspaceId: "w" }, "t");
    expect(noModelComplete).not.toHaveBeenCalled();
    expect(noModel.service.read("a")).toBeNull();
  });

  it("dismisses only the matching source turn", async () => {
    const { service, paseo } = setup();
    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    expect(service.dismiss("a", "other")).toBe(false);
    expect(service.read("a")).not.toBeNull();
    expect(service.dismiss("a", "turn-1")).toBe(true);
    expect(service.read("a")).toBeNull();
  });

  it("invalidates on a new turn, archive and disable, and isolates agents", async () => {
    const { service, paseo } = setup();
    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    await service.generate(paseo, { id: "b", workspaceId: "w" }, "turn-1");
    service.invalidate("a");
    expect(service.read("a")).toBeNull();
    expect(service.read("b")).not.toBeNull();

    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-2");
    service.setEnabled(false);
    expect(service.read("a")).toBeNull();
    expect(service.read("b")).toBeNull();
    service.setEnabled(true);
    expect(service.read("a")).toBeNull();
  });

  it("notifies subscribers of the agent on every change and stops after unsubscribe", async () => {
    const { service, paseo } = setup();
    const a = vi.fn();
    const b = vi.fn();
    const failing = vi.fn(() => {
      throw new Error("subscriber gone");
    });
    const stopA = service.subscribe("a", a);
    service.subscribe("a", failing);
    service.subscribe("b", b);

    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    expect(a).toHaveBeenLastCalledWith(expect.objectContaining({ sourceTurnId: "turn-1" }));
    expect(failing).toHaveBeenCalled();
    expect(service.dismiss("a", "turn-1")).toBe(true);
    expect(a).toHaveBeenLastCalledWith(null);

    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-2");
    service.invalidate("a");
    expect(a).toHaveBeenLastCalledWith(null);

    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-3");
    service.setEnabled(false);
    expect(a).toHaveBeenLastCalledWith(null);
    service.setEnabled(true);

    // 没有变化时不推送；其他 Agent 不受影响。
    const calls = a.mock.calls.length;
    service.invalidate("a");
    expect(service.dismiss("a", "turn-3")).toBe(false);
    expect(a).toHaveBeenCalledTimes(calls);
    expect(b).not.toHaveBeenCalled();

    stopA();
    stopA();
    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-4");
    expect(a).toHaveBeenCalledTimes(calls);
    await service.dispose();
  });

  it("keeps failures silent and resolves generate", async () => {
    const completeJson = vi.fn().mockRejectedValue(new Error("provider unavailable"));
    const { service, paseo } = setup({ client: { completeJson } });
    await expect(service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1")).resolves.toBe(
      "failed",
    );
    expect(service.read("a")).toBeNull();
  });

  it("only calls the model once someone is watching the agent", async () => {
    const completeJson = vi.fn().mockResolvedValue({ suggestion: "下一步" });
    const { service, paseo } = setup({ client: { completeJson } });
    service.onTurnCompleted(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(completeJson).not.toHaveBeenCalled();

    const listener = vi.fn();
    service.subscribe("a", listener);
    await vi.waitFor(() =>
      expect(listener).toHaveBeenLastCalledWith(
        expect.objectContaining({ sourceTurnId: "turn-1" }),
      ),
    );
    expect(completeJson).toHaveBeenCalledTimes(1);

    // 待生成的轮次只消费一次；重新订阅直接复用缓存。
    service.subscribe("a", vi.fn());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(completeJson).toHaveBeenCalledTimes(1);

    // 已有订阅者时，轮次结束立即生成。
    service.onTurnCompleted(paseo, { id: "a", workspaceId: "w" }, "turn-2");
    await vi.waitFor(() => expect(service.read("a")).toMatchObject({ sourceTurnId: "turn-2" }));
    expect(completeJson).toHaveBeenCalledTimes(2);
  });

  it("drops pending turns on a new turn, on disable and beyond the cache limit", async () => {
    const completeJson = vi.fn().mockResolvedValue({ suggestion: "下一步" });
    const { service, paseo } = setup({ client: { completeJson } });
    service.onTurnCompleted(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    service.invalidate("a");
    service.subscribe("a", vi.fn());

    service.onTurnCompleted(paseo, { id: "b", workspaceId: "w" }, "turn-1");
    service.setEnabled(false);
    service.setEnabled(true);
    service.subscribe("b", vi.fn());

    for (let index = 0; index <= 128; index += 1) {
      service.onTurnCompleted(paseo, { id: `agent-${index}`, workspaceId: "w" }, "t");
    }
    service.subscribe("agent-0", vi.fn());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(completeJson).not.toHaveBeenCalled();

    service.subscribe("agent-128", vi.fn());
    await vi.waitFor(() => expect(completeJson).toHaveBeenCalledTimes(1));
  });

  it("keeps at most 128 cached predictions and evicts the oldest", async () => {
    const { service, paseo } = setup();
    for (let index = 0; index <= 128; index += 1) {
      await service.generate(paseo, { id: `agent-${index}`, workspaceId: "w" }, "t");
    }
    expect(service.read("agent-0")).toBeNull();
    expect(service.read("agent-1")).not.toBeNull();
    expect(service.read("agent-128")).not.toBeNull();
  });

  it("aborts the in-flight request when the turn is invalidated or the feature is disabled", async () => {
    const signals: AbortSignal[] = [];
    const resolvers: Array<(value: unknown) => void> = [];
    // 模拟不理会 abort 的模型服务：请求被取消后仍然迟到返回结果。
    const completeJson = vi.fn(
      (_messages: unknown, options?: { signal?: AbortSignal }) =>
        new Promise((resolve) => {
          signals.push(options!.signal!);
          resolvers.push(resolve);
        }),
    );
    const { service, paseo } = setup({
      client: { completeJson } as PredictionClient,
    });
    const first = service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    service.invalidate("a");
    expect(signals[0]!.aborted).toBe(true);
    resolvers[0]!({ suggestion: "迟到的预测" });
    await first;
    expect(service.read("a")).toBeNull();

    const second = service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-2");
    await vi.waitFor(() => expect(signals).toHaveLength(2));
    service.setEnabled(false);
    expect(signals[1]!.aborted).toBe(true);
    resolvers[1]!({ suggestion: "迟到的预测" });
    await second;
    service.setEnabled(true);
    expect(service.read("a")).toBeNull();
  });

  it("drops predictions that repeat the last user message", async () => {
    const completeJson = vi.fn().mockResolvedValue({ suggestion: "帮我跑测试" });
    const { service, paseo } = setup({
      texts: ["帮我跑测试", "好的"],
      client: { completeJson },
    });
    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    expect(completeJson).toHaveBeenCalledTimes(1);
    expect(service.read("a")).toBeNull();
  });

  it("logs only the failure kind, once per kind, and never the conversation", async () => {
    const completeJson = vi
      .fn()
      .mockRejectedValueOnce(new ProviderFailure("http", "secret prompt echoed", 400))
      .mockRejectedValueOnce(new ProviderFailure("http", "secret prompt echoed", 400))
      .mockRejectedValueOnce(new ProviderFailure("aborted", ""))
      .mockResolvedValueOnce({ suggestion: "好" })
      .mockRejectedValueOnce(new ProviderFailure("http", "again", 400));
    const { service, paseo, log } = setup({ client: { completeJson } });
    for (let turn = 1; turn <= 5; turn += 1) {
      await service.generate(paseo, { id: "a", workspaceId: "w" }, `turn-${turn}`);
    }
    expect(log.mock.calls).toEqual([
      ["[Toolkit] 输入框预测未生成：http 400"],
      ["[Toolkit] 输入框预测未生成：http 400"],
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
  });

  it("drops a stale async result when a newer turn starts", async () => {
    let resolveFirst: ((value: unknown) => void) | undefined;
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const completeJson = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce({ suggestion: "第二轮" });
    const { service, paseo } = setup({ client: { completeJson } });
    const old = service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    await vi.waitFor(() => expect(completeJson).toHaveBeenCalledTimes(1));
    const current = service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-2");
    await current;
    resolveFirst?.({ suggestion: "上一轮" });
    await old;
    expect(service.read("a")).toMatchObject({
      text: "第二轮",
      sourceTurnId: "turn-2",
    });
  });
  it("counts generated, abstained and failed outcomes but not aborted requests", async () => {
    const completeJson = vi
      .fn()
      .mockResolvedValueOnce({ suggestion: "确认" })
      .mockResolvedValueOnce({ suggestion: null })
      .mockResolvedValueOnce({ suggestion: "x".repeat(PREDICTION_MAX_LENGTH + 1) })
      .mockRejectedValueOnce(new ProviderFailure("http", "boom", 500))
      .mockRejectedValueOnce(new ProviderFailure("aborted", ""));
    const { service, paseo, stats } = setup({ client: { completeJson } });
    for (let turn = 1; turn <= 5; turn += 1) {
      await service.generate(paseo, { id: "a", workspaceId: "w" }, `turn-${turn}`);
    }
    expect(stats.record.mock.calls).toEqual([
      ["generated"],
      ["abstained"],
      ["abstained"],
      ["failed"],
    ]);
  });

  it("counts a prediction as shown once and records why it was dismissed", async () => {
    const { service, paseo, stats } = setup();
    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    stats.record.mockClear();
    expect(service.markShown("a", "other")).toBe(false);
    expect(service.markShown("a", "turn-1")).toBe(true);
    expect(service.markShown("a", "turn-1")).toBe(false);
    expect(service.dismiss("a", "turn-1", "dismissed")).toBe(true);
    expect(service.markShown("a", "turn-1")).toBe(false);
    expect(service.dismiss("a", "turn-1", "typed")).toBe(false);
    expect(stats.record.mock.calls).toEqual([["shown"], ["dismissed"]]);

    // 旧客户端不带原因：只丢弃，不计数。
    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-2");
    stats.record.mockClear();
    expect(service.dismiss("a", "turn-2")).toBe(true);
    expect(stats.record).not.toHaveBeenCalled();
  });

  it("compares the message sent after accepting with the prediction", async () => {
    const { service, paseo, refetch, stats } = setup();
    const sentPage = (turnId: string, text: string) => ({
      ...timelinePage([]),
      entries: [
        { seqStart: 9, turnId, item: { type: "user_message", text } },
        { seqStart: 10, turnId, item: { type: "assistant_message", text: "好的" } },
      ],
    });
    const accept = async (turnId: string) => {
      await service.generate(paseo, { id: "a", workspaceId: "w" }, turnId);
      expect(service.dismiss("a", turnId, "accepted")).toBe(true);
    };

    await accept("turn-1");
    refetch.mockResolvedValueOnce(sentPage("turn-2", "帮我跑测试，顺便看下覆盖率"));
    service.onTurnStarted("a", "turn-2");
    service.onTurnEnded(paseo, "a", "turn-2");
    await vi.waitFor(() => expect(stats.record).toHaveBeenCalledWith("sentEdited"));
    expect(refetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ direction: "tail", limit: 1, wholeTurns: true }),
    );

    await accept("turn-3");
    refetch.mockResolvedValueOnce(sentPage("turn-4", "帮我跑测试"));
    service.onTurnStarted("a", "turn-4");
    service.onTurnEnded(paseo, "a", "turn-4");
    await vi.waitFor(() => expect(stats.record).toHaveBeenCalledWith("sentUnchanged"));

    // 没有接受过预测、结束的不是发送的那一轮、或接受后连续开始两轮：都不读取、不计数。
    const reads = refetch.mock.calls.length;
    stats.record.mockClear();
    service.onTurnStarted("a", "turn-5");
    service.onTurnEnded(paseo, "a", "turn-5");
    await accept("turn-6");
    service.onTurnStarted("a", "turn-7");
    service.onTurnEnded(paseo, "a", "turn-8");
    await accept("turn-9");
    service.onTurnStarted("a", "turn-10");
    service.onTurnStarted("a", "turn-11");
    service.onTurnEnded(paseo, "a", "turn-11");
    await service.dispose();
    // 后两次 accept 各自生成一次预测（每次读取一页历史），没有额外的结算读取。
    expect(refetch.mock.calls.length).toBe(reads + 2);
    expect(stats.record.mock.calls.flat().filter((key) => String(key).startsWith("sent"))).toEqual(
      [],
    );
  });

  it("主动预判针对同一轮生成带新序号的预测，替换当前预测", async () => {
    const { service, paseo } = setup();
    await service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    expect(service.dismiss("a", "turn-1", "dismissed")).toBe(true);
    await expect(service.request(paseo, { id: "a", workspaceId: "w" }, "turn-1")).resolves.toBe(
      "generated",
    );
    const first = service.read("a");
    expect(first?.sourceTurnId).toMatch(/^turn-1#manual-\d+$/);
    await service.request(paseo, { id: "a", workspaceId: "w" }, "turn-1");
    const second = service.read("a");
    expect(second?.sourceTurnId).not.toBe(first?.sourceTurnId);
    expect(service.dismiss("a", second!.sourceTurnId, "accepted")).toBe(true);
  });

  it("主动预判报告未生成的原因", async () => {
    const disabled = setup({ enabled: false });
    await expect(
      disabled.service.request(disabled.paseo, { id: "a", workspaceId: "w" }, "t"),
    ).resolves.toBe("disabled");
    const noModel = setup({ connection: { baseUrl: "", model: "", apiKey: "" } });
    await expect(
      noModel.service.request(noModel.paseo, { id: "a", workspaceId: "w" }, "t"),
    ).resolves.toBe("unconfigured");
    const abstain = setup({ client: { completeJson: vi.fn().mockResolvedValue({}) } });
    await expect(
      abstain.service.request(abstain.paseo, { id: "a", workspaceId: "w" }, "t"),
    ).resolves.toBe("abstained");
    const failing = setup({
      client: { completeJson: vi.fn().mockRejectedValue(new Error("boom")) },
    });
    await expect(
      failing.service.request(failing.paseo, { id: "a", workspaceId: "w" }, "t"),
    ).resolves.toBe("failed");
    const empty = setup({ texts: [] });
    await expect(
      empty.service.request(empty.paseo, { id: "a", workspaceId: "w" }, "t"),
    ).resolves.toBe("no-context");
  });

  it("草稿预判读取工作区历史提问并直接返回结果，不进入缓存与统计", async () => {
    const completeJson = vi.fn().mockResolvedValue({ suggestion: "跑一下单测" });
    const { service, stats } = setup({ client: { completeJson } });
    const list = vi.fn().mockResolvedValue({
      entries: [
        { agent: { id: "a1", workspaceId: "w", lastUserMessageAt: "2025-01-01T00:00:00.000Z" } },
      ],
      pageInfo: { nextCursor: null },
    });
    const refetch = vi.fn().mockResolvedValue({
      entries: [
        {
          seqStart: 1,
          timestamp: "2025-01-01T00:00:00.000Z",
          item: { type: "user_message", text: "跑一下单测" },
        },
      ],
    });
    const paseo = { agents: { list, ref: () => ({ timeline: { refetch } }) } } as never;
    await expect(service.requestDraft(paseo, "w")).resolves.toEqual({
      status: "generated",
      text: "跑一下单测",
    });
    const payload = JSON.parse(completeJson.mock.calls[0]![0][1].content) as {
      questions: Array<{ text: string }>;
    };
    expect(payload.questions.map((question) => question.text)).toEqual(["跑一下单测"]);
    expect(stats.record).not.toHaveBeenCalled();
    expect(service.read("a1")).toBeNull();
  });

  it("草稿预判报告未生成的原因", async () => {
    const emptyPaseo = {
      agents: { list: vi.fn().mockResolvedValue({ entries: [], pageInfo: {} }) },
    } as never;
    const disabled = setup({ enabled: false });
    await expect(disabled.service.requestDraft(emptyPaseo, "w")).resolves.toEqual({
      status: "disabled",
    });
    const noModel = setup({ connection: { baseUrl: "", model: "", apiKey: "" } });
    await expect(noModel.service.requestDraft(emptyPaseo, "w")).resolves.toEqual({
      status: "unconfigured",
    });
    const empty = setup();
    await expect(empty.service.requestDraft(emptyPaseo, "w")).resolves.toEqual({
      status: "no-context",
    });
  });
});
