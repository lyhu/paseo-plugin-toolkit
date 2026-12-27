import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { subscribePrediction } from "./watch";

interface Subscription {
  input: unknown;
  onEvent: (event: { prediction: unknown }) => void;
  onClosed?: (closed: { error?: Error }) => void;
  release: ReturnType<typeof vi.fn>;
  reject(error: Error): void;
}

function fakeClient() {
  const subscriptions: Subscription[] = [];
  const subscribe = vi.fn(
    (
      contract: { name: string },
      input: unknown,
      onEvent: Subscription["onEvent"],
      options?: { onClosed?: Subscription["onClosed"] },
    ) => {
      expect(contract.name).toBe("composer-prediction.watch");
      let reject!: (error: Error) => void;
      const ready = new Promise<void>((_resolve, fail) => (reject = fail));
      const release = vi.fn();
      subscriptions.push({ input, onEvent, onClosed: options?.onClosed, release, reject });
      return Object.assign(release, { ready, release: vi.fn(async () => {}) });
    },
  );
  return { client: { subscribe } as never, subscribe, subscriptions };
}

const prediction = { text: "下一步", sourceTurnId: "t1", generatedAt: "now" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("forwards pushed predictions and releases on cancel", () => {
  const { client, subscriptions } = fakeClient();
  const onPrediction = vi.fn();
  const cancel = subscribePrediction(client, "a-1", onPrediction);
  expect(subscriptions[0]!.input).toEqual({ agentId: "a-1" });
  subscriptions[0]!.onEvent({ prediction });
  subscriptions[0]!.onEvent({ prediction: null });
  expect(onPrediction.mock.calls).toEqual([[prediction], [null]]);
  cancel();
  cancel();
  expect(subscriptions[0]!.release).toHaveBeenCalledOnce();
});

it("clears the prediction and resubscribes with backoff when the subscription closes", async () => {
  const { client, subscribe, subscriptions } = fakeClient();
  const onPrediction = vi.fn();
  const cancel = subscribePrediction(client, "a-1", onPrediction);
  subscriptions[0]!.onEvent({ prediction });
  subscriptions[0]!.onClosed?.({ error: new Error("plugin failed") });
  // 关闭与拒绝都报告时只重试一次。
  subscriptions[0]!.reject(new Error("refused"));
  await Promise.resolve();
  expect(onPrediction).toHaveBeenLastCalledWith(null);
  await vi.advanceTimersByTimeAsync(999);
  expect(subscribe).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(subscribe).toHaveBeenCalledTimes(2);

  subscriptions[1]!.reject(new Error("refused"));
  await vi.advanceTimersByTimeAsync(1_999);
  expect(subscribe).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(subscribe).toHaveBeenCalledTimes(3);

  // 收到事件后退避归零。
  subscriptions[2]!.onEvent({ prediction });
  subscriptions[2]!.onClosed?.({});
  await vi.advanceTimersByTimeAsync(1_000);
  expect(subscribe).toHaveBeenCalledTimes(4);
  cancel();
  expect(subscriptions[3]!.release).toHaveBeenCalledOnce();
});

it("does not resubscribe after cancel and retries when subscribe throws", async () => {
  const { client, subscribe, subscriptions } = fakeClient();
  subscribe.mockImplementationOnce(() => {
    throw new Error("not connected");
  });
  const onPrediction = vi.fn();
  const cancel = subscribePrediction(client, "a-1", onPrediction);
  expect(onPrediction).toHaveBeenCalledWith(null);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(subscribe).toHaveBeenCalledTimes(2);
  cancel();
  subscriptions[0]!.onClosed?.({ error: new Error("late") });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(subscribe).toHaveBeenCalledTimes(2);
});
