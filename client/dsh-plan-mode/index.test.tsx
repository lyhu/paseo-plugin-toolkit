import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import type { JsonValue } from "@getpaseo/protocol/agent-types";
import type { PluginComposer } from "@getpaseo/plugin/client";
import { DSH_PLAN_MODE_DEFAULT_APPLIED, DSH_PLAN_MODE_OPTION } from "../../shared/dsh-plan-mode";
import {
  DshPlanModeDefaultOff,
  registerDshPlanModeDefaultOff,
  shouldDefaultDshPlanModeOff,
} from "./index";

const state = vi.hoisted(() => ({ composer: undefined as unknown as PluginComposer }));
vi.mock("@getpaseo/plugin/client", () => ({ useComposer: () => state.composer }));

function makeComposer(input: {
  context?: PluginComposer["context"];
  options?: Record<string, JsonValue>;
  metadata?: Record<string, JsonValue>;
}): PluginComposer {
  return {
    context: input.context ?? "draft",
    prompt: "",
    attachments: [],
    agent: {
      provider: "dsh-pi",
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

it("草稿里被记住的 planMode 开启时，先打标记再改回 false", async () => {
  const composer = makeComposer({ options: { [DSH_PLAN_MODE_OPTION]: true } });
  const tree = await renderComposer(composer);

  expect(composer.setMetadata).toHaveBeenCalledWith({ [DSH_PLAN_MODE_DEFAULT_APPLIED]: true });
  expect(composer.setOptions).toHaveBeenCalledWith({ [DSH_PLAN_MODE_OPTION]: false });
  expect(vi.mocked(composer.setMetadata).mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(composer.setOptions).mock.invocationCallOrder[0]!,
  );
  await act(async () => tree.unmount());
});

it("标记过的草稿不再干预，用户手动打开 Plan mode 仍然有效", async () => {
  const composer = makeComposer({
    options: { [DSH_PLAN_MODE_OPTION]: true },
    metadata: { [DSH_PLAN_MODE_DEFAULT_APPLIED]: true },
  });
  const tree = await renderComposer(composer);

  expect(composer.setMetadata).not.toHaveBeenCalled();
  expect(composer.setOptions).not.toHaveBeenCalled();
  expect(shouldDefaultDshPlanModeOff(composer)).toBe(false);
  await act(async () => tree.unmount());
});

it("运行中 Agent 与未开启 / 非 DSH 的草稿都不碰", async () => {
  expect(
    shouldDefaultDshPlanModeOff(
      makeComposer({ context: "agent", options: { [DSH_PLAN_MODE_OPTION]: true } }),
    ),
  ).toBe(false);
  expect(
    shouldDefaultDshPlanModeOff(makeComposer({ options: { [DSH_PLAN_MODE_OPTION]: false } })),
  ).toBe(false);
  expect(shouldDefaultDshPlanModeOff(makeComposer({ options: {} }))).toBe(false);
  expect(shouldDefaultDshPlanModeOff(makeComposer({ options: { planMode: "true" } }))).toBe(false);
  expect(
    shouldDefaultDshPlanModeOff(
      makeComposer({ context: "new-workspace", options: { [DSH_PLAN_MODE_OPTION]: true } }),
    ),
  ).toBe(true);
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
