import type { PluginLayoutTab, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

const { registerExplorerRail } = await import("./register");
const { HOST_ATTR, RAIL_ATTR, TITLE_ATTR, TOGGLE_ATTR } = await import("./dom");

// 按宿主 WorkspaceShell 的结构搭建：正文区页签条 + 切换按钮，Explorer 标题条里的页签行。
const SHELL = `
  <div data-testid="workspace-shell">
    <div data-center>
      <div data-testid="workspace-tabs-row"></div>
      <button data-testid="workspace-explorer-toggle"></button>
    </div>
    <div data-testid="workspace-explorer-sidebar">
      <div data-strip><div data-testid="workspace-tabs-row"></div></div>
      <div data-content></div>
    </div>
  </div>`;

const tab = (id: string, panelId: string, paneId: string): PluginLayoutTab => ({
  id,
  panelId,
  paneId,
  params: {},
  locations: ["explorer"],
  title: id,
  modified: false,
});

function fakeLayout(initial: PluginWorkspaceLayoutState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const calls: unknown[][] = [];
  const set = (next: PluginWorkspaceLayoutState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const handle = {
    workspaceId: "ws1",
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open: vi.fn((target: { panelId: string }, options: unknown) => {
      calls.push(["open", target.panelId, options]);
      if (target.panelId === "gitflux/gitflux") throw new Error("Panel is not registered");
      return { tabId: `t-${target.panelId}`, paneId: "ex" };
    }),
    focus: vi.fn(),
    close: vi.fn(),
    move: vi.fn(),
    closePane: vi.fn(),
    explorer: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn() },
  };
  return { handle, set, calls };
}

const expanded = (): PluginWorkspaceLayoutState => ({
  panes: [
    { id: "main", kind: "main", tabIds: [], activeTabId: null },
    { id: "ex", kind: "explorer", tabIds: ["t-files"], activeTabId: "t-files" },
  ],
  tabs: [tab("t-files", "paseo/files", "ex")],
  focusedPaneId: "main",
  focusedTabId: null,
  explorer: { visible: true },
});

function setup(state: PluginWorkspaceLayoutState, path = "/h/srv/workspace/ws1") {
  const dom = new JSDOM(`<!doctype html><html><head></head><body>${SHELL}</body></html>`, {
    url: `http://localhost${path}`,
    pretendToBeVisual: true,
  });
  const win = dom.window;
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    return { top: 0, bottom: 36, left: 0, right: 300, width: 300, height: 36 } as DOMRect;
  };
  Object.defineProperty(win, "innerWidth", { value: 1280, configurable: true });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", win.document);
  vi.stubGlobal("MutationObserver", win.MutationObserver);
  const layout = fakeLayout(state);
  const client = {
    workspaceLayout: vi.fn(() => layout.handle),
    paseo: {
      workspaces: {
        ref: () => ({
          current: () => ({ projectKind: "git", gitRuntime: { isDirty: true } }),
          subscribe: () => () => {},
        }),
      },
    },
  };
  const q = (selector: string) => win.document.querySelector(selector);
  return { win, q, layout, client: client as never };
}

const frame = () => new Promise((resolve) => setTimeout(resolve, 40));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("explorer rail", () => {
  it("mounts inside the visible shell, hides native tabs and toggles, and shows the view title", () => {
    const { q, client } = setup(expanded());
    const cleanup = registerExplorerRail(client, { sessionList: () => true });
    const shell = q('[data-testid="workspace-shell"]')!;
    const rail = q(`[${RAIL_ATTR}]`)!;
    expect(rail.parentElement).toBe(shell);
    expect(shell.getAttribute(HOST_ATTR)).toBe(rail.getAttribute(RAIL_ATTR));
    const keys = Array.from(rail.querySelectorAll("[data-rail-key]")).map((node) =>
      node.getAttribute("data-rail-key"),
    );
    expect(keys).toEqual(["files", "changes", "sessions", "gitflux"]);
    expect(q('[data-rail-key="files"]')!.getAttribute("data-active")).toBe("true");
    expect(q('[data-rail-key="gitflux"] .tk-er-dot')).not.toBeNull();
    expect(q(`[${TITLE_ATTR}]`)!.textContent).toBe("文件");
    const css = q("#toolkit-explorer-rail")!.textContent!;
    expect(shell.hasAttribute(TOGGLE_ATTR)).toBe(true);
    expect(css).toContain(
      `[${TOGGLE_ATTR}] [data-testid="workspace-explorer-toggle"] { display: none`,
    );
    expect(css).toContain('[data-testid="workspace-tabs-row"] { visibility: hidden');
    expect(q("[data-rail-toggle]")!.getAttribute("aria-label")).toBe("隐藏侧边栏");
    cleanup();
  });

  it("hides the whole side through its own toggle in the rail head", () => {
    const { q, client, layout } = setup(expanded());
    const cleanup = registerExplorerRail(client, { sessionList: () => true });
    (q("[data-rail-toggle]") as HTMLElement).click();
    expect(layout.handle.explorer.hide).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("keeps the host toggle where custom window controls own the top-right corner", () => {
    const { q, client, win } = setup(expanded());
    Object.defineProperty(win.navigator, "userAgent", {
      value: "Mozilla/5.0 (Windows NT 10.0) Electron/33.0",
      configurable: true,
    });
    vi.stubGlobal("navigator", win.navigator);
    const cleanup = registerExplorerRail(client, { sessionList: () => true });
    expect(q(`[${RAIL_ATTR}]`)).not.toBeNull();
    expect(q(`[${TOGGLE_ATTR}]`)).toBeNull();
    expect(q("[data-rail-toggle]")).toBeNull();
    cleanup();
  });

  it("collapses on the active icon and opens other panels into the Explorer", () => {
    const { q, client, layout } = setup(expanded());
    const cleanup = registerExplorerRail(client, { sessionList: () => true });
    (q('[data-rail-key="files"]') as HTMLElement).click();
    expect(layout.handle.explorer.hide).toHaveBeenCalledTimes(1);
    (q('[data-rail-key="changes"]') as HTMLElement).click();
    expect(layout.calls[0]).toEqual([
      "open",
      "paseo/changes",
      { placement: { type: "explorer" }, intent: "reveal" },
    ]);
    expect(layout.handle.explorer.show).not.toHaveBeenCalled();
    cleanup();
  });

  it("removes the whole rail while collapsed so the host toggle and width come back", async () => {
    const { q, client, layout } = setup(expanded());
    const cleanup = registerExplorerRail(client, { sessionList: () => true });
    layout.set({ ...expanded(), panes: [expanded().panes[0]!], explorer: { visible: false } });
    await frame();
    expect(q(`[${RAIL_ATTR}]`)).toBeNull();
    expect(q(`[${HOST_ATTR}]`)).toBeNull();
    expect(q(`[${TOGGLE_ATTR}]`)).toBeNull();
    expect(q(`[${TITLE_ATTR}]`)).toBeNull();
    layout.set(expanded());
    await frame();
    expect(q(`[${RAIL_ATTR}]`)).not.toBeNull();
    cleanup();
  });

  it("greys GitFlux out and explains when its panel is not registered", () => {
    const { q, client } = setup(expanded());
    const cleanup = registerExplorerRail(client, { sessionList: () => true });
    (q('[data-rail-key="gitflux"]') as HTMLElement).click();
    expect(q('[data-rail-key="gitflux"]')!.getAttribute("data-unavailable")).toBe("true");
    expect(q(".tk-er-pop")!.textContent).toContain("GitFlux");
    // 圆点改挂到「更改」。
    expect(q('[data-rail-key="changes"] .tk-er-dot')).not.toBeNull();
    cleanup();
  });

  it("hides the sessions entry when the session list is off", () => {
    const { q, client } = setup(expanded());
    const cleanup = registerExplorerRail(client, { sessionList: () => false });
    expect(q('[data-rail-key="sessions"]')).toBeNull();
    cleanup();
  });

  it("leaves workspaces of other hosts and compact windows native", () => {
    const empty = { ...expanded(), panes: [], tabs: [] };
    const other = setup(empty);
    const cleanup = registerExplorerRail(other.client, { sessionList: () => true });
    expect(other.q(`[${RAIL_ATTR}]`)).toBeNull();
    expect(other.q(`[${HOST_ATTR}]`)).toBeNull();
    cleanup();
    vi.unstubAllGlobals();

    const compact = setup(expanded());
    Object.defineProperty(compact.win, "innerWidth", { value: 480, configurable: true });
    const cleanupCompact = registerExplorerRail(compact.client, { sessionList: () => true });
    expect(compact.q(`[${RAIL_ATTR}]`)).toBeNull();
    cleanupCompact();
  });

  it("keeps another host's title when this instance leaves, without a render loop", async () => {
    const owner = setup(expanded());
    const cleanupOwner = registerExplorerRail(owner.client, { sessionList: () => true });
    // 另一台主机的插件实例：同一屏、同一工作区路由，但布局为空（不属于它）。
    const otherGet = vi.fn(() => ({ ...expanded(), panes: [], tabs: [] }));
    const otherClient = {
      workspaceLayout: () => ({ ...owner.layout.handle, get: otherGet }),
      paseo: { workspaces: { ref: () => ({ current: () => null, subscribe: () => () => {} }) } },
    };
    const cleanupOther = registerExplorerRail(otherClient as never, { sessionList: () => true });
    await frame();
    await frame();
    expect(owner.q(`[${TITLE_ATTR}]`)!.textContent).toBe("文件");
    const settled = otherGet.mock.calls.length;
    await frame();
    await frame();
    expect(otherGet.mock.calls.length).toBe(settled);
    expect(owner.q(`[${TITLE_ATTR}]`)).not.toBeNull();
    cleanupOther();
    expect(owner.q(`[${TITLE_ATTR}]`)).not.toBeNull();
    cleanupOwner();
    expect(owner.q(`[${TITLE_ATTR}]`)).toBeNull();
  });

  it("restores the native UI on cleanup", () => {
    const { q, client } = setup(expanded());
    const cleanup = registerExplorerRail(client, { sessionList: () => true });
    cleanup();
    expect(q(`[${RAIL_ATTR}]`)).toBeNull();
    expect(q(`[${HOST_ATTR}]`)).toBeNull();
    expect(q(`[${TITLE_ATTR}]`)).toBeNull();
    expect(q("#toolkit-explorer-rail")).toBeNull();
  });
});
