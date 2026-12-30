import { afterEach, expect, it, vi } from "vitest";
import { renderProjectSidebar } from "./web-sidebar";
import { createCatalog } from "../workbench/catalog";
import { createSidebarTestSetup } from "../../tests/support/sidebar-test-support";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
const env = createSidebarTestSetup();
const setup = env.setup;
afterEach(() => env.cleanup());

function setupRefreshingMenu() {
  const { document, update } = setup();
  const catalog = createCatalog();
  const render = (container: Parameters<typeof renderProjectSidebar>[0]) =>
    renderProjectSidebar(container, {
      snapshot: catalog.read(),
      theme: {
        colors: {
          foreground: "#fff",
          foregroundMuted: "#aaa",
          surface0: "#111",
          surface1: "#222",
          surface2: "#333",
          border: "#444",
        },
      } as never,
      collapsed: new Set(),
      toggle() {},
      open() {},
      native() {},
      groupDisplay: (id) =>
        id === "folder" ? { workspacesOnly: false, disabled: false, toggle() {} } : undefined,
    });
  const refresh = (revision: number, removed = false) => {
    catalog.restore({
      tree: {
        revision,
        nodes: removed
          ? []
          : [{ id: "folder", kind: "folder", name: `Operations ${revision}`, parentId: null }],
      },
      catalogs: {},
    });
    catalog.connection(true);
    update(render);
  };
  refresh(0);
  const more = () =>
    document
      .querySelector('[data-toolkit-tree-row="folder"]')!
      .querySelectorAll("button")[1] as HTMLButtonElement;
  more().click();
  return { document, refresh, more };
}

it("keeps a hovered more menu open across background sidebar refreshes", async () => {
  const { document, refresh, more } = setupRefreshingMenu();
  const menu = document.querySelector('[role="menu"]')!;
  menu.dispatchEvent(new document.defaultView!.Event("mouseenter"));
  for (let revision = 1; revision <= 3; revision++) {
    refresh(revision);
    expect(document.querySelector('[role="menu"]') === menu).toBe(true);
  }
  menu.dispatchEvent(new document.defaultView!.KeyboardEvent("keydown", { key: "Escape" }));
  await Promise.resolve();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.querySelector('[data-toolkit-tree-row="folder"]')?.textContent).toContain(
    "Operations 3",
  );
  expect(document.activeElement === more()).toBe(true);
});

it("closes a menu when its owning tree node is removed", async () => {
  const { document, refresh } = setupRefreshingMenu();
  refresh(1, true);
  await Promise.resolve();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.querySelector('[data-toolkit-tree-row="folder"]')).toBeNull();
});

it("does not recreate a queued sidebar after disposal with a menu open", async () => {
  const { document, refresh } = setupRefreshingMenu();
  refresh(1);
  env.cleanup();
  await Promise.resolve();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(document.querySelector("[data-toolkit-project-tree]")).toBeNull();
});

it("uses native project creation and the unchanged native menu in every read-only group, retaining hover and the anchor during refresh", async () => {
  const { document, update, original } = setup();
  const Mouse = document.defaultView!.MouseEvent;
  vi.stubGlobal("MouseEvent", Mouse);
  vi.stubGlobal("KeyboardEvent", document.defaultView!.KeyboardEvent);
  const catalog = createCatalog();
  catalog.hosts([{ serverId: "pro", label: "Pro", status: "online" }]);
  catalog.restore();
  catalog.update("pro", {
    projects: [
      { serverId: "pro", projectId: "p", key: 'opaque:["project"]', name: "P", root: "/project" },
    ],
    workspaces: [],
  });
  const snapshot = catalog.read();
  const project = snapshot.tree.nodes.find((node) => node.kind === "project")!;
  snapshot.tree = {
    ...snapshot.tree,
    nodes: [
      { kind: "folder", id: "f1", name: "First", parentId: null },
      { ...project, id: "p1", parentId: "f1" },
      { kind: "folder", id: "f2", name: "Second", parentId: null },
      { ...project, id: "p2", parentId: "f2" },
    ],
  };
  const key = 'opaque:["project"]';
  const source = document.createElement("div");
  source.setAttribute("data-testid", `sidebar-project-row-${key}`);
  const sourceAdd = document.createElement("button");
  sourceAdd.setAttribute("data-testid", `sidebar-project-new-worktree-${key}`);
  sourceAdd.disabled = true;
  sourceAdd.innerHTML =
    '<svg width="15" height="15" stroke="#999"><path d="M12 5v14M5 12h14"/></svg>';
  const sourceMore = document.createElement("button");
  sourceMore.setAttribute("data-testid", `sidebar-project-kebab-${key}`);
  sourceMore.innerHTML =
    '<svg width="14" height="14" stroke="#999"><circle cx="12" cy="12" r="1"/></svg>';
  source.append(sourceAdd, sourceMore);
  original.append(source);
  source.addEventListener("pointerover", () => {
    sourceAdd.disabled = false;
    source.style.backgroundColor = "rgb(31, 32, 40)";
  });
  source.addEventListener("pointerout", () => {
    sourceAdd.disabled = true;
    source.style.backgroundColor = "transparent";
  });
  const create = vi.fn(),
    settings = vi.fn();
  sourceAdd.addEventListener("click", create);
  let surface: HTMLDivElement;
  let items: HTMLButtonElement[];
  source.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    surface = document.createElement("div");
    surface.setAttribute("data-menu-surface", "true");
    Object.assign(surface.style, { visibility: "hidden", top: "124px", left: "324px" });
    surface.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 220,
      bottom: 160,
      width: 220,
      height: 160,
      toJSON() {},
    });
    items = ["open-settings", "open-new-window", "open-folder", "remove"].map((name) => {
      const item = document.createElement("button");
      item.textContent = name;
      item.setAttribute("data-testid", `sidebar-project-menu-${name}-${key}`);
      surface.append(item);
      return item;
    });
    items[0]!.addEventListener("click", () => {
      settings();
      surface.remove();
    });
    document.body.append(surface);
  });
  const native = vi.fn();
  const render = (container: Parameters<typeof renderProjectSidebar>[0]) =>
    renderProjectSidebar(container, {
      snapshot,
      theme: { colors: { foreground: "#eee", foregroundMuted: "#999", surface1: "#111" } } as never,
      collapsed: new Set(),
      toggle() {},
      open() {},
      native,
    });
  update(render);
  const tree = document.querySelector("[data-toolkit-project-tree]")!;
  const first = tree.querySelector<HTMLElement>('[data-toolkit-tree-row="p1"]')!;
  const second = tree.querySelector<HTMLElement>('[data-toolkit-tree-row="p2"]')!;
  expect(first.querySelector('[aria-label="新建 workspace · P"]')).not.toBeNull();
  expect(second.querySelector('[aria-label="项目操作 · P"]')).not.toBeNull();
  expect(first.getAttribute("draggable")).toBeNull();
  expect(first.querySelector('[aria-label="新建 workspace · P"] svg')?.getAttribute("width")).toBe(
    "15",
  );
  expect(first.querySelector('[aria-label="项目操作 · P"] svg')?.getAttribute("stroke")).toBe(
    "currentColor",
  );
  first.dispatchEvent(new Mouse("mouseenter", { bubbles: false }));
  await new Promise((resolve) => setTimeout(resolve, 25));
  expect(first.style.background).toBe("rgb(31, 32, 40)");
  const more = first.querySelector<HTMLButtonElement>('[aria-label="项目操作 · P"]')!;
  more.getBoundingClientRect = () => ({
    x: 300,
    y: 100,
    left: 300,
    top: 100,
    right: 324,
    bottom: 124,
    width: 24,
    height: 24,
    toJSON() {},
  });
  more.click();
  await Promise.resolve();
  expect(surface!.style.visibility).toBe("visible");
  expect(surface!.style.left).toBe("104px");
  expect([...surface!.querySelectorAll("button")]).toEqual(items!);
  expect(items!.map((item) => item.textContent)).toEqual([
    "open-settings",
    "open-new-window",
    "open-folder",
    "remove",
  ]);
  first.dispatchEvent(new Mouse("mouseleave", { bubbles: false }));
  expect(first.getAttribute("data-toolkit-menu-open")).toBe("true");
  update(render);
  expect(tree.querySelector('[aria-label="项目操作 · P"]')).toBe(more);
  items![0]!.click();
  await Promise.resolve();
  expect(settings).toHaveBeenCalledOnce();
  expect(tree.querySelector("[data-toolkit-menu-open]")).toBeNull();
  (
    tree.querySelector(
      '[data-toolkit-tree-row="p2"] [aria-label="新建 workspace · P"]',
    ) as HTMLButtonElement
  ).click();
  await new Promise((resolve) => setTimeout(resolve, 25));
  expect(create).toHaveBeenCalledOnce();
  expect(native).not.toHaveBeenCalled();
});

it.each(["collapsed", "paginated", "disposed"])(
  "owns menu actions and cleanup while revealing a %s native workspace",
  async (state) => {
    const { document, original, update } = setup();
    vi.stubGlobal("MouseEvent", document.defaultView!.MouseEvent);
    const project = document.createElement("button");
    project.dataset.testid = "sidebar-project-row-native";
    original.appendChild(project);
    const list = document.createElement("div");
    list.dataset.testid = "sidebar-workspace-list-native";
    const next = document.createElement("button");
    next.dataset.testid = "sidebar-project-show-more-native";
    const nativeOpen = vi.fn();
    const reveal = () => {
      const source = document.createElement("div");
      source.dataset.testid = "sidebar-workspace-row-pro:w";
      source.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        nativeOpen();
        const menu = document.createElement("div");
        menu.dataset.menuSurface = "true";
        menu.innerHTML =
          '<button data-menu-item="true" data-testid="sidebar-workspace-menu-archive-pro:w">Archive</button>';
        document.body.appendChild(menu);
      });
      list.appendChild(source);
    };
    if (state !== "paginated")
      project.addEventListener("click", () => {
        original.appendChild(list);
        reveal();
      });
    else {
      original.appendChild(list);
      list.appendChild(next);
      next.addEventListener("click", reveal);
    }
    const catalog = createCatalog();
    catalog.hosts([{ serverId: "pro", label: "Pro", status: "online" }]);
    catalog.restore();
    catalog.update("pro", {
      projects: [{ serverId: "pro", projectId: "p", key: "native", name: "P", root: "/p" }],
      workspaces: [{ serverId: "pro", projectId: "p", id: "w", name: "W", cwd: "/p" }],
    });
    const toggleSessions = vi.fn();
    update((container) =>
      renderProjectSidebar(container, {
        snapshot: catalog.read(),
        theme: {
          colors: {
            foreground: "#fff",
            foregroundMuted: "#aaa",
            surface0: "#111",
            surface1: "#222",
            border: "#333",
          },
        } as never,
        collapsed: new Set(),
        toggle() {},
        open() {},
        native() {},
        toggleSessions,
        workspaceMenuExtras(workspace, projectId) {
          return [
            {
              key: "toggle-sessions",
              label: "显示会话",
              action: () => toggleSessions(`${workspace.serverId}:${workspace.id}`, projectId),
            },
          ];
        },
      }),
    );
    document.querySelector<HTMLButtonElement>('[aria-label="工作区操作 · W"]')!.click();
    if (state === "disposed") env.cleanup();
    for (let tick = 0; tick < 4; tick++) await new Promise((resolve) => setTimeout(resolve, 0));
    const toggle = document.querySelector<HTMLButtonElement>(
      '[data-toolkit-workspace-menu-item="toggle-sessions"]',
    );
    if (state === "disposed") {
      expect(toggle).toBeNull();
      expect(nativeOpen).not.toHaveBeenCalled();
      return;
    }
    expect(nativeOpen).toHaveBeenCalledOnce();
    expect(toggle).not.toBeNull();
    toggle!.click();
    expect(toggleSessions).toHaveBeenCalledWith("pro:w", catalog.read().tree.nodes[0]!.id);
    env.cleanup();
    expect(document.querySelector("[data-toolkit-workspace-menu-extras]")).toBeNull();
  },
);
