import { Platform } from "react-native";
import type { Document, Element, MutationObserverApi, Window } from "../../chat-view/dom";

/**
 * 过渡方案 A2 的网页 DOM 适配：在 Paseo 原生「分叉消息」按钮旁注入「Fork对话」。
 *
 * 只依赖原生网页端的稳定标记：`agent-chat-scroll`（会话视口）、`turn-footer`（已完成轮次的
 * 底栏）、`assistant-fork-menu-trigger`（原生分叉按钮）、`data-history-row-id`（时间线行）
 * 与 `assistant-message`（AI 回复）。任何标记缺失时静默跳过，不影响原生界面。
 * 注入的节点都带 {@link MARK}，卸载时据此全部移除，界面回到未启用 A2 的状态。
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
const MAX_ANCHOR_TEXT = 2_000;
const ERROR_VISIBLE_MS = 6_000;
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

export interface ReplyBranchOptions {
  /** 按钮提示与无障碍标签。 */
  label: string;
  /** 无法在 DOM 中定位回复时的提示。 */
  unresolved: string;
  errorColor: string;
  onBranch(anchor: ReplyAnchor): Promise<void>;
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

function createIcon(doc: Document, trigger: Element): Element {
  const native = trigger.querySelector("svg");
  const size = native?.getAttribute("width") ?? "16";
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

interface Installation {
  count: number;
  options: ReplyBranchOptions;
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
    relabel(viewport, options);
    return () => release(viewport);
  }
  const doc = document!;
  const installation: Installation = { count: 1, options, cleanup: () => {} };
  const timers = new Set<ReturnType<typeof setTimeout>>();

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
    const triggerClass = trigger.getAttribute("class");
    if (triggerClass) button.setAttribute("class", triggerClass);
    // 用插件共享的悬浮提示（data-pb-tip），样式与原生「分叉消息」提示一致，
    // 不用浏览器原生 title，避免出现两层提示。
    button.setAttribute("data-pb-tip", installation.options.label);
    button.setAttribute("data-pb-tip-side", "top");
    button.setAttribute("aria-label", installation.options.label);
    Object.assign(button.style, { cursor: "pointer", opacity: "0.8" });
    button.appendChild(createIcon(doc, trigger));
    wrapper.appendChild(button);

    let busy = false;
    const run = async () => {
      if (busy) return;
      const currentFooter = button.closest(FOOTER_SELECTOR);
      const anchor = currentFooter ? resolveReplyAnchor(currentFooter, viewport) : undefined;
      if (!anchor) {
        showError(wrapper, installation.options.unresolved);
        return;
      }
      busy = true;
      button.setAttribute("aria-disabled", "true");
      Object.assign(button.style, { cursor: "progress", opacity: "0.4" });
      try {
        await installation.options.onBranch(anchor);
      } catch (error) {
        showError(wrapper, installation.options.describeError(error));
      } finally {
        busy = false;
        button.removeAttribute("aria-disabled");
        Object.assign(button.style, { cursor: "pointer", opacity: "0.8" });
      }
    };
    // 阻止事件冒泡到宿主的行级手势（折叠轮次、选择文本等）。
    const stop = (event: unknown) => (event as { stopPropagation(): void }).stopPropagation();
    button.addEventListener("mousedown", stop);
    button.addEventListener("pointerdown", stop);
    button.addEventListener("click", (event) => {
      stop(event);
      void run();
    });
    button.addEventListener("keydown", (event) => {
      const key = (event as { key?: string }).key;
      if (key !== "Enter" && key !== " ") return;
      (event as { preventDefault(): void }).preventDefault();
      stop(event);
      void run();
    });
    button.addEventListener("mouseenter", () => {
      if (!busy) button.style.opacity = "1";
    });
    button.addEventListener("mouseleave", () => {
      if (!busy) button.style.opacity = "0.8";
    });
    row.insertBefore(wrapper, slot.nextElementSibling);
  };

  let frame: number | undefined;
  const scan = () => {
    frame = undefined;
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
    for (const node of Array.from(viewport.querySelectorAll(`[${MARK}]`))) node.remove();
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
