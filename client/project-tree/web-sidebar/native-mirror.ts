import { Platform } from "react-native";
import type { PluginTheme } from "@getpaseo/plugin";
import type { Element, SidebarMutationObserver, WebWindow } from "../../platform/web/dom-types";
import { createElement, createHostBadge } from "./types";

declare const MutationObserver: SidebarMutationObserver;
declare const window: WebWindow;

interface MirroredAnimation {
  effect: {
    getKeyframes(): Record<string, unknown>[];
    getTiming(): Record<string, unknown>;
  } | null;
  startTime: number | null;
  cancel(): void;
}
type AnimatedElement = Element & {
  getAnimations?(): MirroredAnimation[];
  animate?(
    keyframes: Record<string, unknown>[],
    timing: Record<string, unknown>,
  ): MirroredAnimation;
};

/** Mirror presentation only; React retains ownership of the original row and its menu handlers. */
export function mirrorNativeWorkspace(
  source: Element,
  target: Element,
  onState?: (selected: boolean, background: string) => void,
  decorate?: (clone: Element) => void,
) {
  if (Platform.OS !== "web") return () => {};
  let animations: MirroredAnimation[] = [];
  const clearAnimations = () => {
    for (const animation of animations) animation.cancel();
    animations = [];
  };
  const paint = () => {
    clearAnimations();
    const clone = (source as Element & { cloneNode(deep: boolean): Element }).cloneNode(true);
    // cloneNode omits the Web Animations driving native status rings. Keep their shared epoch.
    const originals = [source, ...Array.from(source.querySelectorAll("*"))] as AnimatedElement[];
    const copies = [clone, ...Array.from(clone.querySelectorAll("*"))] as AnimatedElement[];
    originals.forEach((original, index) => {
      for (const animation of original.getAnimations?.() ?? []) {
        if (!animation.effect) continue;
        const copy = copies[index]?.animate?.(
          animation.effect.getKeyframes(),
          animation.effect.getTiming(),
        );
        if (copy) {
          copy.startTime = animation.startTime;
          animations.push(copy);
        }
      }
    });
    decorate?.(clone);
    // Test ids are stripped below. Keep a stable hook so the row can hide the
    // recent-activity time while its overflow button is showing.
    for (const time of Array.from(
      clone.querySelectorAll('[data-testid="sidebar-workspace-timestamp"]'),
    ))
      time.setAttribute("data-toolkit-workspace-time", "true");
    for (const control of Array.from(
      // The standalone archive control existed before archiving moved into the kebab menu; both
      // selectors are cheap to match and keep older mirrors free of the trailing buttons.
      clone.querySelectorAll(
        '[data-testid^="sidebar-workspace-kebab-"],[data-testid^="sidebar-workspace-archive-"]',
      ),
    ))
      control.remove();
    for (const entry of [
      clone,
      ...Array.from(clone.querySelectorAll("[data-testid],[id],[tabindex]")),
    ]) {
      entry.removeAttribute("data-testid");
      entry.removeAttribute("id");
      entry.setAttribute("tabindex", "-1");
    }
    clone.setAttribute("aria-hidden", "true");
    clone.style.width = "100%";
    // The shared row owns the backdrop, including the trailing menu button.
    // Selection lives on this trigger; descendants keep their own fills.
    const selected = source.getAttribute("aria-selected") === "true";
    const background = window.getComputedStyle(source).backgroundColor;
    clone.style.background = "transparent";
    onState?.(selected, background);
    target.textContent = "";
    target.appendChild(clone);
  };
  paint();
  const observer = new MutationObserver(paint);
  observer.observe(source, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  return () => {
    observer.disconnect();
    clearAnimations();
  };
}

/**
 * 原生只在侧栏同时展示多个 Host 时才画 host 徽标，而工作台始终跨 Host 合并显示。
 * 克隆行里没有徽标时，按原生 meta 行的样式补一行「服务器图标 + 主机名」。
 */
export function ensureHostBadge(
  clone: Element,
  workspaceName: string,
  hostLabel: string,
  colors: PluginTheme["colors"],
): void {
  if (clone.querySelector('[data-testid^="host-badge-"]')) return;
  const title = Array.from(clone.querySelectorAll("div"))
    .filter((entry) => !entry.firstElementChild && entry.textContent?.trim() === workspaceName)
    .pop();
  const titleRow = title?.parentElement;
  const column = titleRow?.parentElement;
  if (!titleRow || !column) return;
  const existing = titleRow.nextElementSibling;
  const meta = existing ?? createElement("div", column);
  if (existing) {
    const separator = createElement("span", meta, "·");
    Object.assign(separator.style, {
      color: colors.foregroundMuted,
      fontSize: "12px",
      lineHeight: "16px",
      flexShrink: "0",
    });
  } else {
    Object.assign(meta.style, {
      display: "flex",
      alignItems: "center",
      gap: "6px",
      minWidth: "0",
      marginTop: "1px",
    });
  }
  createHostBadge(meta, hostLabel, colors);
}
