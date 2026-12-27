import { Platform } from "react-native";
import type { Document, Element, MutationObserverApi, Window } from "../../chat-view/dom";

/**
 * 过渡方案 A2 的网页 DOM 适配：在 Paseo 原生「分叉消息」按钮旁注入「Fork对话」，点按弹出
 * 「分叉到新标签页 / 分叉到新工作区」快捷菜单（与原生分叉菜单的两项一致）。
 *
 * 只依赖原生网页端的稳定标记：`agent-chat-scroll`（会话视口）、`turn-footer`（已完成轮次的
 * 底栏）、`turn-working-indicator`（运行中轮次）、`assistant-fork-menu-trigger`（原生分叉按钮）、
 * `data-history-row-id`（时间线行）与 `assistant-message`（AI 回复）。任何标记缺失时静默跳过，
 * 不影响原生界面。视口中有运行中的轮次时不显示任何按钮，会话结束后再补上。
 * 注入的节点（含挂在 body 上的菜单）都带 {@link MARK}，卸载时据此全部移除，界面回到未启用 A2 的状态。
 */

declare const document: Document | undefined;
declare const window: Window;
declare const MutationObserver: new (callback: () => void) => MutationObserverApi;

type DomElement = Element & {
  compareDocumentPosition(other: Element): number;
};

const SCROLL_SELECTOR = '[data-testid="agent-chat-scroll"]';
const FOOTER_SELECTOR = '[data-testid="turn-footer"]';
const WORKING_SELECTOR = '[data-testid="turn-working-indicator"]';
const FORK_TRIGGER_SELECTOR = '[data-testid="assistant-fork-menu-trigger"]';
const ROW_SELECTOR = "[data-history-row-id]";
const ASSISTANT_SELECTOR = '[data-testid="assistant-message"]';
const SVG_NS = "http://www.w3.org/2000/svg";
/** 注入节点标记，卸载时据此移除。 */
export const MARK = "data-toolkit-reply-branch";
const ERROR_MARK = "data-toolkit-reply-branch-error";
const ITEM_MARK = "data-toolkit-reply-branch-item";
const MAX_ANCHOR_TEXT = 2_000;
const ERROR_VISIBLE_MS = 6_000;
const MENU_GAP = 4;
const MENU_MARGIN = 8;
/** `Node.DOCUMENT_POSITION_FOLLOWING`。 */
const FOLLOWING = 4;
/** lucide `git-branch-plus`，与原生分叉的 `split` 图标区分。 */
const ICON_PATHS = [
  "M6 3v12",
  "M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M15 6a9 9 0 0 0-9 9",
  "M18 15v6",
  "M21 18h-6",
];

export interface ReplyAnchor {
  rowId: string;
  text?: string;
}

/** 菜单两项，与原生分叉菜单一致。 */
export type ReplyBranchTarget = "tab" | "workspace";
const TARGETS: readonly ReplyBranchTarget[] = ["tab", "workspace"];

export interface ReplyBranchMenuColors {
  surface: string;
  border: string;
  foreground: string;
  hover: string;
}

export interface ReplyBranchOptions {
  /** 按钮提示与无障碍标签。 */
  label: string;
  /** 菜单项文字。 */
  menu: Record<ReplyBranchTarget, string>;
  colors: ReplyBranchMenuColors;
  fontSize: number;
  /** 无法在 DOM 中定位回复时的提示。 */
  unresolved: string;
  errorColor: string;
  onBranch(anchor: ReplyAnchor, target: ReplyBranchTarget): Promise<void>;
  describeError(error: unknown): string;
}

function isWeb(): boolean {
  return Platform.OS === "web" && typeof document !== "undefined";
}

/** 从输入框旁的锚点向上查找同一会话面板中唯一的时间线视口；分屏时不会跨面板误取。 */
export function findAgentViewport(anchor: unknown): Element | undefined {
  if (!isWeb()) return undefined;
  let element = anchor as Element | null;
  const direct = element?.closest?.(SCROLL_SELECTOR);
  if (direct) return direct;
  while (element) {
    const scrolls = element.querySelectorAll(SCROLL_SELECTOR);
    if (scrolls.length === 1) return scrolls[0];
    if (scrolls.length > 1) return undefined;
    element = element.parentElement;
  }
  return undefined;
}

/**
 * 定位底栏所属的 AI 回复：底栏位于某一行内时，从该行（只取底栏之前的回复）向上查找；
 * 位于视口底部辅助区（最新一轮）时，从最后一行向上查找。
 */
export function resolveReplyAnchor(footer: Element, viewport: Element): ReplyAnchor | undefined {
  const rows = Array.from(viewport.querySelectorAll(ROW_SELECTOR));
  const ownRow = footer.closest(ROW_SELECTOR);
  let index = ownRow ? rows.indexOf(ownRow) : rows.length - 1;
  for (; index >= 0; index--) {
    const row = rows[index]!;
    const replies = Array.from(row.querySelectorAll(ASSISTANT_SELECTOR)).filter(
      (reply) =>
        row !== ownRow || ((reply as DomElement).compareDocumentPosition(footer) & FOLLOWING) !== 0,
    );
    const reply = replies[replies.length - 1];
    if (!reply) continue;
    const rowId = row.getAttribute("data-history-row-id");
    if (!rowId) return undefined;
    const text = reply.textContent?.trim().slice(0, MAX_ANCHOR_TEXT);
    return text ? { rowId, text } : { rowId };
  }
  return undefined;
}

function createIcon(
  doc: Document,
  native: Element | null | undefined,
  fallbackSize = "16",
): Element {
  const size = native?.getAttribute("width") ?? fallbackSize;
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", size);
  svg.setAttribute("height", native?.getAttribute("height") ?? size);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", native?.getAttribute("stroke") ?? "currentColor");
  svg.setAttribute("stroke-width", native?.getAttribute("stroke-width") ?? "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ICON_PATHS) {
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

type DomEvent = {
  key?: string;
  target?: unknown;
  preventDefault(): void;
  stopPropagation(): void;
};

interface OpenMenu {
  button: Element;
  pending: boolean;
  dispose(): void;
}

interface Installation {
  count: number;
  options: ReplyBranchOptions;
  closeMenu(force?: boolean): void;
  cleanup(): void;
}

const installations = new Map<Element, Installation>();

/**
 * 为视口内每个已完成轮次的原生分叉按钮旁注入「Fork对话」。时间线行会随虚拟列表反复
 * 挂载与卸载，因此监听视口子树变化并按帧批量补齐；同一视口重复安装时共享一份注入。
 */
export function installReplyBranchButtons(
  viewport: Element,
  options: ReplyBranchOptions,
): () => void {
  if (!isWeb()) return () => {};
  const existing = installations.get(viewport);
  if (existing) {
    existing.count += 1;
    existing.options = options;
    existing.closeMenu();
    relabel(viewport, options);
    return () => release(viewport);
  }
  const doc = document!;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let menu: OpenMenu | undefined;
  const closeMenu = (force = false) => {
    if (!menu || (menu.pending && !force)) return;
    const current = menu;
    menu = undefined;
    current.dispose();
  };
  const installation: Installation = { count: 1, options, closeMenu, cleanup: () => {} };

  const showError = (wrapper: Element, message: string) => {
    wrapper.parentElement?.querySelector(`[${ERROR_MARK}]`)?.remove();
    const note = doc.createElement("span");
    note.setAttribute(MARK, "error");
    note.setAttribute(ERROR_MARK, "true");
    note.setAttribute("role", "status");
    note.textContent = message;
    Object.assign(note.style, {
      color: installation.options.errorColor,
      fontSize: "12px",
      marginLeft: "6px",
      alignSelf: "center",
    });
    wrapper.parentElement?.insertBefore(note, wrapper.nextElementSibling);
    const timer = setTimeout(() => {
      timers.delete(timer);
      note.remove();
    }, ERROR_VISIBLE_MS);
    timers.add(timer);
  };

  const setTriggerBusy = (button: Element, busy: boolean) => {
    if (busy) button.setAttribute("aria-disabled", "true");
    else button.removeAttribute("aria-disabled");
    Object.assign(
      button.style,
      busy ? { cursor: "progress", opacity: "0.4" } : { cursor: "pointer", opacity: "0.8" },
    );
  };

  /** 在按钮下方（空间不足时上方）弹出快捷菜单，选中后才创建分支。 */
  const openMenu = (button: Element, wrapper: Element, focusFirst: boolean) => {
    if (menu?.button === button) {
      closeMenu();
      return;
    }
    closeMenu();
    if (button.getAttribute("aria-disabled") === "true") return;
    const footer = button.closest(FOOTER_SELECTOR);
    const anchor = footer ? resolveReplyAnchor(footer, viewport) : undefined;
    if (!anchor) {
      showError(wrapper, installation.options.unresolved);
      return;
    }
    const { colors, fontSize } = installation.options;
    const root = doc.createElement("div");
    root.setAttribute(MARK, "menu");
    root.setAttribute("role", "menu");
    root.setAttribute("data-testid", "toolkit-reply-branch-menu");
    Object.assign(root.style, {
      position: "fixed",
      zIndex: "10000",
      top: "0px",
      left: "0px",
      visibility: "hidden",
      minWidth: "220px",
      boxSizing: "border-box",
      padding: "4px",
      display: "flex",
      flexDirection: "column",
      gap: "2px",
      background: colors.surface,
      color: colors.foreground,
      border: `1px solid ${colors.border}`,
      borderRadius: "8px",
      boxShadow: "0 6px 20px rgba(0, 0, 0, 0.18)",
      fontSize: `${fontSize}px`,
    });
    const items = TARGETS.map((target) => {
      const item = doc.createElement("div");
      item.setAttribute(ITEM_MARK, target);
      item.setAttribute("role", "menuitem");
      item.setAttribute("tabindex", "-1");
      item.setAttribute(
        "data-testid",
        `toolkit-reply-branch-${target === "tab" ? "new-tab" : "new-workspace"}`,
      );
      Object.assign(item.style, {
        display: "flex",
        alignItems: "center",
        gap: "8px",
        minHeight: "32px",
        boxSizing: "border-box",
        padding: "4px 8px",
        borderRadius: "6px",
        cursor: "pointer",
        userSelect: "none",
        whiteSpace: "nowrap",
        outline: "none",
      });
      item.appendChild(createIcon(doc, null));
      const text = doc.createElement("span");
      text.textContent = installation.options.menu[target];
      item.appendChild(text);
      const highlight = (on: boolean) => {
        if (state.pending) return;
        item.style.background = on ? installation.options.colors.hover : "transparent";
      };
      item.addEventListener("mouseenter", () => highlight(true));
      item.addEventListener("mouseleave", () => highlight(false));
      item.addEventListener("focus", () => highlight(true));
      item.addEventListener("blur", () => highlight(false));
      item.addEventListener("click", (event) => {
        (event as DomEvent).stopPropagation();
        void select(target);
      });
      root.appendChild(item);
      return { target, item };
    });

    const state: OpenMenu = {
      button,
      pending: false,
      dispose: () => {
        doc.removeEventListener("pointerdown", onOutside, true);
        doc.removeEventListener("mousedown", onOutside, true);
        doc.removeEventListener("scroll", onScroll, true);
        window.removeEventListener("resize", onScroll);
        root.remove();
        button.setAttribute("aria-expanded", "false");
      },
    };

    const select = async (target: ReplyBranchTarget) => {
      if (state.pending || menu !== state) return;
      state.pending = true;
      for (const entry of items) {
        if (entry.target === target) {
          entry.item.setAttribute("aria-busy", "true");
          entry.item.style.cursor = "progress";
          entry.item.style.background = installation.options.colors.hover;
        } else {
          entry.item.setAttribute("aria-disabled", "true");
          Object.assign(entry.item.style, { opacity: "0.5", cursor: "default" });
        }
      }
      setTriggerBusy(button, true);
      try {
        await installation.options.onBranch(anchor, target);
        closeMenu(true);
      } catch (error) {
        closeMenu(true);
        showError(wrapper, installation.options.describeError(error));
      } finally {
        setTriggerBusy(button, false);
      }
    };

    const focusItem = (delta: number) => {
      const active = (doc as unknown as { activeElement?: unknown }).activeElement;
      const index = items.findIndex((entry) => entry.item === active);
      const next = (index + delta + items.length) % items.length;
      items[index < 0 && delta < 0 ? items.length - 1 : next]!.item.focus();
    };
    root.addEventListener("keydown", (event) => {
      const domEvent = event as DomEvent;
      const key = domEvent.key;
      if (key === "ArrowDown" || key === "ArrowUp") {
        domEvent.preventDefault();
        focusItem(key === "ArrowDown" ? 1 : -1);
      } else if (key === "Enter" || key === " ") {
        domEvent.preventDefault();
        const active = (doc as unknown as { activeElement?: unknown }).activeElement;
        const entry = items.find((candidate) => candidate.item === active);
        if (entry) void select(entry.target);
      } else if (key === "Escape") {
        domEvent.preventDefault();
        closeMenu();
        button.focus();
      } else if (key === "Tab") {
        closeMenu();
      }
      domEvent.stopPropagation();
    });
    // 阻止事件冒泡到宿主的全局手势。
    const stop = (event: unknown) => (event as DomEvent).stopPropagation();
    root.addEventListener("mousedown", stop);
    root.addEventListener("pointerdown", stop);

    const onOutside = (event: unknown) => {
      const target = (event as DomEvent).target;
      if (root.contains(target) || button.contains(target)) return;
      closeMenu();
    };
    const onScroll = (event: unknown) => {
      if (root.contains((event as DomEvent).target)) return;
      closeMenu();
    };

    menu = state;
    doc.body.appendChild(root);
    const rect = button.getBoundingClientRect();
    const size = root.getBoundingClientRect();
    let top = rect.bottom + MENU_GAP;
    if (
      top + size.height > window.innerHeight - MENU_MARGIN &&
      rect.top - MENU_GAP - size.height >= MENU_MARGIN
    )
      top = rect.top - MENU_GAP - size.height;
    const left = Math.max(
      MENU_MARGIN,
      Math.min(rect.left, window.innerWidth - size.width - MENU_MARGIN),
    );
    Object.assign(root.style, { top: `${top}px`, left: `${left}px`, visibility: "visible" });
    button.setAttribute("aria-expanded", "true");
    doc.addEventListener("pointerdown", onOutside, true);
    doc.addEventListener("mousedown", onOutside, true);
    doc.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    if (focusFirst) items[0]!.item.focus();
  };

  const decorate = (footer: Element) => {
    if (footer.querySelector(`[${MARK}]`) || footer.querySelector(WORKING_SELECTOR)) return;
    const trigger = footer.querySelector(FORK_TRIGGER_SELECTOR);
    const slot = trigger?.parentElement;
    const row = slot?.parentElement;
    if (!trigger || !slot || !row) return;
    const wrapper = doc.createElement("div");
    wrapper.setAttribute(MARK, "slot");
    const slotClass = slot.getAttribute("class");
    if (slotClass) wrapper.setAttribute("class", slotClass);
    const button = doc.createElement("div");
    button.setAttribute(MARK, "trigger");
    button.setAttribute("data-testid", "toolkit-reply-branch-trigger");
    button.setAttribute("role", "button");
    button.setAttribute("tabindex", "0");
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    const triggerClass = trigger.getAttribute("class");
    if (triggerClass) button.setAttribute("class", triggerClass);
    // 用插件共享的悬浮提示（data-pb-tip），样式与原生「分叉消息」提示一致，
    // 不用浏览器原生 title，避免出现两层提示。
    button.setAttribute("data-pb-tip", installation.options.label);
    button.setAttribute("data-pb-tip-side", "top");
    button.setAttribute("aria-label", installation.options.label);
    Object.assign(button.style, { cursor: "pointer", opacity: "0.8" });
    button.appendChild(createIcon(doc, trigger.querySelector("svg")));
    wrapper.appendChild(button);

    // 阻止事件冒泡到宿主的行级手势（折叠轮次、选择文本等）。
    const stop = (event: unknown) => (event as DomEvent).stopPropagation();
    button.addEventListener("mousedown", stop);
    button.addEventListener("pointerdown", stop);
    button.addEventListener("click", (event) => {
      stop(event);
      openMenu(button, wrapper, false);
    });
    button.addEventListener("keydown", (event) => {
      const domEvent = event as DomEvent;
      if (domEvent.key !== "Enter" && domEvent.key !== " " && domEvent.key !== "ArrowDown") return;
      domEvent.preventDefault();
      stop(event);
      openMenu(button, wrapper, true);
    });
    button.addEventListener("mouseenter", () => {
      if (button.getAttribute("aria-disabled") !== "true") button.style.opacity = "1";
    });
    button.addEventListener("mouseleave", () => {
      if (button.getAttribute("aria-disabled") !== "true") button.style.opacity = "0.8";
    });
    row.insertBefore(wrapper, slot.nextElementSibling);
  };

  const removeInjected = () => {
    closeMenu(true);
    for (const node of Array.from(viewport.querySelectorAll(`[${MARK}]`))) node.remove();
  };

  let frame: number | undefined;
  const scan = () => {
    frame = undefined;
    // 会话仍在运行时整体隐藏，结束后再补上；进行中的分支请求不受影响，由其自行收尾。
    if (viewport.querySelector(WORKING_SELECTOR)) {
      if (!menu?.pending) removeInjected();
      return;
    }
    for (const footer of Array.from(viewport.querySelectorAll(FOOTER_SELECTOR))) decorate(footer);
  };
  const observer = new MutationObserver(() => {
    if (frame === undefined) frame = window.requestAnimationFrame(scan);
  });
  observer.observe(viewport, { childList: true, subtree: true });
  scan();
  installation.cleanup = () => {
    observer.disconnect();
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    removeInjected();
  };
  installations.set(viewport, installation);
  return () => release(viewport);
}

function relabel(viewport: Element, options: ReplyBranchOptions) {
  for (const button of Array.from(viewport.querySelectorAll(`[${MARK}="trigger"]`))) {
    button.setAttribute("data-pb-tip", options.label);
    button.setAttribute("aria-label", options.label);
  }
}

function release(viewport: Element) {
  const installation = installations.get(viewport);
  if (!installation) return;
  installation.count -= 1;
  if (installation.count > 0) return;
  installations.delete(viewport);
  installation.cleanup();
}

/** 移除全部注入（功能关闭或插件卸载时兜底调用）。 */
export function removeAllReplyBranchButtons() {
  for (const [viewport, installation] of Array.from(installations)) {
    installations.delete(viewport);
    installation.cleanup();
  }
}
