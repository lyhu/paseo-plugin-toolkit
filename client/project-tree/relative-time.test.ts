import { describe, expect, it } from "vitest";
import { latestTime, shortAge } from "./relative-time";

describe("shortAge", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");

  it("按分钟、小时、天输出简短相对时间", () => {
    expect(shortAge("2026-12-23T11:59:30Z", now)).toBe("now");
    expect(shortAge("2026-12-23T11:57:00Z", now)).toBe("3m");
    expect(shortAge("2026-12-23T08:30:00Z", now)).toBe("3h");
    expect(shortAge("2026-12-20T11:00:00Z", now)).toBe("3d");
    expect(shortAge("2025-12-23T12:00:00Z", now)).toBe("365d");
  });

  it("缺失、无效或未来的时间分别返回空与 now", () => {
    expect(shortAge(undefined, now)).toBeUndefined();
    expect(shortAge(null, now)).toBeUndefined();
    expect(shortAge("not a date", now)).toBeUndefined();
    expect(shortAge("2026-12-23T12:05:00Z", now)).toBe("now");
  });
});

describe("latestTime", () => {
  it("返回最晚的有效时间并忽略缺失值", () => {
    expect(
      latestTime([undefined, "2026-01-02T00:00:00Z", "bad", null, "2026-03-01T00:00:00Z"]),
    ).toBe("2026-03-01T00:00:00Z");
    expect(latestTime([undefined, null, "bad"])).toBeUndefined();
    expect(latestTime([])).toBeUndefined();
  });
});
