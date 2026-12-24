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
      tabs: Array<{ id: string; name: string; kind: "manual" | "host" }>;
      pinnedWorkspaces: string[];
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
vi.mock("./activity-sidebar", () => ({ ActivitySidebar: () => null }));
vi.mock("react-native", () => ({ View: "div", Platform: { OS: "web" } }));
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
      preferences: { tabs: [], pinnedWorkspaces: [] },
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
    const { dispose: cleanup } = registerProjectTree({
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
      expect(options().workspaceMenuExtras).toBeUndefined();
    } finally {
      await act(async () => root.unmount());
      await cleanup();
      dom.window.close();
    }
  },
);

it("defaults legacy sidebar to all 7 non-system projects across empty groups and partial all tab, and preserves group collapse on scope switch", async () => {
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
  const { dispose: cleanup } = registerProjectTree({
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
    expect(
      lastOptions().snapshot.tree.nodes.filter((n: { kind: string }) => n.kind === "project"),
    ).toHaveLength(7);
    // 全量项目默认收起工作区
    for (const node of lastOptions().snapshot.tree.nodes) {
      expect(lastOptions().collapsed.has(node.id)).toBe(true);
    }
    // 无分组同样保持 7 个项目
    state.model = {
      ...state.model!,
      preferences: { tabs: [], pinnedWorkspaces: [] },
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
    // 切回全量后保持全部项目
    await act(async () => {
      lastOptions().scope.select("all");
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

it("保存后立即切换工作台，迟到的初次轮询不会覆盖新状态", async () => {
  let resolve!: (value: unknown) => void;
  const initial = new Promise((done) => {
    resolve = done;
  });
  const remove = vi.fn();
  const addSidebarHeaderItem = vi.fn(() => remove);
  const tree = registerProjectTree({
    rpc: () => initial,
    addScreen: () => () => {},
    addSidebarHeaderItem,
  } as never);
  const values = { enabled: true, viewName: "本地", showSessionsByDefault: false };
  await tree.applySettings(values);
  expect(addSidebarHeaderItem).toHaveBeenCalledOnce();
  resolve({ status: "ready", values: { enabled: false } });
  await new Promise((done) => setImmediate(done));
  expect(remove).not.toHaveBeenCalled();
  await tree.applySettings({ ...values, enabled: false });
  expect(remove).toHaveBeenCalledOnce();
  await tree.dispose();
});
