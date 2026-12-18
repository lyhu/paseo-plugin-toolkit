import { act, createElement, type ComponentType, type ReactNode } from "react";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { afterEach, expect, it, vi } from "vitest";
import { registerProjectTree } from "./register";
import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { readProjectTree } from "../../shared/project-tree/contracts";
import { navigationFixture } from "./navigation-fixture";

const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(container: HTMLElement): { render(node: ReactNode): void; unmount(): void };
};
const state = vi.hoisted(() => ({
  preferences: new Map<string, string>(),
  render: vi.fn(),
  hosts: [],
  model: null as null | {
    ai: object;
    editable: boolean;
    preferences: {
      tabs: Array<{ id: string; name: string; kind: "favorites" | "manual" | "host" }>;
      favorites: string[];
    };
    projects: Array<{
      id: string;
      name: string;
      workspaceCount: number;
      instances: Array<{ serverId: string; projectId: string; path: string }>;
    }>;
    savePreferences(update: Record<string, unknown>): Promise<unknown>;
  },
}));
vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
vi.mock("@getpaseo/plugin/client", () => ({ useHosts: () => state.hosts }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ SidebarRow: () => null }));
vi.mock("@getpaseo/plugin/client/react-native", () => ({ Icon: () => null }));
vi.mock("../workbench/register", () => ({ registerWorkbench: () => () => {} }));
vi.mock("../workbench/knowledge-space", () => ({ useKnowledgeSpaceHeader: () => {} }));
vi.mock("./view-switcher", () => ({
  mountSidebarViewSwitcher: () => ({ update() {}, dispose() {} }),
}));
vi.mock("../workbench/data", () => ({
  useWorkbenchModel: () =>
    state.model ?? {
      ai: {},
      preferences: { tabs: [], favorites: [] },
      projects: [],
    },
}));
vi.mock("./group-projection", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./group-projection")>();
  return {
    ...actual,
  };
});
vi.mock("./device", () => ({
  loadDevicePreferences: async () => {},
  readDevicePreference: (key: string) => state.preferences.get(key) ?? null,
  writeDevicePreference: (key: string, value: string) => state.preferences.set(key, value),
}));
vi.mock("../web", () => ({
  activeWorkspaceFromLocation: () => null,
  renderProjectSidebar: (_: unknown, options: unknown) => state.render(options),
  mountProjectSidebar: (render: (container: unknown) => void) => {
    render({});
    return { update: (next: typeof render) => next({}), setEnabled() {}, dispose() {} };
  },
}));
afterEach(() => {
  vi.unstubAllGlobals();
  state.preferences.clear();
  state.render.mockClear();
  state.model = null;
});

it.each([false, true])(
  "removes sidebar session expansion despite saved visibility preferences (default %s)",
  async (defaultVisible) => {
    const dom = new JSDOM("<div id='root'></div>");
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const tree = {
      revision: 0,
      nodes: [
        {
          id: "project",
          kind: "project",
          name: "P",
          parentId: null,
          members: [{ serverId: "pro", projectId: "p" }],
        },
      ],
    };
    state.preferences.set("config.cache", JSON.stringify({ tree, catalogs: {} }));
    state.preferences.set(
      "config.sessionVisibility",
      JSON.stringify([["project", !defaultVisible]]),
    );
    let Sidebar!: ComponentType<PluginSidebarItemProps>;
    const cleanup = registerProjectTree({
      rpc: vi.fn(async (contract) =>
        contract === readProjectTree
          ? tree
          : {
              status: "ready",
              values: { enabled: true, showSessionsByDefault: defaultVisible },
              revision: "0",
            },
      ),
      addScreen: () => () => {},
      addSidebarHeaderItem: (registration: { Component: typeof Sidebar }) => {
        Sidebar = registration.Component;
        return () => {};
      },
    } as never);
    const root = createRoot(document.getElementById("root")!);
    try {
      await act(async () => {});
      await act(async () =>
        root.render(
          createElement(Sidebar, {
            host: { id: "config" },
            layout: { platform: "web" },
            theme: { colors: {} },
          } as PluginSidebarItemProps),
        ),
      );
      const options = () => state.render.mock.calls.at(-1)![0];
      expect(options().openSession).toBeUndefined();
      expect(options().toggleSessions).toBeUndefined();
      expect(options().sessionVisibility).toBeUndefined();
      expect(
        options().workspaceMenuExtras({ serverId: "pro", projectId: "p", id: "w" }, "project"),
      ).not.toEqual(expect.arrayContaining([expect.objectContaining({ key: "toggle-sessions" })]));
    } finally {
      await act(async () => root.unmount());
      await cleanup();
      dom.window.close();
    }
  },
);

it("favorites a workspace's project from its menu and reflects the toggle", async () => {
  const dom = new JSDOM("<div id='root'></div>");
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const tree = { revision: 0, nodes: [] };
  state.preferences.set("config.cache", JSON.stringify({ tree, catalogs: {} }));
  const projectId = JSON.stringify(["pro", "p"]);
  const tabs = [{ id: "favorites", name: "收藏项目", kind: "favorites" as const }];
  const savePreferences = vi.fn(async (update: Record<string, unknown>) => {
    state.model = {
      ...state.model!,
      preferences: { ...state.model!.preferences, ...update },
    };
    return state.model;
  });
  state.model = {
    ai: {},
    editable: true,
    preferences: { tabs, favorites: [] },
    projects: [
      {
        id: projectId,
        name: "P",
        workspaceCount: 1,
        instances: [{ serverId: "pro", projectId: "p", path: "/p" }],
      },
    ],
    savePreferences,
  };
  let Sidebar!: ComponentType<PluginSidebarItemProps>;
  const cleanup = registerProjectTree({
    rpc: vi.fn(async (contract) =>
      contract === readProjectTree
        ? tree
        : {
            status: "ready",
            values: { enabled: true, showSessionsByDefault: false },
            revision: "0",
          },
    ),
    addScreen: () => () => {},
    addSidebarHeaderItem: (registration: { Component: typeof Sidebar }) => {
      Sidebar = registration.Component;
      return () => {};
    },
  } as never);
  const root = createRoot(document.getElementById("root")!);
  const paint = () =>
    root.render(
      createElement(Sidebar, {
        host: { id: "config" },
        layout: { platform: "web" },
        theme: { colors: {} },
      } as PluginSidebarItemProps),
    );
  try {
    await act(async () => {});
    await act(async () => paint());
    const menuItems = () =>
      state.render.mock.calls
        .at(-1)![0]
        .workspaceMenuExtras(
          { serverId: "pro", projectId: "p", id: "w", name: "W", cwd: "/p" },
          "project",
        ) as Array<{ key: string; label: string; disabled?: boolean; action(): unknown }>;
    const favorite = () => menuItems().find((item) => item.key === "favorite-project")!;
    expect(favorite().label).toBe("收藏项目");
    await act(async () => {
      await favorite().action();
    });
    expect(savePreferences).toHaveBeenCalledWith({ favorites: [projectId], tabs });
    await act(async () => paint());
    expect(favorite().label).toBe("取消收藏");
    await act(async () => {
      await favorite().action();
    });
    expect(savePreferences).toHaveBeenLastCalledWith({ favorites: [], tabs });
    state.model!.editable = false;
    await act(async () => paint());
    expect(favorite().disabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    await cleanup();
    dom.window.close();
  }
});

it("defaults legacy sidebar to all 7 non-system projects across 0 favorites, empty groups and partial all tab, and preserves group collapse on scope switch", async () => {
  const dom = new JSDOM("<div id='root'></div>");
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const { snapshot, projects, prefs } = navigationFixture();
  const groupFolderId = JSON.stringify(["workbench-group", "dev"]);
  state.preferences.set(
    "config.cache",
    JSON.stringify({ tree: snapshot.tree, catalogs: snapshot.catalogs }),
  );
  state.preferences.set("config.collapsed", JSON.stringify([groupFolderId]));
  const savePreferences = vi.fn(async (update: Record<string, unknown>) => {
    state.model = {
      ...state.model!,
      preferences: { ...state.model!.preferences, ...update },
    };
    return state.model;
  });
  state.model = {
    ai: {},
    editable: true,
    preferences: prefs,
    projects,
    savePreferences,
  };
  let Sidebar!: ComponentType<PluginSidebarItemProps>;
  const cleanup = registerProjectTree({
    rpc: vi.fn(async (contract) =>
      contract === readProjectTree
        ? snapshot.tree
        : {
            status: "ready",
            values: { enabled: true, showSessionsByDefault: false },
            revision: "0",
          },
    ),
    addScreen: () => () => {},
    addSidebarHeaderItem: (registration: { Component: typeof Sidebar }) => {
      Sidebar = registration.Component;
      return () => {};
    },
  } as never);
  const root = createRoot(document.getElementById("root")!);
  const paint = () =>
    root.render(
      createElement(Sidebar, {
        host: { id: "config" },
        layout: { platform: "web" },
        theme: { colors: {} },
      } as PluginSidebarItemProps),
    );
  try {
    await act(async () => {});
    await act(async () => paint());
    const lastOptions = () => state.render.mock.calls.at(-1)![0];
    expect(lastOptions().scope.active).toBe("all");
    expect(lastOptions().scope.allCount).toBe(7);
    expect(lastOptions().snapshot.tree.nodes.filter((n: { kind: string }) => n.kind === "project")).toHaveLength(7);
    // 全量项目默认收起工作区
    for (const node of lastOptions().snapshot.tree.nodes) {
      expect(lastOptions().collapsed.has(node.id)).toBe(true);
    }
    // 0 收藏 & 无分组同样保持 7 个项目
    state.model = {
      ...state.model!,
      preferences: { tabs: [], favorites: [] },
    };
    await act(async () => paint());
    expect(lastOptions().scope.allCount).toBe(7);
    expect(lastOptions().snapshot.tree.nodes).toHaveLength(7);
    // 恢复原偏好并切换到分组，验证不触发 savePreferences 且保留原分组折叠状态
    state.model = { ...state.model!, preferences: prefs };
    await act(async () => {
      lastOptions().scope.select("groups");
    });
    expect(lastOptions().scope.active).toBe("groups");
    expect(lastOptions().collapsed.has(groupFolderId)).toBe(true);
    expect(savePreferences).not.toHaveBeenCalled();
    // 切回全量后取消收藏，全量行不消失
    await act(async () => {
      lastOptions().scope.select("all");
    });
    const favItem = lastOptions()
      .workspaceMenuExtras({ serverId: "a", projectId: "p", id: "w1", name: "main" }, "all")
      .find((item: { key: string }) => item.key === "favorite-project");
    await act(async () => {
      await favItem.action();
    });
    await act(async () => paint());
    expect(lastOptions().scope.allCount).toBe(7);
    expect(lastOptions().snapshot.tree.nodes).toHaveLength(7);
  } finally {
    await act(async () => root.unmount());
    await cleanup();
    dom.window.close();
  }
});
