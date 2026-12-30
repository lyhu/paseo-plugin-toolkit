import { afterEach, expect, it, vi } from "vitest";
import { mirrorNativeWorkspace, renderProjectSidebar } from "./web-sidebar";
import { createCatalog } from "../workbench/catalog";
import { createSidebarTestSetup } from "../../tests/support/sidebar-test-support";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
const env = createSidebarTestSetup();
const setup = env.setup;
afterEach(() => env.cleanup());

it("preserves native status ring rotation through cloning, state updates and disposal", async () => {
  const { document, original } = setup();
  const source = document.createElement("div");
  source.innerHTML =
    '<div data-testid="workspace-status-indicator-running"><div class="rotator"><div class="arc"></div></div></div>';
  original.appendChild(source);
  const target = document.createElement("div");
  document.body.appendChild(target);
  const keyframes = [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }];
  const timing = { duration: 900, easing: "linear", iterations: Infinity };
  const nativeAnimation = {
    effect: { getKeyframes: () => keyframes, getTiming: () => timing },
    startTime: 0,
    cancel: vi.fn(),
  };
  const copies: Array<{ startTime: number | null; cancel: ReturnType<typeof vi.fn> }> = [];
  const animate = vi.fn(function (this: HTMLElement) {
    expect(this.className).toBe("rotator");
    const animation = { startTime: null, cancel: vi.fn() };
    copies.push(animation);
    return animation;
  });
  Object.defineProperty(document.defaultView!.Element.prototype, "animate", { value: animate });
  Object.defineProperty(source.querySelector(".rotator"), "getAnimations", {
    value: () => [nativeAnimation],
  });
  const unmirror = mirrorNativeWorkspace(source as never, target as never);
  expect(animate).toHaveBeenCalledWith(keyframes, timing);
  expect(copies[0]!.startTime).toBe(0);
  expect(target.querySelector(".arc")).not.toBeNull();

  source.setAttribute("aria-selected", "true");
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(copies[0]!.cancel).toHaveBeenCalledOnce();
  expect(copies[1]!.startTime).toBe(0);

  source.innerHTML = '<div data-testid="workspace-status-indicator-done"></div>';
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(copies[1]!.cancel).toHaveBeenCalledOnce();
  expect(target.querySelector(".rotator")).toBeNull();
  expect(animate).toHaveBeenCalledTimes(2);

  // Reattach the same native animated element to exercise unload while running.
  const rotator = document.createElement("div");
  rotator.className = "rotator";
  Object.defineProperty(rotator, "getAnimations", { value: () => [nativeAnimation] });
  source.appendChild(rotator);
  await new Promise((resolve) => setTimeout(resolve, 0));
  unmirror();
  expect(copies[2]!.cancel).toHaveBeenCalledOnce();
  expect(nativeAnimation.cancel).not.toHaveBeenCalled();
});

it("mirrors the live native workspace row and delegates its menu for that Host's workspace", async () => {
  const { document, original, update } = setup();
  vi.stubGlobal("MouseEvent", document.defaultView!.MouseEvent);
  const source = document.createElement("div");
  source.setAttribute("data-testid", "sidebar-workspace-row-pro:w");
  source.setAttribute("aria-selected", "true");
  source.style.backgroundColor = "rgb(37, 39, 49)";
  source.innerHTML =
    '<div class="native-status" style="color:green">Active</div><span id="native-title">Workspace</span><span data-testid="sidebar-workspace-timestamp">6h</span><button data-testid="sidebar-workspace-kebab-pro:w">More</button>';
  original.appendChild(source);
  const nativeMenu = vi.fn((event: Event) => event.preventDefault());
  source.addEventListener("contextmenu", nativeMenu);
  const wrongHost = document.createElement("div");
  wrongHost.setAttribute("data-testid", "sidebar-workspace-row-mini:w");
  const otherMenu = vi.fn((event: Event) => event.preventDefault());
  wrongHost.addEventListener("contextmenu", otherMenu);
  original.appendChild(wrongHost);
  const catalog = createCatalog();
  catalog.hosts([
    { serverId: "pro", label: "Pro", status: "online" },
    { serverId: "mini", label: "Mini", status: "online" },
  ]);
  catalog.restore();
  catalog.update("pro", {
    projects: [{ serverId: "pro", projectId: "p", name: "Pro", root: "/p" }],
    workspaces: [
      { serverId: "pro", projectId: "p", id: "w", name: "Workspace", cwd: "/p" },
      { serverId: "pro", projectId: "p", id: "plain", name: "Plain", cwd: "/plain" },
      { serverId: "pro", projectId: "p", id: "/tmp/repo", name: "Path", cwd: "/tmp/repo" },
    ],
  });
  catalog.update("mini", {
    projects: [{ serverId: "mini", projectId: "m", name: "Mini", root: "/m" }],
    workspaces: [],
  });
  catalog.connection(true);
  const colors = {
    foreground: "#fff",
    foregroundMuted: "#aaa",
    surface0: "#111",
    surface1: "#222",
    surface2: "#2a2c31",
    accent: "#88f",
    accentForeground: "#fff",
    border: "#333",
  };
  const open = vi.fn();
  const toggleSessions = vi.fn();
  const copyProjectName = vi.fn();
  update((container) =>
    renderProjectSidebar(container, {
      snapshot: catalog.read(),
      theme: { colors } as never,
      collapsed: new Set(),
      toggle() {},
      open,
      native() {},
      toggleSessions,
      showSessionsByDefault: false,
      workspaceMenuExtras(workspace, projectId) {
        return [
          {
            key: "toggle-sessions",
            label: "显示会话",
            action: () => toggleSessions(`${workspace.serverId}:${workspace.id}`, projectId),
          },
          {
            key: "copy-project-name",
            label: "复制项目名",
            action: copyProjectName,
          },
        ];
      },
    }),
  );
  const row = document.querySelector('[data-toolkit-workspace="w"]')!;
  expect(row.getAttribute("aria-selected")).toBe("true");
  expect((row as HTMLElement).style.backgroundColor).toBe("rgb(37, 39, 49)");
  expect(
    (row.querySelector('button [aria-hidden="true"]') as HTMLElement).style.backgroundColor,
  ).toBe("transparent");
  expect(row.querySelector(".native-status")?.textContent).toBe("Active");
  expect(row.querySelector("[data-testid],#native-title")).toBeNull();
  expect(row.querySelectorAll("button")).toHaveLength(2);
  const workspaceMore = row.querySelectorAll("button")[1]!;
  const actions = row.querySelector("[data-toolkit-tree-actions]") as HTMLElement;
  const time = row.querySelector("[data-toolkit-workspace-time]") as HTMLElement;
  // The overflow button overlays the row, so the timestamp keeps the right edge.
  expect(row.querySelector("[data-toolkit-workspace-scrim]")).toBeNull();
  expect(time.textContent).toBe("6h");
  expect(time.getAttribute("data-testid")).toBeNull();
  expect(actions.style.position).toBe("absolute");
  expect(actions.style.right).toBe("5px");
  expect(source.parentElement).toBe(original);
  expect(
    document.defaultView!.getComputedStyle(row.querySelector("[data-toolkit-tree-actions]")!)
      .opacity,
  ).toBe("1");
  source.style.backgroundColor = "transparent";
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(row.getAttribute("aria-selected")).toBe("true");
  expect((row as HTMLElement).style.backgroundColor).toBe("rgb(37, 39, 49)");
  source.setAttribute("aria-selected", "false");
  await new Promise((resolve) => setTimeout(resolve, 0));
  row.dispatchEvent(new document.defaultView!.Event("mouseenter"));
  expect((row as HTMLElement).style.backgroundColor).toBe("rgb(34, 34, 34)");
  workspaceMore.dispatchEvent(new document.defaultView!.Event("mouseenter"));
  expect((row as HTMLElement).style.backgroundColor).toBe("rgb(34, 34, 34)");
  row.dispatchEvent(new document.defaultView!.Event("mouseleave"));
  expect((row as HTMLElement).style.backgroundColor).toBe("transparent");
  const plain = document.querySelector('[data-toolkit-workspace="plain"]') as HTMLElement;
  expect(plain).not.toBeNull();
  expect(plain.getAttribute("aria-selected")).toBe("false");
  window.history.pushState({}, "", "/h/pro/workspace/plain");
  expect(plain.getAttribute("aria-selected")).toBe("true");
  expect(plain.style.backgroundColor).toBe("rgb(42, 44, 49)");
  expect(row.getAttribute("aria-selected")).toBe("false");
  const encoded = btoa("/tmp/repo").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  window.history.pushState({}, "", `/h/pro/workspace/b64_${encoded}`);
  expect(plain.getAttribute("aria-selected")).toBe("false");
  const pathRow = document.querySelector('[data-toolkit-workspace="/tmp/repo"]') as HTMLElement;
  expect(pathRow.getAttribute("aria-selected")).toBe("true");
  expect(pathRow.style.backgroundColor).toBe("rgb(42, 44, 49)");
  window.history.pushState({}, "", "/");
  expect(pathRow.getAttribute("aria-selected")).toBe("false");
  const menu = document.createElement("div");
  menu.setAttribute("data-menu-surface", "true");
  const rename = document.createElement("button");
  rename.setAttribute("data-menu-item", "true");
  rename.textContent = "重命名";
  const archive = document.createElement("button");
  archive.setAttribute("data-menu-item", "true");
  archive.setAttribute("data-testid", "sidebar-workspace-menu-archive-pro:w");
  archive.textContent = "归档";
  menu.append(rename, archive);
  document.body.appendChild(menu);
  workspaceMore.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(nativeMenu).toHaveBeenCalledOnce();
  expect(otherMenu).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  const extras = document.querySelector("[data-toolkit-workspace-menu-extras]") as HTMLElement;
  expect(extras).not.toBeNull();
  expect(menu.children[1]).toBe(extras);
  expect(menu.children[2]).toBe(archive);
  const toggleButton = extras.querySelector<HTMLButtonElement>(
    '[data-toolkit-workspace-menu-item="toggle-sessions"]',
  )!;
  const copyButton = extras.querySelector<HTMLButtonElement>(
    '[data-toolkit-workspace-menu-item="copy-project-name"]',
  )!;
  expect(toggleButton.getAttribute("aria-label")).toBe("显示会话");
  expect(copyButton.getAttribute("aria-label")).toBe("复制项目名");
  expect(extras.querySelectorAll('[role="separator"]')).toHaveLength(2);
  expect(extras.lastElementChild?.getAttribute("role")).toBe("separator");
  toggleButton.click();
  expect(toggleSessions).toHaveBeenCalledWith("pro:w", catalog.read().tree.nodes[0]!.id);
  copyButton.click();
  expect(copyProjectName).toHaveBeenCalledOnce();
  source.querySelector(".native-status")!.textContent = "Idle";
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(row.querySelector(".native-status")!.textContent).toBe("Idle");
  expect(row.getAttribute("draggable")).toBeNull();
  source.remove();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(row.querySelector(".native-status")).toBeNull();
  const replacement = source.cloneNode(true) as typeof source;
  replacement.querySelector(".native-status")!.textContent = "Reconnected";
  original.appendChild(replacement);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(row.querySelector(".native-status")!.textContent).toBe("Reconnected");
});

it("adds the host badge to a mirrored workspace row only when native omitted it", () => {
  const { document, update } = setup();
  const catalog = createCatalog();
  catalog.hosts([
    { serverId: "pro", label: "Pro", status: "online" },
    { serverId: "mini", label: "mini.local", status: "online" },
  ]);
  catalog.restore();
  catalog.update("mini", {
    projects: [{ serverId: "mini", projectId: "m", name: "Mini", root: "/m" }],
    workspaces: [
      { serverId: "mini", projectId: "m", id: "w", name: "Ops", cwd: "/m" },
      { serverId: "mini", projectId: "m", id: "badged", name: "Badged", cwd: "/m2" },
    ],
  });
  catalog.connection(true);
  const plain = document.createElement("div");
  plain.setAttribute("data-testid", "sidebar-workspace-row-mini:w");
  plain.innerHTML = "<div><div>Ops</div></div>";
  document.body.appendChild(plain);
  const badged = document.createElement("div");
  badged.setAttribute("data-testid", "sidebar-workspace-row-mini:badged");
  badged.innerHTML =
    '<div><div><div>Badged</div><div><div data-testid="host-badge-mini">mini.local</div></div></div></div>';
  document.body.appendChild(badged);
  const colors = {
    foreground: "#fff",
    foregroundMuted: "#aaa",
    surface0: "#111",
    surface1: "#222",
    surface2: "#333",
    accent: "#88f",
    accentForeground: "#fff",
    border: "#333",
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
  const badgeOf = (row: Element) =>
    Array.from(row.querySelectorAll("div")).find(
      (entry) => entry.querySelector("svg") && entry.textContent?.trim() === "mini.local",
    );
  const injected = document.querySelector('[data-toolkit-workspace="w"]')!;
  const badge = badgeOf(injected);
  expect(badge).not.toBeNull();
  expect(badge!.querySelector("svg")).not.toBeNull();
  expect(injected.textContent).toContain("mini.local");
  const kept = document.querySelector('[data-toolkit-workspace="badged"]')!;
  expect(kept.textContent).toContain("mini.local");
  expect(kept.textContent!.split("mini.local")).toHaveLength(2);
});
