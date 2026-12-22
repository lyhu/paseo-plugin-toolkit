import { describe, expect, it } from "vitest";
import { createCatalog } from "./catalog";
import { browse, projectIdentityIndex, workspaceHints } from "./navigation";
import { navigationFixture } from "./navigation-fixture";
import { nativeWorkbenchProjects } from "../workbench/native-projects";
import type { WorkbenchPreferences } from "../workbench/types";

describe("navigation projections", () => {
  it("项目置顶键在单 Host 增加关联 Host 后保持不变", () => {
    const { catalog, prefs } = navigationFixture();
    const branch = () => {
      const snapshot = catalog.read();
      return browse(snapshot, nativeWorkbenchProjects(snapshot), prefs, "project").branches.find(
        (row) => row.ids.includes('["a","p"]'),
      )!;
    };
    const key = branch().key;
    catalog.update("b", { projects: [], workspaces: [] });
    expect(branch()).toMatchObject({ key, ids: ['["a","p"]'] });
    catalog.update("d", {
      projects: [{ serverId: "d", projectId: "new", root: "/new", name: "new", key: "repo-tom" }],
      workspaces: [],
    });
    expect(branch()).toMatchObject({ key, ids: ['["a","p"]', '["d","new"]'] });
  });

  it("手动顺序按项目分支键及历史别名匹配，其余项目继续按默认顺序排列", () => {
    const { snapshot, projects, prefs } = navigationFixture();
    const alias = JSON.stringify(["project", "single", '["a","p"]']);
    const linked = JSON.stringify(["project", "linked", "repo-tom"]);
    const blank = JSON.stringify(["project", "single", '["b","empty"]']);
    const original = browse(snapshot, projects, prefs, "project").branches.map(
      (branch) => branch.key,
    );
    const sorted = browse(
      snapshot,
      projects,
      { ...prefs, projectOrder: [blank, alias] },
      "project",
    );
    expect(sorted.branches.map((branch) => branch.key)).toEqual([
      blank,
      linked,
      ...original.filter((key) => key !== blank && key !== linked),
    ]);
  });

  it("自定义名称记录可通过项目分支别名匹配", () => {
    const { snapshot, projects, prefs } = navigationFixture();
    const single = JSON.stringify(["project", "single", '["a","p"]']);
    const linked = JSON.stringify(["project", "linked", "repo-tom"]);
    const identities = projectIdentityIndex(snapshot, projects);
    expect(identities.get('["a","p"]')).toEqual({
      key: linked,
      aliases: expect.arrayContaining([linked, single]),
    });

    const renamed = browse(
      snapshot,
      projects,
      { ...prefs, projectNames: { [single]: "别名" } },
      "project",
    );
    expect(renamed.branches.find((row) => row.key === linked)?.label).toBe("别名");
    expect(renamed.branches.find((row) => row.key === linked)?.aliases).toContain(single);

    const hidden = browse(snapshot, projects, { ...prefs, hiddenProjects: [single] }, "project");
    expect(hidden.branches.some((row) => row.key === linked)).toBe(true);
    expect(hidden.projects.some((project) => project.id === '["b","p"]')).toBe(true);
  });

  it("项目键冲突时不使用关联别名，避免误改同键项目", () => {
    const { catalog, prefs } = navigationFixture();
    catalog.update("a", {
      projects: [
        ...catalog.read().catalogs.a!.projects,
        { serverId: "a", projectId: "dup", root: "/dup", name: "dup", key: "repo-tom" },
      ],
      workspaces: catalog.read().catalogs.a!.workspaces,
    });
    const snapshot = catalog.read();
    const projects = nativeWorkbenchProjects(snapshot);
    const linked = JSON.stringify(["project", "linked", "repo-tom"]);
    for (const identity of projectIdentityIndex(snapshot, projects).values())
      expect(identity.aliases).not.toContain(linked);
    const view = browse(snapshot, projects, { ...prefs, hiddenProjects: [linked] }, "project");
    expect(view.projects.some((project) => project.id === '["a","p"]')).toBe(true);
  });

  it("projects the fixture into all four lossless modes", () => {
    const { snapshot, projects, prefs } = navigationFixture();

    const byProject = browse(snapshot, projects, prefs, "project");
    expect(byProject.projects).toHaveLength(7);
    expect(byProject.branches).toHaveLength(6);
    expect(new Set(byProject.branches.flatMap((branch) => branch.ids)).size).toBe(7);
    const linked = byProject.branches.find((branch) => branch.ids.length === 2)!;
    expect(linked.label).toBe("tom-product");
    expect(linked.ids).toEqual([JSON.stringify(["a", "p"]), JSON.stringify(["b", "p"])]);

    const byHost = browse(snapshot, projects, prefs, "host");
    expect(byHost.branches.map((branch) => branch.label)).toEqual([
      "170",
      "mini",
      "pro",
      "dev-02",
      "lab",
    ]);
    expect(byHost.branches.map((branch) => branch.ids.length)).toEqual([2, 2, 1, 1, 1]);

    const byName = browse(snapshot, projects, prefs, "name");
    expect(byName.branches).toHaveLength(7);
    const tomRows = byName.branches.filter((branch) => branch.label === "tom-product");
    expect(tomRows.map((branch) => branch.ids[0])).toEqual([
      JSON.stringify(["a", "p"]),
      JSON.stringify(["b", "p"]),
      JSON.stringify(["c", "p"]),
    ]);

    const byGroup = browse(snapshot, projects, prefs, "group");
    expect(byGroup.branches.map((branch) => branch.ids.length)).toEqual([1, 2, 2, 1, 3]);
    expect(byGroup.branches[2]!.ids).toEqual([
      JSON.stringify(["a", "t"]),
      JSON.stringify(["a", "p"]),
    ]);
    expect(byGroup.branches[4]!.ids.sort()).toEqual(
      [
        JSON.stringify(["b", "empty"]),
        JSON.stringify(["c", "p"]),
        JSON.stringify(["e", "cold"]),
      ].sort(),
    );
  });

  it("splits conflicting keys on the same host and preserves all projects on JSON-shaped key collisions", () => {
    const catalog = createCatalog();
    catalog.hosts([
      { serverId: "a", label: "A", status: "online" },
      { serverId: "b", label: "B", status: "online" },
      { serverId: "c", label: "EmptyHost", status: "online" },
    ]);
    catalog.restore();
    catalog.update("a", {
      projects: [
        { serverId: "a", projectId: "p1", name: "Dup", root: "/a/1", key: "dup-key" },
        { serverId: "a", projectId: "p2", name: "Dup", root: "/a/2", key: "dup-key" },
        // JSON-shaped key collision with ["b","x"]
        { serverId: "a", projectId: "j1", name: "JsonKey", root: "/a/j", key: '["b","x"]' },
        { serverId: "a", projectId: "nokey", name: "NoKey", root: "/a/n" },
        { serverId: "a", projectId: "emptykey", name: "EmptyKey", root: "/a/e", key: "   " },
      ],
      workspaces: [],
    });
    catalog.update("b", {
      projects: [
        { serverId: "b", projectId: "p3", name: "Dup", root: "/b/3", key: "dup-key" },
        { serverId: "b", projectId: "x", name: "TargetX", root: "/b/x" },
        { serverId: "b", projectId: "nokey", name: "NoKey", root: "/b/n" },
      ],
      workspaces: [],
    });
    catalog.update("c", { projects: [], workspaces: [] });
    const snapshot = catalog.read();
    const projects = nativeWorkbenchProjects(snapshot);
    const prefs: WorkbenchPreferences = {
      tabs: [],
      pinnedWorkspaces: [],
      focusTasks: [],
      hostOrder: ["a", "b", "c"],
    };

    const byProject = browse(snapshot, projects, prefs, "project");
    // 没有任何一对可以安全聚合：dup-key 在 a 上重复故整组拆开，无键和空键不聚合，JSON 冲突不丢项
    expect(byProject.projects).toHaveLength(8);
    expect(byProject.branches).toHaveLength(8);
    expect(new Set(byProject.branches.flatMap((b) => b.ids)).size).toBe(8);

    // Host 方式保留空 Host
    const byHost = browse(snapshot, projects, prefs, "host");
    expect(byHost.branches.map((b) => [b.label, b.ids.length])).toEqual([
      ["A", 5],
      ["B", 3],
      ["EmptyHost", 0],
    ]);

    // 无分组时直接显示未分组
    const byGroup = browse(snapshot, projects, prefs, "group");
    expect(byGroup.branches).toHaveLength(1);
    expect(byGroup.branches[0]!.ids).toHaveLength(8);
  });

  it("disambiguates same-host duplicate workspace names with shortest directory suffix and short id fallback", () => {
    const { snapshot } = navigationFixture();
    const hints = workspaceHints(snapshot);
    expect(hints.get(JSON.stringify(["a", "w1"]))).toBe("api/main");
    expect(hints.get(JSON.stringify(["a", "w2"]))).toBe("web/main");
    expect(hints.get(JSON.stringify(["b", "w1"]))).toBeUndefined();

    // 同一 Host 下连 cwd 都完全相同的两个同名工作区，附短 ID
    const catalog = createCatalog();
    catalog.hosts([{ serverId: "a", label: "A", status: "online" }]);
    catalog.restore();
    catalog.update("a", {
      projects: [{ serverId: "a", projectId: "p", name: "P", root: "/p" }],
      workspaces: [
        { serverId: "a", projectId: "p", id: "ws-alpha-111", name: "main", cwd: "/p/main" },
        { serverId: "a", projectId: "p", id: "ws-beta-222", name: "main", cwd: "/p/main" },
      ],
    });
    const sameCwdHints = workspaceHints(catalog.read());
    expect(sameCwdHints.get(JSON.stringify(["a", "ws-alpha-111"]))).toContain("ws-alp");
    expect(sameCwdHints.get(JSON.stringify(["a", "ws-beta-222"]))).toContain("ws-bet");
    expect(sameCwdHints.get(JSON.stringify(["a", "ws-alpha-111"]))).not.toBe(
      sameCwdHints.get(JSON.stringify(["a", "ws-beta-222"])),
    );
  });

  it("自定义项目名称仍有效，旧隐藏偏好在各视图均被忽略", () => {
    const { snapshot, projects, prefs } = navigationFixture();
    const linkedKey = JSON.stringify(["project", "linked", "repo-tom"]);
    const singleKey = JSON.stringify(["project", "single", JSON.stringify(["e", "cold"])]);
    const customPrefs: WorkbenchPreferences = {
      ...prefs,
      projectNames: { [linkedKey]: "核心产品" },
      hiddenProjects: [singleKey],
    };

    const byProject = browse(snapshot, projects, customPrefs, "project");
    expect(byProject.branches.some((branch) => branch.label === "核心产品")).toBe(true);
    expect(byProject.branches.some((branch) => branch.key === singleKey)).toBe(true);
    expect(byProject.projects.filter((project) => project.name === "核心产品")).toHaveLength(2);
    expect(byProject.projects.some((project) => project.id === JSON.stringify(["e", "cold"]))).toBe(
      true,
    );

    const byName = browse(snapshot, projects, customPrefs, "name");
    expect(byName.branches.filter((branch) => branch.label === "核心产品")).toHaveLength(2);
    expect(
      byName.branches.some((branch) => branch.ids.includes(JSON.stringify(["e", "cold"]))),
    ).toBe(true);
  });
});
