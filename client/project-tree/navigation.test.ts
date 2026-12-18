import { describe, expect, it } from "vitest";
import { createCatalog } from "./catalog";
import { browse, workspaceHints } from "./navigation";
import { navigationFixture } from "./navigation-fixture";
import { nativeWorkbenchProjects } from "../workbench/native-projects";
import type { WorkbenchPreferences } from "../workbench/types";

describe("navigation projections", () => {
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
      layout: "A",
      tabs: [],
      favorites: [],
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
});
