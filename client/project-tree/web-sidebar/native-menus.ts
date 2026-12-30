import { Platform } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { Element, SidebarMutationObserver, WebDocument } from "../../platform/web/dom-types";
import { tr } from "../../platform/i18n";
import type { CatalogWorkspace } from "../../workbench/catalog";
import type { NativeProjectGroup } from "../../workbench/native-groups";
import {
  openNativeMenu,
  openNativeProjectCreate,
  openNativeWorkspaceMenu,
  revealAndTryOpenWorkspaceMenu,
} from "./native-bridge";
import { DEFAULT_MENU_GLYPH_PATH, createSvgPathIcon, type WorkspaceMenuExtra } from "./types";

declare const document: WebDocument;
declare const MutationObserver: SidebarMutationObserver;
declare const KeyboardEvent: new (
  type: string,
  options: { key: string; bubbles: boolean },
) => unknown;

interface NativeMenuEntryOptions {
  items: readonly WorkspaceMenuExtra[];
  border: string;
  foreground: string;
  muted: string;
  hover: string;
  attribute: string;
  testId?: string;
  first?: boolean;
  dismissOnClick?: boolean;
}

/** 统一封装向宿主原生菜单 portal 注入单项/多项菜单条目的逻辑（合并原 mountNativeMenuItem 与 mountWorkspaceMenuExtras）。 */
function mountNativeMenuEntries(options: NativeMenuEntryOptions): () => void {
  if (Platform.OS !== "web" || !options.items.length) return () => {};
  const entry = document.createElement("div");
  entry.setAttribute(options.attribute, "true");
  const separator = () => {
    const rule = document.createElement("div");
    rule.setAttribute("role", "separator");
    rule.setAttribute("aria-orientation", "horizontal");
    Object.assign(rule.style, {
      height: "1px",
      margin: "4px 0",
      background: options.border,
      flexShrink: "0",
    });
    return rule;
  };
  if (!options.first) entry.appendChild(separator());
  for (const item of options.items) {
    const button = document.createElement("button");
    button.setAttribute("type", "button");
    button.setAttribute("role", "menuitem");
    button.setAttribute("data-menu-item", "true");
    button.setAttribute("data-menu-disabled", item.disabled ? "true" : "false");
    if (options.items.length > 1 || options.dismissOnClick) {
      button.setAttribute("data-toolkit-workspace-menu-item", item.key);
    }
    button.setAttribute("tabindex", "-1");
    button.setAttribute("aria-label", item.label);
    if (item.disabled) {
      button.setAttribute("disabled", "true");
      button.setAttribute("aria-disabled", "true");
    }
    Object.assign(button.style, {
      display: "flex",
      alignItems: "center",
      gap: "8px",
      width: "calc(100% - 8px)",
      minHeight: "28px",
      margin: "0 4px",
      padding: "4px 8px",
      boxSizing: "border-box",
      border: "1px solid transparent",
      borderRadius: "6px",
      outline: "none",
      background: "transparent",
      color: options.foreground,
      font: "14px system-ui, sans-serif",
      lineHeight: "18px",
      textAlign: "left",
      cursor: item.disabled ? "default" : "pointer",
      opacity: item.disabled ? "0.45" : "1",
    });
    const glyph = createSvgPathIcon(item.glyph ?? DEFAULT_MENU_GLYPH_PATH, {
      size: 16,
      stroke: options.muted,
    });
    glyph.style.flexShrink = "0";
    button.appendChild(glyph);
    button.appendChild(document.createTextNode(item.label));
    const highlight = () => {
      if (!item.disabled) button.style.background = options.hover;
    };
    const clear = () => {
      button.style.background = "transparent";
    };
    button.addEventListener("mouseenter", highlight);
    button.addEventListener("focus", highlight);
    button.addEventListener("mouseleave", clear);
    button.addEventListener("blur", clear);
    button.addEventListener("click", (event) => {
      (event as { stopPropagation(): void }).stopPropagation();
      if (item.disabled) return;
      item.action();
      if (options.dismissOnClick) {
        try {
          document.body.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
          );
        } catch {
          /* The host owns dismissal on platforms without KeyboardEvent. */
        }
      }
    });
    entry.appendChild(button);
  }
  entry.appendChild(separator());
  let seen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const remove = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    observer.disconnect();
    entry.remove();
  };
  // The native menu mounts after the click, and React can drop injected rows on commit.
  // Keep each addition attached only to its matching native menu.
  const place = () => {
    const surface = Array.from(document.querySelectorAll('[data-menu-surface="true"]')).find(
      (candidate) =>
        options.testId
          ? Array.from(candidate.querySelectorAll("[data-testid]")).some(
              (item) => item.getAttribute("data-testid") === options.testId,
            )
          : candidate.querySelector('[data-testid^="sidebar-workspace-menu-"]'),
    );
    if (!surface) {
      if (seen) remove();
      return;
    }
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    seen = true;
    const items = Array.from(surface.querySelectorAll('[data-menu-item="true"]')).filter(
      (item) => !entry.contains(item),
    );
    const last = options.first ? items[0] : items[items.length - 1];
    const page = last?.parentElement;
    if (!page || (entry.parentElement === page && entry.nextElementSibling === last)) return;
    page.insertBefore(entry, last);
  };
  const observer = new MutationObserver(place);
  observer.observe(document.body, { childList: true, subtree: true });
  timer = setTimeout(() => {
    if (!seen) remove();
  }, 1000);
  place();
  return remove;
}

/** Opens the original menu, retaining native settings, removal confirmation and Host scope. */
export function openWorkbenchProjectMenu(
  value: unknown,
  group: NativeProjectGroup,
  colors: PluginTheme["colors"],
  organize: () => void,
  fail: (message: string) => void,
): (() => void) | undefined {
  if (Platform.OS !== "web") return;
  const anchor = value as Element | null;
  const row = Array.from(document.querySelectorAll('[data-testid^="sidebar-project-row-"]')).find(
    (entry) =>
      entry.getAttribute("data-testid") === `sidebar-project-row-${group.viewKey}` &&
      !entry.closest("[data-toolkit-project-tree]"),
  );
  if (!anchor || !row || !openNativeMenu(row, anchor)) return;
  const common = {
    border: colors.border,
    foreground: colors.foreground,
    muted: colors.foregroundMuted,
    hover: colors.surface2,
    attribute: "data-toolkit-project-menu-item",
    testId: `sidebar-project-menu-open-settings-${group.viewKey}`,
  };
  const close = () =>
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const create = mountNativeMenuEntries({
    ...common,
    first: true,
    items: [
      {
        key: "create-workspace",
        label: tr("新建 workspace"),
        glyph: "M12 5v14M5 12h14",
        action() {
          close();
          void new Promise((resolve) => setTimeout(resolve, 0))
            .then(() => openNativeProjectCreate(group))
            .then((opened) => {
              if (!opened) fail(tr("原生项目操作暂不可用，请切换原生视图后重试。"));
            })
            .catch((error) => fail(String(error)));
        },
      },
    ],
  });
  const settings = mountNativeMenuEntries({
    ...common,
    items: [
      {
        key: "organize",
        label: tr("分组与场景"),
        glyph: "M4 7h16M4 12h16M4 17h16",
        action() {
          close();
          organize();
        },
      },
    ],
  });
  return () => {
    create();
    settings();
  };
}

export function createNativeWorkspaceMenu(options: {
  workspace: CatalogWorkspace;
  groups: NativeProjectGroup[];
  colors: PluginTheme["colors"];
  workspaceMenuExtras?(): WorkspaceMenuExtra[];
  fallback(anchor: Element): void;
}) {
  let generation = 0;
  let disposed = false;
  let removeExtras: (() => void) | undefined;
  return {
    async open(anchor: Element) {
      if (Platform.OS !== "web" || disposed) return;
      const started = ++generation;
      removeExtras?.();
      removeExtras = undefined;
      const active = () => !disposed && started === generation && anchor.isConnected;
      const open = () => {
        if (!active() || !openNativeWorkspaceMenu(options.workspace, anchor)) return false;
        const items = options.workspaceMenuExtras?.() ?? [];
        if (items.length) {
          removeExtras = mountNativeMenuEntries({
            items,
            border: options.colors.border,
            foreground: options.colors.foreground,
            muted: options.colors.foregroundMuted,
            hover: options.colors.surface2,
            attribute: "data-toolkit-workspace-menu-extras",
            dismissOnClick: true,
          });
        }
        return true;
      };
      if (open()) return;
      // React retains ownership of native rows. Reveal them through their existing controls.
      const group = options.groups.find((entry) =>
        entry.members.some(
          (member) =>
            member.serverId === options.workspace.serverId &&
            member.projectId === options.workspace.projectId,
        ),
      );
      if (group) {
        const result = revealAndTryOpenWorkspaceMenu({
          group,
          tryOpen: open,
          active,
          excludeMirror: false,
        });
        const opened = typeof result === "boolean" ? result : await result;
        if (opened) return;
      }
      if (active()) options.fallback(anchor);
    },
    dispose() {
      disposed = true;
      generation++;
      removeExtras?.();
      removeExtras = undefined;
    },
  };
}
