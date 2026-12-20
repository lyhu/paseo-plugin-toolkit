import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "web" }, View: () => null }));

const { sortSessions, topLiveState } = await import("./tree-status");
const { createLiveAgentTracker } = await import("./agent-state");

describe("tree-status", () => {
  it("按最近一次用户输入倒序排列会话，时间相同或缺失时按 id 稳定排序", () => {
    const sorted = sortSessions([
      { id: "b", activityAt: "2026-01-01T00:00:00Z" },
      { id: "c" },
      { id: "a", activityAt: "2026-01-01T00:00:00Z" },
      { id: "d", activityAt: "2026-02-01T00:00:00Z" },
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["d", "a", "b", "c"]);
  });

  it("取最高优先级状态：待确认 > 异常 > 运行中 > 启动中 > 已完成 > 空闲", () => {
    expect(topLiveState([])).toBeUndefined();
    expect(topLiveState([{ state: "idle" }, { state: "finished" }])).toBe("finished");
    expect(topLiveState([{ state: "running" }, { state: "error" }])).toBe("error");
    expect(topLiveState([{ state: "running" }, { state: "permission" }])).toBe("permission");
  });

  it("实时会话记录 Provider 与排序时间（用户输入优先，其次创建时间）", () => {
    const tracker = createLiveAgentTracker();
    tracker.upsert("h", {
      id: "1",
      workspaceId: "w",
      status: "idle",
      provider: "claude",
      createdAt: "2026-01-01T00:00:00Z",
      lastUserMessageAt: "2026-03-01T00:00:00Z",
    } as never);
    tracker.upsert("h", {
      id: "2",
      workspaceId: "w",
      status: "idle",
      createdAt: "2026-01-02T00:00:00Z",
    } as never);
    const [first, second] = tracker.forWorkspace("h", "w");
    expect(first).toMatchObject({ provider: "claude", activityAt: "2026-03-01T00:00:00Z" });
    expect(second).toMatchObject({ activityAt: "2026-01-02T00:00:00Z" });
    expect(second!.provider).toBeUndefined();
  });
});
