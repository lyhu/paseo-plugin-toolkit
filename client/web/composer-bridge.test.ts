import { expect, it, vi } from "vitest";
import { pickComposerInput } from "./composer-bridge";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

const candidate = (value: string, visible = true) => ({
  value,
  clientWidth: visible ? 500 : 0,
  clientHeight: visible ? 80 : 0,
});

it("prefers the filled composer over a mounted empty one", () => {
  const archived = candidate("", false);
  const active = candidate("加个缓存");
  expect(pickComposerInput([archived, active])).toBe(active);
  expect(pickComposerInput([candidate(""), candidate("  ")])).toMatchObject({ value: "" });
  expect(pickComposerInput([candidate("", false)])).toBeUndefined();
  expect(pickComposerInput([])).toBeUndefined();
});
