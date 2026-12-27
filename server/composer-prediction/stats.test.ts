import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifySentDraft, createPredictionStats } from "./stats";

const dirs: string[] = [];
function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), "prediction-stats-"));
  dirs.push(dir);
  return join(dir, "toolkit", "composer-prediction-stats.json");
}

afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const at = (iso: string) => () => new Date(iso);

describe("prediction stats", () => {
  it("counts in memory, flushes after a delay and merges with what is on disk", () => {
    vi.useFakeTimers();
    const filename = tempFile();
    const stats = createPredictionStats({
      filename,
      now: at("2026-12-27T00:00:00.000Z"),
      flushDelayMs: 1000,
    });
    stats.record("shown");
    stats.record("shown");
    stats.record("accepted");
    expect(stats.read()).toMatchObject({ shown: 2, accepted: 1, generated: 0 });
    expect(() => statSync(filename)).toThrow();
    vi.advanceTimersByTime(1000);
    const saved = JSON.parse(readFileSync(filename, "utf8"));
    expect(saved).toMatchObject({ shown: 2, accepted: 1, since: "2026-12-27T00:00:00.000Z" });
    expect(statSync(filename).mode & 0o777).toBe(0o600);

    // 另一个实例（如插件重载后）在已有计数上累加。
    const reloaded = createPredictionStats({ filename, now: at("2026-12-28T00:00:00.000Z") });
    reloaded.record("shown");
    reloaded.dispose();
    expect(reloaded.read()).toMatchObject({
      shown: 3,
      accepted: 1,
      since: "2026-12-27T00:00:00.000Z",
    });
  });

  it("never stores conversation text", () => {
    const filename = tempFile();
    const stats = createPredictionStats({ filename });
    for (const key of ["generated", "sentEdited", "typed"] as const) stats.record(key);
    stats.flush();
    expect(Object.keys(JSON.parse(readFileSync(filename, "utf8"))).sort()).toEqual(
      [
        "revision",
        "since",
        "generated",
        "abstained",
        "failed",
        "shown",
        "accepted",
        "dismissed",
        "typed",
        "sentUnchanged",
        "sentEdited",
        "sentReplaced",
      ].sort(),
    );
  });

  it("resets counters and pending counts, and recovers a corrupted file", () => {
    const filename = tempFile();
    const stats = createPredictionStats({ filename, now: at("2026-12-27T00:00:00.000Z") });
    stats.record("generated");
    stats.flush();
    stats.record("generated");
    const fresh = stats.reset();
    expect(fresh).toMatchObject({ generated: 0, since: "2026-12-27T00:00:00.000Z" });
    stats.flush();
    expect(stats.read().generated).toBe(0);

    writeFileSync(filename, "{broken");
    expect(stats.read().generated).toBe(0);
    expect(stats.reset().generated).toBe(0);
    stats.record("shown");
    stats.flush();
    expect(stats.read().shown).toBe(1);
  });

  it("warns once and keeps counting when the file cannot be written", () => {
    const filename = tempFile();
    const log = vi.fn();
    const stats = createPredictionStats({ filename, log });
    // 目标目录位置被一个普通文件占用，写盘必然失败。
    writeFileSync(join(filename, ".."), "not a directory");
    stats.record("shown");
    stats.flush();
    stats.record("shown");
    stats.flush();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).toContain("[Toolkit] 输入框预测统计写入失败");
    expect(stats.read().shown).toBe(2);
  });
});

describe("classifySentDraft", () => {
  it.each([
    ["继续做第 3 轮", "继续做第 3 轮", "sentUnchanged"],
    ["Push it", " push  IT ", "sentUnchanged"],
    ["可以，按方案实现", "可以，按方案实现，另外把图标间距缩小一点", "sentEdited"],
    ["修复 P1 和两个 P2", "直接修复 P1 和两个 P2，P3 也要搞", "sentEdited"],
    ["不用拆，直接推送", "把两次提交 squash 一下", "sentReplaced"],
    ["确认", "好", "sentReplaced"],
  ] as const)("%s → %s", (accepted, sent, expected) => {
    expect(classifySentDraft(accepted, sent)).toBe(expected);
  });
});
