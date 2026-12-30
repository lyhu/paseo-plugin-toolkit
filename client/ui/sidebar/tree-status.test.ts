import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "web" }, View: () => null }));

const { topLiveState } = await import("./tree-status");
const { sortSessions, sortWorkspaces } = await import("../../project-tree/navigation-sort");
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

  it("会话与工作区支持最近活动正/倒序与名称排序，并保持稳定", () => {
    const sessions = [
      { id: "1", title: "beta", activityAt: "2026-01-02T00:00:00Z" },
      { id: "2", title: "Alpha 10", activityAt: "2026-01-01T00:00:00Z" },
      { id: "3", title: "alpha 9" },
    ];
    expect(sortSessions(sessions, "recent-asc").map((s) => s.id)).toEqual(["3", "2", "1"]);
    expect(sortSessions(sessions, "name-asc").map((s) => s.id)).toEqual(["3", "2", "1"]);
    expect(sortSessions(sessions, "name-desc").map((s) => s.id)).toEqual(["1", "2", "3"]);
    const ws = (name: string, lastActivityAt?: string) =>
      ({ serverId: "h", projectId: "p", id: name, name, cwd: "/", lastActivityAt }) as const;
    const list = [ws("b"), ws("a", "2026-01-01T00:00:00Z"), ws("c")];
    expect(sortWorkspaces(list).map((w) => w.name)).toEqual(["a", "b", "c"]);
    expect(sortWorkspaces(list, "name-desc").map((w) => w.name)).toEqual(["c", "b", "a"]);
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
