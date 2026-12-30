import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatViewSettings } from "../../shared/settings/plugin";
import { createFeatureController, createSerialQueue } from "./feature-controller";

const compactState = vi.hoisted(() => ({
  apply: vi.fn(),
  dispose: vi.fn(),
}));
const stickyState = vi.hoisted(() => ({
  setEnabled: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("../compact/register", () => ({
  createCompactActivity: () => compactState,
}));
vi.mock("../chat-view/sticky", () => ({
  createStickyDomain: () => ({
    settingKey: "stickyEnabled",
    setEnabled: stickyState.setEnabled,
    dispose: stickyState.dispose,
  }),
}));
vi.mock("../prompt-enhancement", () => ({
  createEnhanceDomain: () => ({
    settingKey: "enhanceEnabled",
    setEnabled: vi.fn(),
    dispose: vi.fn(),
  }),
}));
vi.mock("../chat-view/readonly", () => ({
  createReadonlyDomain: () => ({
    settingKey: "readonlyMessagesEnabled",
    setEnabled: vi.fn(),
    dispose: vi.fn(),
  }),
}));

const defaults = chatViewSettings.schema.parse({});
const ready = (values = defaults) => ({ status: "ready", revision: "1", values });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

it("60s 轮询返回字段完全相同的新对象时不重复 fan-out", async () => {
  const rpc = vi
    .fn(async () => ready({ ...defaults }))
    .mockResolvedValueOnce(ready({ ...defaults }))
    .mockResolvedValueOnce(ready({ ...defaults }))
    .mockResolvedValueOnce(ready({ ...defaults, stickyEnabled: false }));
  const onSettingsChange = vi.fn();
  const controller = createFeatureController({ rpc } as never, onSettingsChange);

  await Promise.resolve();
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(onSettingsChange).toHaveBeenCalledTimes(1);
  expect(compactState.apply).toHaveBeenCalledTimes(1);
  expect(stickyState.setEnabled).toHaveBeenCalledTimes(1);

  // 第二次轮询返回内容相同的新引用对象：不得再次 fan-out
  await vi.advanceTimersByTimeAsync(60_000);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(onSettingsChange).toHaveBeenCalledTimes(1);
  expect(compactState.apply).toHaveBeenCalledTimes(1);
  expect(stickyState.setEnabled).toHaveBeenCalledTimes(1);

  // 第三次轮询字段发生变化：触发一次新的 fan-out
  await vi.advanceTimersByTimeAsync(60_000);
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(onSettingsChange).toHaveBeenCalledTimes(2);
  expect(stickyState.setEnabled).toHaveBeenLastCalledWith(false);

  controller.cleanup();
});

it("显式 apply 传入相同值时不重复 fan-out，但仍压制在途的旧轮询结果", async () => {
  let resolveInitial!: (value: ReturnType<typeof ready>) => void;
  const rpc = vi.fn(
    () =>
      new Promise<ReturnType<typeof ready>>((resolve) => {
        resolveInitial = resolve;
      }),
  );
  const onSettingsChange = vi.fn();
  const controller = createFeatureController({ rpc } as never, onSettingsChange);

  controller.apply({ ...defaults });
  controller.apply({ ...defaults });
  expect(onSettingsChange).toHaveBeenCalledTimes(1);

  // 旧的在途读结果带回了不同字段，但 generation 已推进，不得覆盖
  resolveInitial(ready({ ...defaults, stickyEnabled: false }));
  await Promise.resolve();
  expect(onSettingsChange).toHaveBeenCalledTimes(1);
  expect(stickyState.setEnabled).toHaveBeenLastCalledWith(true);

  controller.cleanup();
});

it("createSerialQueue 严格串行化异步任务并隔离单次异常", async () => {
  const queue = createSerialQueue();
  const order: string[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  queue.enqueue(async () => {
    order.push("1-start");
    await firstGate;
    order.push("1-end");
  });
  queue.enqueue(() => {
    order.push("2-throw");
    throw new Error("boom");
  });
  queue.enqueue(async () => {
    order.push("3-start");
    await Promise.resolve();
    order.push("3-end");
  });

  expect(order).toEqual(["1-start"]);
  releaseFirst();
  await queue.flush();
  expect(order).toEqual(["1-start", "1-end", "2-throw", "3-start", "3-end"]);
  expect(errorSpy).toHaveBeenCalledOnce();
  errorSpy.mockRestore();
});

it("启动时设置无效则按默认值运行，之后读到的有效设置正常覆盖", async () => {
  const changed = { ...defaults, stickyEnabled: !defaults.stickyEnabled };
  const rpc = vi
    .fn(async () => ready(changed))
    .mockResolvedValueOnce({ status: "invalid", revision: "1", error: "bad" } as never);
  const onSettingsChange = vi.fn();
  const controller = createFeatureController({ rpc } as never, onSettingsChange);

  await Promise.resolve();
  expect(onSettingsChange).toHaveBeenCalledTimes(1);
  expect(onSettingsChange).toHaveBeenLastCalledWith(defaults);

  await vi.advanceTimersByTimeAsync(60_000);
  expect(onSettingsChange).toHaveBeenCalledTimes(2);
  expect(stickyState.setEnabled).toHaveBeenLastCalledWith(changed.stickyEnabled);
  controller.cleanup();
});
