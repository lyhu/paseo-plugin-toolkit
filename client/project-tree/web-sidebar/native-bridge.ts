import { Platform } from "react-native";
import type {
  Element,
  SidebarMutationObserver,
  WebDocument,
  WebWindow,
} from "../../platform/web/dom-types";
import type { CatalogWorkspace } from "../../workbench/catalog";
import type { NativeProjectGroup } from "../../workbench/native-groups";

declare const document: WebDocument;
declare const MutationObserver: SidebarMutationObserver;
declare const window: WebWindow;
declare const MouseEvent: new (
  type: string,
  options: {
    bubbles: boolean;
    cancelable: boolean;
    clientX: number;
    clientY: number;
    button: number;
  },
) => unknown;

export const SIDEBAR_LIST_SELECTOR = '[data-testid="sidebar-project-workspace-list-scroll"]';
export const SIDEBAR_FOOTER_SELECTOR = '[data-testid="sidebar-footer"]';
/** How far above the native list the sidebar column that carries its footer may sit. */
const SIDEBAR_COLUMN_DEPTH = 6;

export function indexNativeWorkspaceRows(): Map<string, Element> {
  return new Map(
    Array.from(document.querySelectorAll('[data-testid^="sidebar-workspace-row-"]'))
      .filter((entry) => !entry.closest("[data-toolkit-project-tree]"))
      .map((entry) => [entry.getAttribute("data-testid")!, entry]),
  );
}

/**
 * The native list each sidebar renders, and the column to mount the replacement tree into.
 * Paseo 0.16 wrapped the list in a sidebar-view slot and a toast region, so the footer no longer
 * sits one fixed level above it: climb until the column carrying the footer turns up, and refuse
 * an unknown layout rather than mounting into an arbitrary ancestor after a host upgrade.
 */
export function sidebarListSlots(): Array<{ native: Element; parent: Element }> {
  const slots: Array<{ native: Element; parent: Element }> = [];
  for (const scroller of Array.from(document.querySelectorAll(SIDEBAR_LIST_SELECTOR))) {
    const native = scroller.parentElement;
    const parent = native?.parentElement;
    if (!native || !parent) continue;
    let column: Element | null = parent;
    for (let depth = 0; column && depth < SIDEBAR_COLUMN_DEPTH; depth += 1) {
      if (column.querySelector(SIDEBAR_FOOTER_SELECTOR)) {
        slots.push({ native, parent });
        break;
      }
      column = column.parentElement;
    }
  }
  return slots;
}

export async function openNativeProjectCreate(
  group: NativeProjectGroup,
  active: () => boolean = () => true,
): Promise<boolean> {
  if (Platform.OS !== "web") return false;
  const expected = `sidebar-project-new-worktree-${group.viewKey}`;
  const find = () =>
    Array.from(document.querySelectorAll('[data-testid^="sidebar-project-new-worktree-"]')).find(
      (entry) =>
        entry.getAttribute("data-testid") === expected &&
        !entry.closest("[data-toolkit-project-tree]"),
    );
  const ready = (entry?: Element) =>
    !!entry &&
    entry.getAttribute("disabled") === null &&
    entry.getAttribute("aria-disabled") !== "true";
  let trigger = find();
  if (!trigger) return false;
  const row = Array.from(document.querySelectorAll('[data-testid^="sidebar-project-row-"]')).find(
    (entry) => entry.getAttribute("data-testid") === `sidebar-project-row-${group.viewKey}`,
  );
  let hovered = false;
  const event = (type: string) =>
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0, button: 0 });
  try {
    // Native TooltipTrigger disables this action until its project row is hovered.
    // Ask React to reveal it; never bypass an actual disabled/loading state.
    if (!ready(trigger) && row) {
      hovered = true;
      row.dispatchEvent(event("pointerover"));
      for (let frame = 0; frame < 3 && active() && !ready(trigger); frame += 1) {
        await new Promise((resolve) => setTimeout(resolve, 16));
        if (row.isConnected) row.dispatchEvent(event("pointerover"));
        trigger = find();
      }
    }
    if (!active() || !ready(trigger) || !trigger?.isConnected) return false;
    trigger.dispatchEvent(event("click"));
    return true;
  } finally {
    if (hovered && row?.isConnected) row.dispatchEvent(event("pointerout"));
  }
}

export function nativeWorkspaceRow(
  workspace: Pick<CatalogWorkspace, "serverId" | "id">,
): Element | undefined {
  const expected = `sidebar-workspace-row-${workspace.serverId}:${workspace.id}`;
  return Array.from(document.querySelectorAll('[data-testid^="sidebar-workspace-row-"]')).find(
    (entry) =>
      entry.getAttribute("data-testid") === expected &&
      !entry.closest("[data-toolkit-project-tree]"),
  );
}

let nativeMenuLayoutCleanup: (() => void) | undefined;

export function openNativeMenu(
  row: Element,
  anchor: Element,
  options: { alignEnd?: boolean; onClose?(): void } = {},
): boolean {
  nativeMenuLayoutCleanup?.();
  const rect = anchor.getBoundingClientRect();
  const opened = !row.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width,
      clientY: rect.bottom,
      button: 2,
    }),
  );
  if (!opened) return false;
  // A display:none native tree can leave its portaled menu's shared style hidden after
  // measurement. Only reveal this source's menu once native positioning has completed.
  const sourceId = row.getAttribute("data-testid") ?? "";
  const project = sourceId.startsWith("sidebar-project-row-");
  const key = sourceId.slice((project ? "sidebar-project-row-" : "sidebar-workspace-row-").length);
  const prefix = project ? "sidebar-project-menu-" : "sidebar-workspace-menu-";
  let seen = false;
  const cleanup = () => {
    observer.disconnect();
    clearTimeout(timer);
    if (nativeMenuLayoutCleanup === cleanup) nativeMenuLayoutCleanup = undefined;
    options.onClose?.();
  };
  const place = () => {
    if (!anchor.isConnected) {
      cleanup();
      return;
    }
    const menu = Array.from(document.querySelectorAll('[data-menu-surface="true"]')).find(
      (surface) =>
        Array.from(surface.querySelectorAll("[data-testid]")).some((item) => {
          const id = item.getAttribute("data-testid") ?? "";
          return id.startsWith(prefix) && id.endsWith(`-${key}`);
        }),
    );
    if (!menu) {
      if (seen) cleanup();
      return;
    }
    seen = true;
    if (Number.parseFloat(menu.style.top) > -9999 && menu.style.visibility !== "visible")
      menu.style.visibility = "visible";
    if (options.alignEnd && Number.parseFloat(menu.style.top) > -9999) {
      const width = menu.getBoundingClientRect().width;
      const left = `${Math.max(8, rect.right - width)}px`;
      if (width && menu.style.left !== left) menu.style.left = left;
    }
  };
  const observer = new MutationObserver(place);
  const timer = setTimeout(() => {
    if (!seen) cleanup();
  }, 1000);
  nativeMenuLayoutCleanup = cleanup;
  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  place();
  return true;
}

export function openNativeWorkspaceMenu(
  workspace: Pick<CatalogWorkspace, "serverId" | "id">,
  anchor: Element,
): boolean {
  if (Platform.OS !== "web") return false;
  const row = nativeWorkspaceRow(workspace);
  return row ? openNativeMenu(row, anchor) : false;
}

/** 折叠或分页的原生项目行可能暂未渲染目标工作区，通过点击原生展开/加载更多最多翻 20 页。
 * 当既无待展开项目也无「显示更多」按钮时直接同步返回 false，避免额外 microtask 延迟 fallback 菜单。
 */
export function revealAndTryOpenWorkspaceMenu(options: {
  group: NativeProjectGroup;
  tryOpen(): boolean;
  active(): boolean;
  excludeMirror?: boolean;
}): boolean | Promise<boolean> {
  const { group, tryOpen, active, excludeMirror = true } = options;
  const find = (prefix: string) =>
    Array.from(document.querySelectorAll(`[data-testid^="${prefix}"]`)).find(
      (entry) =>
        entry.getAttribute("data-testid") === `${prefix}${group.viewKey}` &&
        (!excludeMirror || !entry.closest("[data-toolkit-project-tree]")),
    );
  const click = (entry: Element) =>
    entry.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        clientX: 0,
        clientY: 0,
        button: 0,
      }),
    );
  const continueAsync = async (startPage: number): Promise<boolean> => {
    for (let page = startPage; page < 20 && active(); page++) {
      if (tryOpen()) return true;
      const next = find("sidebar-project-show-more-");
      if (!next) break;
      click(next);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return false;
  };
  const project = find("sidebar-project-row-");
  if (project && !find("sidebar-workspace-list-")) {
    click(project);
    return new Promise((resolve) => setTimeout(resolve, 0)).then(() => continueAsync(0));
  }
  if (!active()) return false;
  if (tryOpen()) return true;
  const next = find("sidebar-project-show-more-");
  if (!next) return false;
  click(next);
  return new Promise((resolve) => setTimeout(resolve, 0)).then(() => continueAsync(1));
}

/** A native project may be collapsed or paginated even while its card lists every workspace. */
export async function openWorkbenchWorkspaceMenu(
  value: unknown,
  workspace: CatalogWorkspace,
  group?: NativeProjectGroup,
): Promise<boolean> {
  if (Platform.OS !== "web") return false;
  const anchor = value as Element | null;
  if (!anchor) return false;
  if (openNativeWorkspaceMenu(workspace, anchor)) return true;
  if (!group) return false;
  return await revealAndTryOpenWorkspaceMenu({
    group,
    tryOpen: () => openNativeWorkspaceMenu(workspace, anchor),
    active: () => anchor.isConnected,
    excludeMirror: true,
  });
}

export function readWindowComputedBg(node: Element): string {
  return window.getComputedStyle(node).backgroundColor;
}
