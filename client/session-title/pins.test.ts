import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@getpaseo/plugin/client", () => ({ useSettings: vi.fn() }));

import { useSettings } from "@getpaseo/plugin/client";
import { MAX_PINNED_SESSIONS } from "../../shared/session-title/contracts";
import { setPinnedSession, sortPinnedFirst, useSessionPins } from "./pins";

it("新置顶的会话放在最前，重复置顶不产生重复项，取消置顶时移除", () => {
  expect(setPinnedSession([], "a", true)).toEqual(["a"]);
  expect(setPinnedSession(["a", "b"], "c", true)).toEqual(["c", "a", "b"]);
  expect(setPinnedSession(["a", "b"], "b", true)).toEqual(["b", "a"]);
  expect(setPinnedSession(["a", "b"], "a", false)).toEqual(["b"]);
  expect(setPinnedSession(["a"], "z", false)).toEqual(["a"]);
});

it("超出上限时丢弃最早置顶的会话", () => {
  const pins = Array.from({ length: MAX_PINNED_SESSIONS }, (_, index) => `s${index}`);
  const next = setPinnedSession(pins, "new", true);
  expect(next).toHaveLength(MAX_PINNED_SESSIONS);
  expect(next[0]).toBe("new");
  expect(next).not.toContain(`s${MAX_PINNED_SESSIONS - 1}`);
});

it("置顶会话按置顶顺序排在最前，其余保持原顺序，忽略不在列表中的置顶", () => {
  const sessions = ["a", "b", "c", "d"].map((id) => ({ id }));
  expect(sortPinnedFirst(sessions, []).map(({ id }) => id)).toEqual(["a", "b", "c", "d"]);
  expect(sortPinnedFirst(sessions, ["c", "gone", "a"]).map(({ id }) => id)).toEqual([
    "c",
    "a",
    "b",
    "d",
  ]);
});

type Pins = ReturnType<typeof useSessionPins>;

function mockSettings(input: { save: () => Promise<boolean>; reload: () => Promise<void> }) {
  vi.mocked(useSettings).mockReturnValue({
    status: "ready",
    revision: 1,
    values: { agentIds: ["a"] },
    saving: false,
    save: vi.fn(input.save),
    reload: vi.fn(input.reload),
  } as unknown as ReturnType<typeof useSettings>);
}

async function renderPins(): Promise<{ current: () => Pins; tree: ReactTestRenderer }> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let latest!: Pins;
  function Probe() {
    latest = useSessionPins();
    return null;
  }
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(Probe));
  });
  return { current: () => latest, tree };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("save 意外抛错时解除忙碌状态、标记失败并重新加载，且可以再次切换", async () => {
  mockSettings({
    save: () => Promise.reject(new Error("boom")),
    reload: () => Promise.reject(new Error("reload failed")),
  });
  const { current, tree } = await renderPins();
  expect(current().busy).toBe(false);

  await act(async () => {
    await current().setPinned("b", true);
  });

  const settings = vi.mocked(useSettings).mock.results.at(-1)!.value as {
    save: ReturnType<typeof vi.fn>;
    reload: ReturnType<typeof vi.fn>;
  };
  expect(settings.save).toHaveBeenCalledWith({ agentIds: ["b", "a"] }, 1);
  expect(settings.reload).toHaveBeenCalledTimes(1);
  expect(current().busy).toBe(false);
  expect(current().failed).toBe(true);
  expect(current().pins).toEqual(["a"]);

  await act(async () => {
    await current().setPinned("c", true);
  });
  expect(settings.save).toHaveBeenCalledTimes(2);
  tree.unmount();
});

it("save 返回 false 时同样回到已保存状态并标记失败", async () => {
  mockSettings({ save: async () => false, reload: async () => undefined });
  const { current, tree } = await renderPins();

  await act(async () => {
    await current().setPinned("a", false);
  });

  expect(current().busy).toBe(false);
  expect(current().failed).toBe(true);
  expect(current().pins).toEqual(["a"]);
  tree.unmount();
});

it("保存成功时不标记失败也不重新加载", async () => {
  mockSettings({ save: async () => true, reload: async () => undefined });
  const { current, tree } = await renderPins();

  await act(async () => {
    await current().setPinned("b", true);
  });

  const settings = vi.mocked(useSettings).mock.results.at(-1)!.value as {
    reload: ReturnType<typeof vi.fn>;
  };
  expect(settings.reload).not.toHaveBeenCalled();
  expect(current().busy).toBe(false);
  expect(current().failed).toBe(false);
  tree.unmount();
});
