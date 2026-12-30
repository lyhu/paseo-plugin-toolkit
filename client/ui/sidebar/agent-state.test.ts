import { describe, expect, it } from "vitest";
import {
  bucket,
  countLiveStates,
  createLiveAgentTracker,
  isAgentBusy,
  isVisibleSidebarAgent,
  workspaceKey,
} from "./agent-state";
import { navigationFixture } from "../../project-tree/navigation-fixture";

describe("agent live state", () => {
  it("只把执行中或初始化中的会话视为忙碌，出错与已结束的会话仍可操作", () => {
    expect(isAgentBusy({ status: "running" })).toBe(true);
    expect(isAgentBusy({ status: "initializing" })).toBe(true);
    expect(isAgentBusy({ status: "idle", activeTurn: {} as never })).toBe(true);
    expect(isAgentBusy({ status: "error" })).toBe(false);
    expect(isAgentBusy({ status: "closed" })).toBe(false);
    expect(isAgentBusy({ status: "idle" })).toBe(false);
  });

  it("maps agent fields into six live state buckets", () => {
    expect(bucket({ status: "running", attentionReason: "permission" })).toBe("permission");
    expect(bucket({ status: "idle", backgroundWork: { count: 2 } })).toBe("running");
    expect(bucket({ status: "error", requiresAttention: false })).toBe("error");
    expect(bucket({ status: "initializing" })).toBe("starting");
    expect(bucket({ status: "idle", requiresAttention: true, attentionReason: "finished" })).toBe(
      "finished",
    );
    expect(bucket({ status: "idle", backgroundWork: { count: 2, runningCount: 0 } })).toBe("idle");
    expect(bucket({ status: "idle" })).toBe("idle");
  });

  it("tracks fixture agents, excludes hidden/internal/archived/system ones, and reconciles moves", () => {
    // 「closed」会话仍以标签页留在工作区，必须保留；归档、内部与后台会话才隐藏。
    expect(isVisibleSidebarAgent({ id: "c", workspaceId: "w", status: "closed" })).toBe(true);
    expect(
      isVisibleSidebarAgent({ id: "c", workspaceId: "w", status: "closed", archivedAt: "t" }),
    ).toBe(false);
    const { snapshot, sample } = navigationFixture();
    const visibleWorkspaces = new Set<string>();
    const onlineHosts = new Set(
      snapshot.hosts.filter((h) => h.status === "online").map((h) => h.serverId),
    );
    for (const catalog of Object.values(snapshot.catalogs)) {
      for (const workspace of catalog.workspaces) {
        // 排除系统项目的工作区
        if (
          workspace.serverId === sample.system.serverId &&
          workspace.projectId === sample.system.projectId
        ) {
          continue;
        }
        visibleWorkspaces.add(workspaceKey(workspace.serverId, workspace.id));
      }
    }

    const tracker = createLiveAgentTracker();
    for (const agent of sample.agents) {
      if (!onlineHosts.has(agent.hostId)) continue;
      tracker.upsert(agent.hostId, agent as never, visibleWorkspaces);
    }

    const counts = countLiveStates(tracker.agents.values());
    expect(counts).toMatchObject({
      permission: 1,
      running: 3,
      error: 1,
      idle: 3,
    });
    expect(tracker.forWorkspace("d", "w1").map((agent) => agent.title)).toEqual([
      "检查路由",
      "已关闭",
    ]);

    // 运行中移组：先撤旧工作区再计入新工作区
    tracker.upsert(
      "a",
      { id: "a3", workspaceId: "w1", title: "Moved", status: "running" },
      visibleWorkspaces,
    );
    expect(tracker.forWorkspace("a", "w3").some((a) => a.id === "a3")).toBe(false);
    expect(tracker.forWorkspace("a", "w1").some((a) => a.id === "a3")).toBe(true);

    // 离线清空该机实时状态
    tracker.clearHost("a");
    expect(tracker.forWorkspace("a", "w1")).toHaveLength(0);
    expect(tracker.forWorkspace("b", "w1").length).toBeGreaterThan(0);
  });
});
