import { describe, expect, it } from "vitest";
import { compareTerminals } from "./workspace-terminals";

const terminal = (id: string, createdAt: string | null) =>
  ({ ref: { id }, createdAt }) as Parameters<typeof compareTerminals>[0];

describe("workspace terminals", () => {
  it("按创建时间升序排列，缺失时间的旧终端排在最后，同时间按 ID 排序", () => {
    const rows = [
      terminal("legacy", null),
      terminal("b", "2026-12-27T01:00:00.000Z"),
      terminal("a", "2026-12-27T01:00:00.000Z"),
      terminal("first", "2026-12-26T01:00:00.000Z"),
    ];
    expect(rows.sort(compareTerminals).map((row) => row.ref.id)).toEqual([
      "first",
      "a",
      "b",
      "legacy",
    ]);
  });
});
