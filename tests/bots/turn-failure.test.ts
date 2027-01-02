import { describe, expect, it } from "vitest";
import { cutText, foldText } from "../../shared/bots/activity";
import { isProviderLimit } from "../../shared/bots/turn-failure";

describe("提供方额度与限流识别", () => {
  it.each([
    "Claude usage limit reached. Your limit will reset at 3pm.",
    "Usage limit reached",
    "Your usage limit",
    "429 Too Many Requests",
    "HTTP 429",
    "status 429",
    "Error code: 429",
    "http error 529",
    "Rate limit exceeded, retry after 20s",
    "You exceeded your current quota (insufficient_quota)",
    "Overloaded (529)",
    "529 Overloaded",
    "You've hit your limit · resets 5am",
    "本月额度已用完",
    "请求过于频繁，请稍后再试",
  ])("识别：%s", (message) => expect(isProviderLimit(message)).toBe(true));

  it.each([
    "Provider disconnected",
    "ENOENT: no such file or directory",
    "Permission denied",
    "Time limit exceeded",
    "max retries limit exceeded",
    "reached the time limit",
    "at foo (/tmp/foo.ts:429:5)",
    "took 429 ms",
    "line 529 in file",
    "",
    null,
  ])("不误判：%s", (message) => expect(isProviderLimit(message)).toBe(false));
});

describe("按字素簇截断", () => {
  it("不切断组合表情、国旗与代理对", () => {
    const family = "👨‍👩‍👧";
    expect(cutText(`ab${family}cd`, 4)).toBe("ab");
    expect(cutText(`ab${family}cd`, 2 + family.length)).toBe(`ab${family}`);
    expect(cutText("a🇨🇳b", 2)).toBe("a");
    expect(cutText("a😀", 2)).toBe("a");
    expect(cutText("short", 10)).toBe("short");
    expect(cutText("abc", 0)).toBe("");
  });

  it("foldText 截断后不留半个表情", () => {
    const folded = foldText(`${"x".repeat(8)}😀😀`, 10);
    expect(folded).toBe(`${"x".repeat(8)}…`);
    expect(folded).not.toMatch(/[\ud800-\udfff]/);
  });
});
