import { expect, it, vi } from "vitest";
import { pickComposerInput } from "./composer-bridge";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

const candidate = (value: string, visible = true) => ({
  value,
  clientWidth: visible ? 500 : 0,
  clientHeight: visible ? 80 : 0,
});

it("多个面板时不能按草稿选择目标", () => {
  const archived = candidate("", false);
  const active = candidate("加个缓存");
  expect(pickComposerInput([archived, active])).toBe(active);
  expect(pickComposerInput([candidate(""), active])).toBeUndefined();
  expect(pickComposerInput([candidate("", false)])).toBeUndefined();
  expect(pickComposerInput([])).toBeUndefined();
});
