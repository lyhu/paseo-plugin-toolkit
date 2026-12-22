import { expect, it } from "vitest";
import { splitRatio } from "./bot-split";

it("拖动改变上区比例，并为上下两区保留可用空间", () => {
  expect(splitRatio(240, 600)).toBe(0.4);
  expect(splitRatio(-10, 600)).toBe(0.2);
  expect(splitRatio(700, 600)).toBe(0.8);
  expect(splitRatio(100, 160)).toBe(0.5);
});
