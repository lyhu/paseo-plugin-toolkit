import { describe, expect, it } from "vitest";
import {
  asRecord,
  compactText,
  fieldArray,
  fieldBoolean,
  fieldNumber,
  fieldRawString,
  fieldString,
  parseEmbeddedJson,
  scalarText,
  stableKey,
  stringValue,
  toolLeaf,
} from "./json-helpers";

describe("shared/compact/json-helpers", () => {
  it("handles record and field extractors safely", () => {
    expect(asRecord(null)).toBeNull();
    expect(asRecord([])).toBeNull();
    const record = asRecord({ a: "  ", b: "ok", n: 3, flag: false, list: [1, 2] });
    expect(stringValue(record?.a)).toBeUndefined();
    expect(stringValue(record?.a, { trim: false })).toBe("  ");
    expect(fieldString(record, "a", "b")).toBe("ok");
    expect(fieldRawString(record, "a", "b")).toBe("  ");
    expect(fieldNumber(record, "n")).toBe(3);
    expect(fieldBoolean(record, "flag")).toBe(false);
    expect(fieldArray(record, "list")).toEqual([1, 2]);
  });

  it("formats scalars, stable keys, tool leaves, and compact text", () => {
    expect(scalarText(undefined)).toBe("—");
    expect(scalarText(true)).toBe("Yes");
    expect(scalarText(false)).toBe("No");
    expect(stableKey({ id: 42 }, "item")).toBe("item-42");
    expect(toolLeaf("mcp__github__search_code")).toBe("search_code");
    expect(compactText("  hello   world  ", 10)).toBe("hello wor…");
  });

  it("parses embedded JSON with length and attempt guards", () => {
    expect(parseEmbeddedJson('prefix {"ok":true}')).toEqual({ ok: true });
    expect(parseEmbeddedJson("x".repeat(300_000) + '{"ok":true}')).toBeUndefined();
    expect(parseEmbeddedJson("{not} {valid} " + '{"ok":true}', { maxAttempts: 1 })).toBeUndefined();
    expect(parseEmbeddedJson("{not} {valid} " + '{"ok":true}', { maxAttempts: 4 })).toEqual({
      ok: true,
    });
  });
});
