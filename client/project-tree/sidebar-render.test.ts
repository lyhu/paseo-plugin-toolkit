import { afterEach, expect, it, vi } from "vitest";
import { renderProjectSidebar } from "./web-sidebar";
import { createCatalog } from "../workbench/catalog";
import { createSidebarTestSetup } from "../../tests/support/sidebar-test-support";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
const env = createSidebarTestSetup();
const setup = env.setup;
afterEach(() => env.cleanup());

it("keeps the user's sidebar scroll position and scrollbar element through catalog refreshes", () => {
  const { document, update } = setup();
  const catalog = createCatalog();
  catalog.hosts([{ serverId: "pro", label: "Pro", status: "online" }]);
  catalog.restore();
  catalog.update("pro", {
    projects: [{ serverId: "pro", projectId: "p", name: "P", root: "/project" }],
    workspaces: [{ serverId: "pro", projectId: "p", id: "w", name: "W", cwd: "/project" }],
    sessions: [],
  });
  const render = (container: Parameters<typeof renderProjectSidebar>[0]) =>
    renderProjectSidebar(container, {
      snapshot: catalog.read(),
      theme: { colors: {} } as never,
      collapsed: new Set(),
      toggle() {},
      open() {},
      native() {},
    });
  const scroller = () =>
    document.querySelector<HTMLElement>("[data-toolkit-project-tree]")!
      .lastElementChild as HTMLElement;
  update(render);
  const original = scroller();
  for (const position of [473, 180, 0]) {
    original.scrollTop = position;
    update(render);
    expect(scroller().scrollTop).toBe(position);
    expect(scroller()).toBe(original);
  }
});

it("nests workspace history, adds five at a time, and preserves expansion across refreshes", () => {
  const { document, update } = setup();
  const catalog = createCatalog();
  catalog.hosts([
    { serverId: "pro", label: "Pro", status: "online" },
    { serverId: "mini", label: "Mini", status: "online" },
  ]);
  catalog.restore();
  catalog.update("pro", {
    projects: [{ serverId: "pro", projectId: "p", name: "P", root: "/same" }],
    workspaces: [{ serverId: "pro", projectId: "p", id: "w", name: "W", cwd: "/same" }],
    sessions: [
      ...Array.from({ length: 12 }, (_, index) => ({
        id: `session-${index}`,
        workspaceId: "w",
        title: `Session ${index}`,
        updatedAt: new Date(Date.UTC(2026, 9, index + 1)).toISOString(),
      })),
      { id: "wrong-workspace", workspaceId: "other", title: "Wrong", updatedAt: "2026-10-22" },
    ],
  });
  catalog.update("mini", {
    projects: [],
    workspaces: [],
    sessions: [
      { id: "wrong-host", workspaceId: "w", title: "Wrong host", updatedAt: "2026-10-22" },
    ],
  });
  const sessionLimits = new Map<string, number>();
  const sessionVisibility = new Map<string, boolean>();
  let showSessionsByDefault = false;
  const openSession = vi.fn();
  const render = (container: Parameters<typeof renderProjectSidebar>[0]) =>
    renderProjectSidebar(container, {
      snapshot: catalog.read(),
      theme: {
        colors: { foreground: "#fff", foregroundMuted: "#aaa", surface0: "#111", surface1: "#222" },
      } as never,
      collapsed: new Set(),
      toggle() {},
      open() {},
      native() {},
      openSession,
      sessionLimits,
      sessionVisibility,
      showSessionsByDefault,
      toggleSessions(id) {
        sessionVisibility.set(id, !(sessionVisibility.get(id) ?? showSessionsByDefault));
        update(render);
      },
    });
  update(render);
  const toggleVisibility = (label: string) => {
    (document.querySelector('[aria-label="工作区操作 · W"]') as HTMLButtonElement).click();
    const entry = document.querySelector(
      `[role="menuitem"][aria-label="${label}"]`,
    ) as HTMLButtonElement;
    expect(entry.disabled).toBe(false);
    entry.click();
  };
  expect(document.querySelector('[data-toolkit-workspace-sessions="w"]')).toBeNull();
  expect(document.querySelectorAll('[data-toolkit-workspace-rule="w"]')).toHaveLength(2);
  toggleVisibility("显示会话");
  const list = () => document.querySelector('[data-toolkit-workspace-sessions="w"]')!;
  const sessions = () =>
    Array.from(list().querySelectorAll<HTMLButtonElement>("[data-toolkit-session]"));
  const click = (label: string) =>
    (list().querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click();
  expect(list().previousElementSibling?.getAttribute("data-toolkit-workspace-rule")).toBe("w");
  expect(
    list().previousElementSibling?.previousElementSibling?.getAttribute("data-toolkit-workspace"),
  ).toBe("w");
  expect(sessions()).toHaveLength(5);
  expect(sessions()[0]!.getAttribute("data-toolkit-session")).toBe("session-11");
  expect(sessions()[0]!.style.paddingLeft).toBe("32px");
  expect(
    sessions()[0]!.querySelector("[data-toolkit-session-icon] svg, svg[data-toolkit-session-icon]"),
  ).not.toBeNull();
  const workspaceRow = document.querySelector<HTMLElement>("[data-toolkit-workspace]")!;
  expect(workspaceRow.querySelector("[data-toolkit-workspace-icon]")).toBeNull();
  expect(workspaceRow.style.paddingLeft).toBe("16px");
  const rules = document.querySelectorAll<HTMLElement>('[data-toolkit-workspace-rule="w"]');
  expect(rules).toHaveLength(2);
  expect(workspaceRow.previousElementSibling).toBe(rules[0]);
  expect(rules[0]!.getAttribute("data-toolkit-workspace-rule-edge")).toBe("top");
  expect(rules[1]!.getAttribute("data-toolkit-workspace-rule-edge")).toBe("bottom");
  for (const rule of rules) {
    expect(rule.style.margin).toBe("4px 8px");
    expect(rule.getAttribute("aria-hidden")).toBe("true");
  }
  sessions()[0]!.click();
  expect(openSession).toHaveBeenCalledWith(
    expect.objectContaining({ serverId: "pro", id: "w" }),
    expect.objectContaining({ id: "session-11" }),
  );
  click("更多会话(7)");
  expect(sessions()).toHaveLength(10);
  expect(list().textContent).toContain("收起会话(5)");
  update(render);
  expect(sessions()).toHaveLength(10);
  click("更多会话(2)");
  expect(sessions()).toHaveLength(12);
  expect(list().textContent).not.toContain("更多");
  click("收起会话(7)");
  expect(sessions()).toHaveLength(5);
  expect(document.querySelector('[data-toolkit-session="wrong-workspace"]')).toBeNull();
  expect(document.querySelector('[data-toolkit-session="wrong-host"]')).toBeNull();
  toggleVisibility("隐藏会话");
  expect(document.querySelector('[data-toolkit-workspace-sessions="w"]')).toBeNull();
  expect(document.querySelectorAll('[data-toolkit-workspace-rule="w"]')).toHaveLength(2);
  expect(document.querySelector('[data-toolkit-workspace="w"]')).not.toBeNull();
  showSessionsByDefault = true;
  update(render);
  expect(document.querySelector('[data-toolkit-workspace-sessions="w"]')).toBeNull();
  sessionVisibility.clear();
  update(render);
  expect(sessions()).toHaveLength(5);
  showSessionsByDefault = false;
  update(render);
  expect(document.querySelector('[data-toolkit-workspace-sessions="w"]')).toBeNull();
});

it.each(["dark", "light"])(
  "renders readable escaped menus in the %s theme and removes them on unload",
  (theme) => {
    const { document, update } = setup();
    const catalog = createCatalog();
    catalog.hosts([{ serverId: "pro", label: "Pro", status: "online" }]);
    catalog.restore({
      tree: {
        revision: 0,
        nodes: [{ id: "folder", kind: "folder", name: "Operations", parentId: null }],
      },
      catalogs: {},
    });
    const colors = {
      foreground: theme === "dark" ? "#fff" : "#111",
      foregroundMuted: "#aaa",
      surface0: "#111",
      surface1: theme === "dark" ? "#222" : "#eee",
      surface2: theme === "dark" ? "#333" : "#ddd",
      accent: "#88f",
      accentForeground: "#fff",
      border: "#333",
    };
    const toggle = vi.fn();
    update((container) =>
      renderProjectSidebar(container, {
        snapshot: catalog.read(),
        theme: { colors } as never,
        collapsed: new Set(),
        toggle() {},
        open() {},
        native() {},
        groupDisplay: (id) =>
          id === "folder" ? { workspacesOnly: false, disabled: false, toggle } : undefined,
      }),
    );
    const row = document.querySelector('[data-toolkit-tree-row="folder"]')!;
    const buttons = row.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.getAttribute("aria-expanded")).toBe("true");
    row.dispatchEvent(new document.defaultView!.Event("mouseenter"));
    expect((row as HTMLElement).style.backgroundColor).toBe(
      theme === "dark" ? "rgb(34, 34, 34)" : "rgb(238, 238, 238)",
    );
    buttons[0]!.dispatchEvent(new document.defaultView!.Event("mouseenter"));
    expect(buttons[0]!.style.backgroundColor).toBe("transparent");
    const rules = document.querySelector("style")!.textContent ?? "";
    expect(buttons[1]!.classList.contains("toolkit-row-action")).toBe(true);
    expect(buttons[1]!.getAttribute("data-toolkit-row-action")).toBe("surface2");
    expect(rules).toContain(`background:${colors.surface1}`);
    expect(rules).toContain(`background:${colors.surface2}`);
    expect(rules).toContain("width:24px!important;height:24px!important");
    expect(rules).toContain(`color:${colors.foregroundMuted}`);
    expect(rules).toContain(`color:${colors.foreground}`);
    row.dispatchEvent(new document.defaultView!.Event("mouseleave"));
    expect((row as HTMLElement).style.backgroundColor).toBe("transparent");
    buttons[1]!.click();
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.parentElement).toBe(document.body);
    const computed = document.defaultView!.getComputedStyle(menu);
    expect(computed.color).toBe(theme === "dark" ? "rgb(255, 255, 255)" : "rgb(17, 17, 17)");
    expect(computed.fontSize).toBe("14px");
    const entry = menu.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]')!;
    expect(document.activeElement).toBe(entry);
    const highlight = theme === "dark" ? "rgb(51, 51, 51)" : "rgb(221, 221, 221)";
    entry.dispatchEvent(new document.defaultView!.Event("mouseenter"));
    expect(entry.style.backgroundColor).toBe(highlight);
    expect(entry.style.transition).toContain("background-color");
    entry.dispatchEvent(new document.defaultView!.Event("mouseleave"));
    expect(entry.style.backgroundColor).toBe("transparent");
    env.cleanup();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  },
);

it("shows the native-style workspace details card on hover and closes it after leaving", async () => {
  const { document, update } = setup();
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const catalog = createCatalog();
  catalog.hosts([{ serverId: "pro", label: "Pro", status: "online" }]);
  catalog.restore();
  catalog.update("pro", {
    projects: [{ serverId: "pro", projectId: "p", name: "Pro", root: "/p" }],
    workspaces: [
      {
        serverId: "pro",
        projectId: "p",
        id: "w",
        name: "Workspace",
        cwd: "/Users/alice/projects/paseo-plugin-toolkit",
        worktreeSlug: "feature",
        diffStat: { additions: 4700, deletions: 32 },
        currentBranch: "feat/custom-project-tree",
      },
    ],
  });
  catalog.connection(true);
  const colors = {
    foreground: "#fff",
    foregroundMuted: "#aaa",
    surface0: "#111",
    surface1: "#222",
    surface2: "#333",
    accent: "#88f",
    accentForeground: "#fff",
    border: "#333",
    statusSuccess: "#3c3",
    statusDanger: "#c33",
  };
  update((container) =>
    renderProjectSidebar(container, {
      snapshot: catalog.read(),
      theme: { colors } as never,
      collapsed: new Set(),
      toggle() {},
      open() {},
      native() {},
    }),
  );
  const row = document.querySelector('[data-toolkit-workspace="w"]')!;
  row.dispatchEvent(new document.defaultView!.Event("mouseenter"));
  const card = document.querySelector("[data-toolkit-workspace-hover]")!;
  expect(card).not.toBeNull();
  expect(card.textContent).toContain("Workspace");
  expect(card.textContent).toContain("+4.7k");
  expect(card.textContent).toContain("-32");
  expect(card.textContent).toContain("Pro");
  expect(card.textContent).toContain("feat/custom-project-tree");
  expect(card.textContent).toContain("feature");
  expect((card as HTMLElement).style.width).toBe("260px");
  const sidebar = document.querySelector("[data-toolkit-project-tree]") as HTMLElement;
  Object.defineProperty(document.defaultView!, "innerWidth", { configurable: true, value: 1200 });
  sidebar.getBoundingClientRect = () =>
    ({ left: 0, right: 280, top: 0, bottom: 600, width: 280, height: 600 }) as DOMRect;
  (row as HTMLElement).getBoundingClientRect = () =>
    ({ left: 8, right: 272, top: 120, bottom: 160, width: 264, height: 40 }) as DOMRect;
  row.dispatchEvent(new document.defaultView!.Event("mouseleave"));
  await new Promise((resolve) => setTimeout(resolve, 150));
  row.dispatchEvent(new document.defaultView!.Event("mouseenter"));
  const placed = document.querySelector("[data-toolkit-workspace-hover]") as HTMLElement;
  expect(placed.style.left).toBe("284px");
  expect(placed.style.top).toBe("120px");
  const branch = card.querySelector('[aria-label="复制分支名称"]')!;
  branch.dispatchEvent(new document.defaultView!.Event("click", { bubbles: true }));
  expect(writeText).toHaveBeenCalledWith("feat/custom-project-tree");
  row.dispatchEvent(new document.defaultView!.Event("mouseleave"));
  card.dispatchEvent(new document.defaultView!.Event("mouseenter"));
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(document.querySelector("[data-toolkit-workspace-hover]")).not.toBeNull();
  card.dispatchEvent(new document.defaultView!.Event("mouseleave"));
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(document.querySelector("[data-toolkit-workspace-hover]")).toBeNull();
});

it("indexes native workspace rows once per render and ignores unrelated mutations", async () => {
  const { document, original, update } = setup();
  const catalog = createCatalog();
  catalog.hosts([{ serverId: "pro", label: "Pro", status: "online" }]);
  catalog.restore();
  const workspaces = Array.from({ length: 300 }, (_, index) => ({
    serverId: "pro",
    projectId: "p",
    id: `w${index}`,
    name: `Workspace ${index}`,
    cwd: `/p/${index}`,
  }));
  for (const workspace of workspaces) {
    const source = document.createElement("div");
    source.setAttribute("data-testid", `sidebar-workspace-row-pro:${workspace.id}`);
    source.textContent = workspace.name;
    original.appendChild(source);
  }
  catalog.update("pro", {
    projects: [{ serverId: "pro", projectId: "p", name: "P", root: "/p" }],
    workspaces,
  });
  let onOpen = vi.fn();
  const render = (container: Parameters<typeof renderProjectSidebar>[0]) =>
    renderProjectSidebar(container, {
      snapshot: catalog.read(),
      theme: {
        colors: { foreground: "#fff", foregroundMuted: "#aaa", surface0: "#111", surface1: "#222" },
      } as never,
      collapsed: new Set(),
      toggle() {},
      open: onOpen,
      native() {},
    });
  const query = vi.spyOn(document, "querySelectorAll");
  const history = document.defaultView!.history;
  const pushState = history.pushState;
  const replaceState = history.replaceState;
  const addListener = vi.spyOn(document.defaultView!, "addEventListener");
  const removeListener = vi.spyOn(document.defaultView!, "removeEventListener");
  const scans = () =>
    query.mock.calls.filter(([selector]) => selector === '[data-testid^="sidebar-workspace-row-"]')
      .length;
  update(render);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(scans()).toBe(1);
  const sibling = document.querySelector('[data-toolkit-workspace="w1"]')!;
  const siblingContent = sibling.firstElementChild;
  query.mockClear();
  const chat = document.createElement("main");
  document.body.appendChild(chat);
  chat.textContent = "Streaming reply";
  const source = original.querySelector('[data-testid="sidebar-workspace-row-pro:w0"]')!;
  source.textContent = "Updated workspace";
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(scans()).toBe(0);
  expect(document.querySelector('[data-toolkit-workspace="w0"]')!.textContent).toContain(
    "Updated workspace",
  );
  expect(sibling.firstElementChild).toBe(siblingContent);
  const previousOpen = onOpen;
  onOpen = vi.fn();
  catalog.organize({
    ...catalog.read().tree,
    revision: 2,
    nodes: catalog.read().tree.nodes.map((node) => ({ ...node, name: "Renamed" })),
  });
  update(render);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(scans()).toBe(1);
  expect(document.querySelector('[data-toolkit-workspace="w1"]')).toBe(sibling);
  (sibling.firstElementChild as HTMLButtonElement).click();
  expect(onOpen).toHaveBeenCalledOnce();
  expect(previousOpen).not.toHaveBeenCalled();
  env.cleanup();
  expect(history.pushState).toBe(pushState);
  expect(history.replaceState).toBe(replaceState);
  for (const event of ["popstate", "hashchange"]) {
    expect(addListener.mock.calls.filter(([name]) => name === event)).toHaveLength(1);
    expect(removeListener.mock.calls.filter(([name]) => name === event)).toHaveLength(1);
  }
  query.mockRestore();
  addListener.mockRestore();
  removeListener.mockRestore();
});

it("renders the optional scope switcher bar above the list and forwards selections", () => {
  const { document } = setup();
  const tree = document.querySelector("[data-toolkit-project-tree]")!;
  const select = vi.fn();
  const catalog = createCatalog();
  catalog.hosts([{ serverId: "a", label: "170", status: "online" }]);
  catalog.restore();
  renderProjectSidebar(tree as never, {
    snapshot: catalog.read(),
    theme: {
      colors: {
        foreground: "#111",
        foregroundMuted: "#666",
        surface0: "#fff",
        surface1: "#f5f5f5",
        surface2: "#e5e5e5",
        border: "#ddd",
        accent: "#06c",
      },
    } as never,
    collapsed: new Set(),
    toggle() {},
    open() {},
    native() {},
    scope: { active: "all", allCount: 7, select },
  });
  const allBtn = tree.querySelector('[data-toolkit-scope-option="all"]') as HTMLButtonElement;
  const groupsBtn = tree.querySelector('[data-toolkit-scope-option="groups"]') as HTMLButtonElement;
  expect(allBtn.textContent).toBe("全部项目 7");
  expect(allBtn.getAttribute("aria-pressed")).toBe("true");
  expect(groupsBtn.textContent).toBe("分组");
  expect(groupsBtn.getAttribute("aria-pressed")).toBe("false");
  groupsBtn.click();
  expect(select).toHaveBeenCalledWith("groups");
});
