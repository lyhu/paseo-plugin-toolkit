import { expect, it } from "vitest";
import { isSameTitle, normalizeGeneratedTitle, validManualTitle, validTitle } from "./title";

it.each([
  "\u200b",
  "\u0000",
  "\u202eabc",
  "a\u2028b",
  "a\nb",
  "a\rb",
  "👌",
  "!!!",
  "未命名会话",
  "Untitled",
  "New Chat",
  "啊啊啊啊",
])("rejects unsafe or generic title %#", (title) => {
  expect(validTitle(title, 30)).toBe(false);
});
it.each(["C++", "OAuth 2.0", "Node.js", "新会话创建失败", "会员👨‍👩‍👧‍👦e\u0301"])(
  "preserves meaningful title %s",
  (title) => {
    const normalized = normalizeGeneratedTitle(" **标题：“" + title + "”** ");
    expect(normalized).toBe(title);
    expect(normalizeGeneratedTitle(normalized)).toBe(title);
    expect(validTitle(normalized, 30)).toBe(true);
  },
);
it.each([1, 3, 30, 100])("checks configured limit %i", (limit) => {
  const value = "AB".repeat(50).slice(0, limit);
  expect(validTitle(value, limit)).toBe(true);
  expect(validTitle(value + "X", limit)).toBe(false);
});
it("keeps manual text and comparison rules separate", () => {
  expect(validManualTitle("好")).toBe(true);
  expect(validManualTitle("a".repeat(201))).toBe(false);
  expect(validManualTitle("a\u0000b")).toBe(false);
  expect(isSameTitle("  Café   C++", "Cafe\u0301 C++")).toBe(true);
  expect(isSameTitle("API", "api")).toBe(false);
});
