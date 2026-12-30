import type { PluginTheme } from "@getpaseo/plugin";
import type { Element, WebDocument, WebWindow } from "../../platform/web/dom-types";
import type { SidebarMountState, SidebarRenderState } from "./state";
import { createButton, createElement, createGlyph, type GlyphKind } from "./types";

declare const document: WebDocument;
declare const window: WebWindow;

export interface SidebarMenuItem {
  label: string;
  icon: GlyphKind;
  action(): void;
  disabled?: boolean;
  separatorBefore?: boolean;
  checked?: boolean;
  checkRole?: "checkbox";
}

export function createSidebarMenuController(options: {
  container: Element;
  mountState: SidebarMountState;
  renderState: SidebarRenderState;
  colors: PluginTheme["colors"];
  rerender(): void;
}) {
  const { container, mountState, renderState, colors, rerender } = options;

  const showPanel = (anchor: Element, height: number) => {
    mountState.menuCleanup?.();
    const owner = anchor.closest("[data-toolkit-tree-row]:not([data-toolkit-workspace])");
    const ownerId = owner?.getAttribute("data-toolkit-tree-row") ?? undefined;
    const actionKind = anchor.getAttribute("data-toolkit-row-action");
    const anchorLabel = anchor.getAttribute("aria-label");
    renderState.menuOwnerId = ownerId;
    if (owner) {
      owner.setAttribute("data-toolkit-menu-open", "true");
      owner.style.background = colors.surface1;
    }
    anchor.setAttribute("aria-expanded", "true");
    const overlay = createElement("div", document.body);
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      zIndex: "99999",
      background: "transparent",
    });
    const menu = createElement("div", document.body);
    const close = () => {
      if (mountState.menuCleanup !== close) return;
      menu.remove();
      overlay.remove();
      mountState.menuCleanup = undefined;
      renderState.menuOwnerId = undefined;
      if (owner) {
        owner.removeAttribute("data-toolkit-menu-open");
        owner.style.background =
          owner.getAttribute("data-toolkit-hovered") === "true" ? colors.surface1 : "transparent";
      }
      anchor.setAttribute("aria-expanded", "false");
      if (anchor.isConnected) anchor.focus();
      if (renderState.refreshPending) {
        void Promise.resolve().then(() => {
          if (
            mountState.renderState !== renderState ||
            !container.isConnected ||
            !renderState.refreshPending
          )
            return;
          const restoreFocus = document.activeElement === anchor;
          rerender();
          if (restoreFocus && !anchor.isConnected) {
            const nextOwner = ownerId
              ? Array.from(container.querySelectorAll("[data-toolkit-tree-row]")).find(
                  (row) => row.getAttribute("data-toolkit-tree-row") === ownerId,
                )
              : undefined;
            const nextAnchor =
              nextOwner && actionKind
                ? Array.from(nextOwner.querySelectorAll("[data-toolkit-row-action]")).find(
                    (entry) => entry.getAttribute("data-toolkit-row-action") === actionKind,
                  )
                : Array.from(container.querySelectorAll("[aria-label]")).find(
                    (entry) => entry.getAttribute("aria-label") === anchorLabel,
                  );
            nextAnchor?.focus();
          }
        });
      }
    };
    mountState.menuCleanup = close;
    overlay.addEventListener("click", close);
    const rect = anchor.getBoundingClientRect();
    Object.assign(menu.style, {
      position: "fixed",
      left: `${Math.max(8, Math.min(window.innerWidth - 256, rect.left + rect.width - 240))}px`,
      top: `${Math.max(8, Math.min(window.innerHeight - height - 16, rect.bottom + 4))}px`,
      width: "240px",
      maxHeight: `${Math.max(120, window.innerHeight - 32)}px`,
      overflowY: "auto",
      display: "flex",
      flexDirection: "column",
      zIndex: "100000",
      padding: "4px",
      border: `1px solid ${colors.border}`,
      borderRadius: "8px",
      background: colors.surface1,
      // This portal is outside the sidebar's themed text inheritance.
      color: colors.foreground,
      font: "14px system-ui, sans-serif",
      lineHeight: "20px",
      boxShadow: "0 8px 24px #0003",
    });
    menu.setAttribute("role", "menu");
    menu.addEventListener("keydown", (event) => {
      if ((event as { key: string }).key === "Escape") close();
    });
    return { menu, close };
  };

  const showMenu = (anchor: Element, items: SidebarMenuItem[]) => {
    const separators = items.filter((item, index) => index > 0 && item.separatorBefore).length;
    const { menu, close } = showPanel(anchor, items.length * 28 + separators * 9 + 8);
    let first: Element | undefined;
    const enabled: Element[] = [];
    let active: Element | undefined;
    const highlight = (entry?: Element) => {
      active = entry;
      for (const option of enabled)
        option.style.background = option === entry ? colors.surface2 : "transparent";
    };
    for (const item of items) {
      if (item.separatorBefore && item !== items[0]) {
        const separator = createElement("div", menu);
        separator.setAttribute("role", "separator");
        separator.setAttribute("aria-orientation", "horizontal");
        Object.assign(separator.style, {
          height: "1px",
          flexShrink: "0",
          background: colors.border,
          margin: "4px -4px",
        });
      }
      const entry = createButton(
        menu,
        "",
        () => {
          close();
          item.action();
        },
        colors,
        false,
      );
      entry.setAttribute(
        "role",
        item.checked === undefined
          ? "menuitem"
          : item.checkRole === "checkbox"
            ? "menuitemcheckbox"
            : "menuitemradio",
      );
      if (item.checked !== undefined) entry.setAttribute("aria-checked", String(item.checked));
      entry.setAttribute("aria-label", item.label);
      const leading = createGlyph(entry, item.icon);
      leading.style.flexShrink = "0";
      leading.style.color = colors.foregroundMuted;
      createElement("span", entry, item.label);
      Object.assign(entry.style, {
        display: "flex",
        alignItems: "center",
        gap: "8px",
        minHeight: "28px",
        flexShrink: "0",
        padding: "4px 8px",
        border: "1px solid transparent",
        boxSizing: "border-box",
        lineHeight: "18px",
        outline: "none",
      });
      if (item.disabled) {
        entry.setAttribute("disabled", "true");
        entry.style.opacity = ".5";
      } else {
        first ??= entry;
        enabled.push(entry);
        entry.addEventListener("mouseenter", () => highlight(entry));
        entry.addEventListener("focus", () => highlight(entry));
        const clear = () => {
          if (active === entry) highlight();
        };
        entry.addEventListener("mouseleave", clear);
        entry.addEventListener("blur", clear);
      }
    }
    menu.addEventListener("keydown", (event) => {
      const input = event as { key: string; preventDefault(): void };
      if (!enabled.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(input.key)) return;
      input.preventDefault();
      const index = enabled.findIndex((entry) => entry === document.activeElement);
      const next =
        input.key === "Home"
          ? 0
          : input.key === "End"
            ? enabled.length - 1
            : input.key === "ArrowDown"
              ? (index + 1) % enabled.length
              : index < 0
                ? enabled.length - 1
                : (index - 1 + enabled.length) % enabled.length;
      enabled[next]?.focus();
    });
    first?.focus();
  };

  return { showMenu };
}
