import { describe, expect, it, vi } from "vitest";
import type { ModelConnection } from "../../shared/models/contracts";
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
      item: { type: index % 2 === 0 ? "user_message" : "assistant_message", text },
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
  const client: PredictionClient = options.client ?? { completeJson: fallbackComplete };
  const service = createComposerPredictionService({
    models: { resolve } as never,
    readFeatures,
    client: () => client,
    now: () => new Date("2025-01-02T03:04:05.000Z"),
  });
  return { service, paseo: paseo as never, refetch, resolve, readFeatures, client };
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
      expect.objectContaining({ direction: "tail", projection: "canonical", limit: 100 }),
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
    expect(options).toMatchObject({ maxTokens: 512, temperature: 0.4 });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect("tools" in options).toBe(false);
  });

  it("does not call the model when the feature is disabled or no model is configured", async () => {
    const disabledComplete = vi.fn();
    const disabled = setup({ enabled: false, client: { completeJson: disabledComplete } });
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
    await expect(
      service.generate(paseo, { id: "a", workspaceId: "w" }, "turn-1"),
    ).resolves.toBeUndefined();
    expect(service.read("a")).toBeNull();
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
    expect(service.read("a")).toMatchObject({ text: "第二轮", sourceTurnId: "turn-2" });
  });
});
