import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import type { JsonValue } from "@getpaseo/protocol/agent-types";
import type { PluginComposer } from "@getpaseo/plugin/client";
import {
  DSH_PLAN_MODE_DEFAULT_APPLIED,
  DSH_PLAN_MODE_OPTION,
} from "../../shared/dsh-plan-mode/constants";
import {
  DshPlanModeDefaultOff,
  dshPlanModeDefaultAction,
  isDshProvider,
  registerDshPlanModeDefaultOff,
} from "./index";

const state = vi.hoisted(() => ({ composer: undefined as unknown as PluginComposer }));
vi.mock("@getpaseo/plugin/client", () => ({ useComposer: () => state.composer }));

function makeComposer(input: {
  context?: PluginComposer["context"];
  provider?: string | null;
  options?: Record<string, JsonValue>;
  metadata?: Record<string, JsonValue>;
}): PluginComposer {
  return {
    context: input.context ?? "draft",
    prompt: "",
    attachments: [],
    agent: {
      provider: input.provider === undefined ? "dsh-pi" : input.provider,
      model: null,
      mode: null,
      thinking: null,
      options: input.options ?? {},
      metadata: input.metadata ?? {},
    },
    setPrompt: vi.fn(),
    insertText: vi.fn(),
    focus: vi.fn(async () => undefined),
    addAttachment: vi.fn(),
    removeAttachment: vi.fn(),
    setProvider: vi.fn(async () => undefined),
    setModel: vi.fn(async () => undefined),
    setMode: vi.fn(async () => undefined),
    setThinking: vi.fn(async () => undefined),
    setOptions: vi.fn(async () => undefined),
    setMetadata: vi.fn(async () => undefined),
  };
}

async function renderComposer(composer: PluginComposer): Promise<ReactTestRenderer> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.composer = composer;
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<DshPlanModeDefaultOff />);
  });
  return tree;
}

afterEach(() => vi.clearAllMocks());

it("草稿里被记住的 planMode 开启时，先改回 false 再记下已处理的 provider", async () => {
  const composer = makeComposer({ options: { [DSH_PLAN_MODE_OPTION]: true } });
  const tree = await renderComposer(composer);

  expect(composer.setOptions).toHaveBeenCalledWith({ [DSH_PLAN_MODE_OPTION]: false });
  expect(composer.setMetadata).toHaveBeenCalledWith({ [DSH_PLAN_MODE_DEFAULT_APPLIED]: "dsh-pi" });
  expect(vi.mocked(composer.setOptions).mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(composer.setMetadata).mock.invocationCallOrder[0]!,
  );
  await act(async () => tree.unmount());
});

it("planMode 本就关闭时只记标记，之后用户手动打开不会被改回", async () => {
  const composer = makeComposer({ options: { [DSH_PLAN_MODE_OPTION]: false } });
  const tree = await renderComposer(composer);
  expect(composer.setOptions).not.toHaveBeenCalled();
  expect(composer.setMetadata).toHaveBeenCalledWith({ [DSH_PLAN_MODE_DEFAULT_APPLIED]: "dsh-pi" });

  // 宿主写入标记后，用户手动打开 Plan mode，输入框收到新快照。
  const opened = makeComposer({
    options: { [DSH_PLAN_MODE_OPTION]: true },
    metadata: { [DSH_PLAN_MODE_DEFAULT_APPLIED]: "dsh-pi" },
  });
  state.composer = opened;
  await act(async () => tree.update(<DshPlanModeDefaultOff />));
  expect(opened.setOptions).not.toHaveBeenCalled();
  expect(opened.setMetadata).not.toHaveBeenCalled();
  await act(async () => tree.unmount());
});

it("标记写入前的快照更新不会重复写入", async () => {
  let finish!: () => void;
  const composer = makeComposer({ options: { [DSH_PLAN_MODE_OPTION]: false } });
  vi.mocked(composer.setMetadata).mockImplementation(
    () => new Promise<void>((resolve) => (finish = resolve)),
  );
  const tree = await renderComposer(composer);
  const next = { ...composer, prompt: "typing" } as PluginComposer;
  state.composer = next;
  await act(async () => tree.update(<DshPlanModeDefaultOff />));
  expect(composer.setMetadata).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  await act(async () => tree.unmount());
});

it("写入失败后允许在下一次快照更新时重试", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const composer = makeComposer({ options: { [DSH_PLAN_MODE_OPTION]: true } });
  vi.mocked(composer.setOptions).mockRejectedValueOnce(new Error("offline"));
  const tree = await renderComposer(composer);
  expect(warn).toHaveBeenCalled();
  expect(composer.setMetadata).not.toHaveBeenCalled();

  state.composer = { ...composer } as PluginComposer;
  await act(async () => tree.update(<DshPlanModeDefaultOff />));
  expect(composer.setOptions).toHaveBeenCalledTimes(2);
  expect(composer.setMetadata).toHaveBeenCalledWith({ [DSH_PLAN_MODE_DEFAULT_APPLIED]: "dsh-pi" });
  warn.mockRestore();
  await act(async () => tree.unmount());
});

it("已为当前 provider 标记过（含早期的 true 标记）的草稿不再干预", async () => {
  for (const marker of ["dsh-pi", true] as const) {
    const composer = makeComposer({
      options: { [DSH_PLAN_MODE_OPTION]: true },
      metadata: { [DSH_PLAN_MODE_DEFAULT_APPLIED]: marker },
    });
    const tree = await renderComposer(composer);
    expect(composer.setMetadata).not.toHaveBeenCalled();
    expect(composer.setOptions).not.toHaveBeenCalled();
    expect(dshPlanModeDefaultAction(composer)).toBe("none");
    await act(async () => tree.unmount());
  }
});

it("切换到另一个 DSH provider 时重新判断一次", () => {
  expect(
    dshPlanModeDefaultAction(
      makeComposer({
        provider: "paseo-dsh-direct",
        options: { [DSH_PLAN_MODE_OPTION]: true },
        metadata: { [DSH_PLAN_MODE_DEFAULT_APPLIED]: "dsh-pi" },
      }),
    ),
  ).toBe("turn-off");
});

it("运行中 Agent、非 DSH provider 与非布尔 planMode 都不改选项", () => {
  expect(
    dshPlanModeDefaultAction(
      makeComposer({ context: "agent", options: { [DSH_PLAN_MODE_OPTION]: true } }),
    ),
  ).toBe("none");
  for (const provider of ["claude", "codex", "dashboard", null]) {
    expect(
      dshPlanModeDefaultAction(
        makeComposer({ provider, options: { [DSH_PLAN_MODE_OPTION]: true } }),
      ),
    ).toBe("none");
  }
  expect(dshPlanModeDefaultAction(makeComposer({ options: {} }))).toBe("mark");
  expect(dshPlanModeDefaultAction(makeComposer({ options: { planMode: "true" } }))).toBe("mark");
  expect(
    dshPlanModeDefaultAction(
      makeComposer({ context: "new-workspace", options: { [DSH_PLAN_MODE_OPTION]: true } }),
    ),
  ).toBe("turn-off");
});

it("识别 provider ID 中独立的 dsh 片段", () => {
  expect(isDshProvider("dsh-pi")).toBe(true);
  expect(isDshProvider("paseo-dsh-direct")).toBe(true);
  expect(isDshProvider("DSH")).toBe(true);
  expect(isDshProvider("dashboard")).toBe(false);
  expect(isDshProvider("dshx")).toBe(false);
  expect(isDshProvider(undefined)).toBe(false);
});

it("注册为不渲染 UI 的 composer item，并返回清理函数", () => {
  const remove = vi.fn();
  const addComposerItem = vi.fn(() => remove);
  const dispose = registerDshPlanModeDefaultOff({ addComposerItem } as never);

  expect(addComposerItem).toHaveBeenCalledWith({
    id: "dsh-plan-mode-default-off",
    Component: DshPlanModeDefaultOff,
  });
  dispose();
  expect(remove).toHaveBeenCalledOnce();
});
