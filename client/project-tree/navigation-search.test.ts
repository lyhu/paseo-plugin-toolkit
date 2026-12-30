import { describe, expect, it } from "vitest";
import { browse } from "./navigation";
import { createLiveAgentTracker, workspaceKey } from "../ui/sidebar/agent-state";
import { clearFilters, searchNavigation, type SearchInput } from "./navigation-search";
import { navigationFixture } from "./navigation-fixture";

function buildSearchInput(): SearchInput {
  const { snapshot, projects, prefs, sample } = navigationFixture();
  const directory = browse(snapshot, projects, prefs, "project");
  const onlineHosts = new Set(
    snapshot.hosts.filter((h) => h.status === "online").map((h) => h.serverId),
  );
  const visibleWorkspaces = new Set<string>();
  for (const catalog of Object.values(snapshot.catalogs)) {
    for (const ws of catalog.workspaces) {
      if (ws.serverId === sample.system.serverId && ws.projectId === sample.system.projectId) {
        continue;
      }
      visibleWorkspaces.add(workspaceKey(ws.serverId, ws.id));
    }
  }
  const tracker = createLiveAgentTracker();
  for (const agent of sample.agents) {
    if (!onlineHosts.has(agent.hostId)) continue;
    tracker.upsert(agent.hostId, agent as never, visibleWorkspaces);
  }
  return {
    directory,
    snapshot,
    preferences: prefs,
    agents: tracker.agents,
    readyHosts: onlineHosts,
  };
}

describe("navigation local search", () => {
  it("matches fullwidth text, counts deduplicated agents, and handles empty projects and branches", () => {
    const input = buildSearchInput();
    const find = (text: string) => searchNavigation(input, { ...clearFilters(), text });

    expect(
      find("ＴＯＭ 170")
        .hits.map((r) => r.id)
        .sort(),
    ).toEqual(["w1", "w2"]);
    expect(find("tom").counts).toMatchObject({ permission: 1, running: 2, error: 0, idle: 2 });
    expect(find("申请 文档").hits).toEqual([]);
    expect(find("blank").hits[0]).toMatchObject({ kind: "project", hostId: "b", id: "empty" });
    expect(find("feat/nav").hits[0]).toMatchObject({ kind: "workspace", hostId: "a", id: "w3" });
  });

  it("supports agent title search, state filter, group filter and multi-host union", () => {
    const input = buildSearchInput();

    // 仅 Agent 标题命中时返回会话
    const byTitle = searchNavigation(input, { ...clearFilters(), text: "验证发布包" });
    expect(byTitle.hits).toEqual([
      { kind: "agent", hostId: "b", id: "1", projectKey: JSON.stringify(["b", "p"]) },
    ]);

    // 点击状态直接返回会话
    const running = searchNavigation(input, { ...clearFilters(), states: ["running"] });
    expect(running.hits).toHaveLength(3);
    expect(running.hits.every((h) => h.kind === "agent")).toBe(true);

    // 状态多选取并集，Provider 只保留对应会话，「无 Agent」可与状态组合
    const multi = searchNavigation(input, { ...clearFilters(), states: ["running", "permission"] });
    expect(multi.hits).toHaveLength(4);
    const codex = searchNavigation(input, { ...clearFilters(), providers: ["codex"] });
    expect(codex.hits).toEqual([
      { kind: "agent", hostId: "b", id: "1", projectKey: JSON.stringify(["b", "p"]) },
    ]);
    const none = searchNavigation(input, { ...clearFilters(), states: ["none"] });
    expect(none.hits.every((hit) => hit.kind === "workspace")).toBe(true);
    const mixed = searchNavigation(input, { ...clearFilters(), states: ["none", "error"] });
    expect(mixed.hits.map((hit) => hit.kind).sort()).toEqual(
      [...none.hits.map((hit) => hit.kind), "agent"].sort(),
    );

    // 多 Host 取并集 + 分组交集
    const groupMulti = searchNavigation(input, {
      ...clearFilters(),
      hosts: ["a", "b"],
      groupId: "fav",
    });
    expect([...groupMulti.matchedProjectIds]).toEqual([JSON.stringify(["a", "p"])]);

    // 离线筛选
    const offline = searchNavigation(input, { ...clearFilters(), connection: "offline" });
    expect([...offline.matchedProjectIds]).toEqual([JSON.stringify(["e", "cold"])]);
  });

  it("仅未读筛选只保留未读会话，并与其他筛选条件取交集", () => {
    const input = buildSearchInput();
    const agents = new Map(input.agents);
    const target = [...agents.entries()].find(
      ([, agent]) => agent.hostId === "a" && agent.id === "2",
    )!;
    agents.set(target[0], { ...target[1], state: "finished" });
    const unreadInput = { ...input, agents };

    const unread = searchNavigation(unreadInput, { ...clearFilters(), unreadOnly: true });
    expect(unread.hits).toEqual([
      { kind: "agent", hostId: "a", id: "2", projectKey: JSON.stringify(["a", "p"]) },
    ]);
    expect([...unread.workspacesByProject.keys()]).toEqual([JSON.stringify(["a", "p"])]);
    expect(searchNavigation(unreadInput, clearFilters()).hits.length).toBeGreaterThan(
      unread.hits.length,
    );
    expect(
      searchNavigation(unreadInput, {
        ...clearFilters(),
        unreadOnly: true,
        states: ["running"],
      }).hits,
    ).toEqual([]);
    expect(
      searchNavigation(unreadInput, {
        ...clearFilters(),
        unreadOnly: true,
        states: ["none"],
      }).hits,
    ).toEqual([]);
    expect(
      searchNavigation(unreadInput, { ...clearFilters(), unreadOnly: true, text: "不存在" }).hits,
    ).toEqual([]);
  });
});

it("excludes stale agent counts until the host directory is ready", () => {
  const input = buildSearchInput();
  const result = searchNavigation(
    { ...input, readyHosts: new Set(["a", "c", "d"]) },
    { ...clearFilters(), states: ["running"] },
  );
  expect(result.counts.running).toBe(2);
  expect(result.hits.some((hit) => hit.hostId === "b")).toBe(false);
});
