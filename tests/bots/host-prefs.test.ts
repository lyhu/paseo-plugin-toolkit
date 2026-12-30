import { expect, it, vi } from "vitest";
import { readHostContentWidth } from "../../client/platform/paseo/host-prefs";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
vi.mock("../../client/platform/web", () => ({ readWebStorage: () => null }));

it.each([
  [null, 820],
  ["{", 820],
  ['{"contentWidth":"default"}', 820],
  ['{"contentWidth":"wide"}', 1200],
  ['{"contentWidth":"full","contentMaxWidth":820}', undefined],
  ['{"contentMaxWidth":950}', 950],
  ['{"contentWidth":"4500"}', 4000],
] as const)("matches the host's composer width for %s", (settings, expected) => {
  expect(readHostContentWidth(settings, 820)).toBe(expected);
});
