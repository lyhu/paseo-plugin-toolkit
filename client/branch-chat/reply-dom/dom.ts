import { Platform } from "react-native";
import { findUniqueInPane } from "../../platform/host-page/pane-probe";
import type { Document, Element, MutationObserverApi, Window } from "../../platform/web/dom-types";

/**
 * 过渡方案 A2 的网页 DOM 适配：在 Paseo 原生「分叉消息」按钮旁注入「Fork对话」，点按弹出
 * 「分叉到新标签页 / 分叉到新工作区」快捷菜单（与原生分叉菜单的两项一致）。
 *
 * 只依赖原生网页端的稳定标记：`agent-chat-scroll`（会话视口）、`turn-footer`（已完成轮次的
 * 底栏）、`turn-working-indicator`（运行中轮次）、`assistant-fork-menu-trigger`（原生分叉按钮）、
 * `data-history-row-id`（时间线行）与 `assistant-message`（AI 回复）。任何标记缺失时静默跳过，
 * 不影响原生界面。回答仍在输出时，只有正在输出的这一轮不显示按钮（结束后与复制按钮同一帧出现），
 * 前面已完成轮次的按钮保持可见；运行中底栏里的原生分叉按钮（部分 Paseo 版本才有）也先隐藏，
 * 见 {@link IN_FLIGHT_FORK_STYLE}。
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
/**
 * 部分 Paseo 版本（如 0.22.4）在运行中的底栏加载圈旁也放了原生分叉按钮，比复制按钮早出现。
 * A2 启用期间用一条样式规则把它藏起来，等回答结束后与复制按钮一起出现；关闭 A2 时移除规则。
 * 上游版本已不在运行中底栏放分叉按钮，规则随之不再匹配任何元素。
 */
// 两条独立规则：不支持 `:has()` 的环境只丢弃第一条，仍会隐藏按钮本身。
const IN_FLIGHT_FORK_STYLE = [
  `${WORKING_SELECTOR} :has(> ${FORK_TRIGGER_SELECTOR}) { display: none !important; }`,
  `${WORKING_SELECTOR} ${FORK_TRIGGER_SELECTOR} { display: none !important; }`,
].join("\n");
const STYLE_MARK_VALUE = "in-flight-fork-style";
const MAX_ANCHOR_TEXT = 2_000;
/** 失败提示可能附带原因，停留得久一些，便于读完。 */
const ERROR_VISIBLE_MS = 10_000;
/** 创建中菜单项进度文字的刷新间隔。 */
const PROGRESS_TICK_MS = 1_000;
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
  /**
   * 会话目录认为该会话仍在运行。时间线底部已出现完成的最新一轮底栏时以 DOM 为准，
   * 保证与复制按钮同时出现；否则（如滚动到上方、最新一轮未挂载）据此隐藏底部辅助区的底栏，
   * 历史行内已完成轮次的按钮不受影响。
   */
  sessionBusy?: boolean;
  /** 无法在 DOM 中定位回复时的提示。 */
  unresolved: string;
  errorColor: string;
  onBranch(anchor: ReplyAnchor, target: ReplyBranchTarget): Promise<void>;
  describeError(error: unknown): string;
  /**
   * 创建期间选中菜单项显示的进度文字，参数为已等待的整秒数。新会话的 Provider 启动常需数秒到
   * 十几秒，显示进度让用户知道请求仍在进行；未提供时保持菜单项原文字。
   */
  progress?(seconds: number): string;
}

function isWeb(): boolean {
  return Platform.OS === "web" && typeof document !== "undefined";
}

/** 从输入框旁的锚点向上查找同一会话面板中唯一的时间线视口；分屏时不会跨面板误取。 */
export function findAgentViewport(anchor: unknown): Element | undefined {
  if (!isWeb()) return undefined;
  return (
    findUniqueInPane(anchor as Element | null, SCROLL_SELECTOR, { includeSelf: true }) ?? undefined
  );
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
  rescan(): void;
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
    updateReplyBranchOptions(viewport, options);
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
  const installation: Installation = {
    count: 1,
    options,
    closeMenu,
    rescan: () => {},
    cleanup: () => {},
  };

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
      return { target, item, text };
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
      const selected = items.find((entry) => entry.target === target);
      const startedAt = Date.now();
      const showProgress = () => {
        const progress = installation.options.progress;
        if (!selected || !progress) return;
        selected.text.textContent = progress(Math.floor((Date.now() - startedAt) / 1_000));
      };
      showProgress();
      const ticker = setInterval(showProgress, PROGRESS_TICK_MS);
      try {
        await installation.options.onBranch(anchor, target);
        closeMenu(true);
      } catch (error) {
        closeMenu(true);
        showError(wrapper, installation.options.describeError(error));
      } finally {
        clearInterval(ticker);
        setTriggerBusy(button, false);
        // 请求期间因 pending 跳过的运行态隐藏在此补做。
        if (installations.get(viewport) === installation) scan();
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

  let hasInjected = false;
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
    hasInjected = true;
  };

  const removeInjected = () => {
    closeMenu(true);
    if (!hasInjected) return;
    hasInjected = false;
    for (const node of Array.from(viewport.querySelectorAll(`[${MARK}]`))) node.remove();
  };

  /** 移除某个底栏里的注入（含失败提示）；正在创建分支的按钮保留，由请求结束后的扫描收尾。 */
  const strip = (footer: Element) => {
    const injected = footer.querySelectorAll(`[${MARK}]`);
    if (injected.length === 0) return;
    if (menu && footer.contains(menu.button)) {
      if (menu.pending) return;
      closeMenu();
    }
    for (const node of Array.from(injected)) node.remove();
  };

  const isOwnNode = (node: unknown): boolean => {
    const el = node as Element | null;
    return Boolean(el && typeof el.getAttribute === "function" && el.getAttribute(MARK) !== null);
  };

  const nodeContainsSelector = (node: Element, selector: string): boolean => {
    const maybeMatches = (node as unknown as { matches?: (sel: string) => boolean }).matches;
    if (typeof maybeMatches === "function") {
      try {
        if (maybeMatches.call(node, selector)) return true;
      } catch {
        // 忽略受限环境 matches 异常
      }
    }
    const firstChild = (node as unknown as { firstElementChild?: Element | null })
      .firstElementChild;
    if (!firstChild && typeof firstChild !== "undefined") return false;
    return typeof node.querySelector === "function" ? Boolean(node.querySelector(selector)) : false;
  };

  /**
   * 只有底栏、原生分叉按钮或运行标记的增减会改变注入结果；流式输出的文本与普通元素变动一律忽略，
   * 避免每个流式块都全视口扫描 FOOTER_SELECTOR。
   */
  const shouldScanForMutations = (
    records?: ArrayLike<{
      addedNodes?: ArrayLike<unknown>;
      removedNodes?: ArrayLike<unknown>;
    }>,
  ): boolean => {
    if (!records || records.length === 0) return true;
    for (let i = 0; i < records.length; i += 1) {
      const record = records[i];
      if (!record) continue;
      if (record.addedNodes) {
        for (let j = 0; j < record.addedNodes.length; j += 1) {
          const node = record.addedNodes[j] as { nodeType?: number } | null;
          if (!node || node.nodeType !== 1 || isOwnNode(node)) continue;
          const el = node as unknown as Element;
          if (nodeContainsSelector(el, FOOTER_SELECTOR)) return true;
          if (nodeContainsSelector(el, FORK_TRIGGER_SELECTOR)) return true;
          if (nodeContainsSelector(el, WORKING_SELECTOR)) return true;
        }
      }
      if (record.removedNodes) {
        for (let j = 0; j < record.removedNodes.length; j += 1) {
          const node = record.removedNodes[j] as { nodeType?: number } | null;
          if (!node || node.nodeType !== 1 || isOwnNode(node)) continue;
          if (nodeContainsSelector(node as unknown as Element, WORKING_SELECTOR)) return true;
        }
      }
    }
    return false;
  };

  const scan = () => {
    // 逐个底栏判断：运行中的底栏不放按钮；最新一轮仍在输出时，底部辅助区（不属于任何历史行）的
    // 底栏也不放，避免定位到正在输出的回复。历史行内已完成轮次的按钮始终保留。
    // 进行中的分支请求不受影响，由其自行收尾。
    const running = isRunning(viewport, installation.options.sessionBusy === true);
    for (const footer of Array.from(viewport.querySelectorAll(FOOTER_SELECTOR))) {
      if (footer.querySelector(WORKING_SELECTOR) || (running && !footer.closest(ROW_SELECTOR)))
        strip(footer);
      else decorate(footer);
    }
  };
  // 在 MutationObserver 回调（微任务，浏览器绘制之前）里同步补齐：完成轮次的底栏与复制按钮
  // 同一次提交挂载，按钮因此与复制按钮在同一帧出现。
  const observer = new MutationObserver((...args: unknown[]) => {
    const records = args[0] as
      | ArrayLike<{ addedNodes?: ArrayLike<unknown>; removedNodes?: ArrayLike<unknown> }>
      | undefined;
    if (shouldScanForMutations(records)) scan();
  });
  observer.observe(viewport, { childList: true, subtree: true });
  scan();
  installation.rescan = scan;
  installation.cleanup = () => {
    observer.disconnect();
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    removeInjected();
  };
  installations.set(viewport, installation);
  syncInFlightForkStyle();
  return () => release(viewport);
}

function relabel(viewport: Element, options: ReplyBranchOptions) {
  for (const button of Array.from(viewport.querySelectorAll(`[${MARK}="trigger"]`))) {
    button.setAttribute("data-pb-tip", options.label);
    button.setAttribute("aria-label", options.label);
  }
}

/** 按钮与菜单的外观（文字、配色、字号）是否相同；不同时已打开的菜单需要重建。 */
function samePresentation(a: ReplyBranchOptions, b: ReplyBranchOptions): boolean {
  return (
    a.label === b.label &&
    a.fontSize === b.fontSize &&
    TARGETS.every((target) => a.menu[target] === b.menu[target]) &&
    (Object.keys(a.colors) as (keyof ReplyBranchMenuColors)[]).every(
      (key) => a.colors[key] === b.colors[key],
    )
  );
}

/**
 * 就地更新已安装视口的选项（语言、配色、会话运行状态、回调）并按新状态重新扫描，不拆除注入：
 * 进行中的分支请求与其菜单保持不变；仅外观变化时关闭未在请求中的菜单，下次打开即为新外观。
 */
export function updateReplyBranchOptions(viewport: Element, options: ReplyBranchOptions) {
  const installation = installations.get(viewport);
  if (!installation) return;
  const restyle = !samePresentation(installation.options, options);
  installation.options = options;
  if (restyle) {
    installation.closeMenu();
    relabel(viewport, options);
  }
  installation.rescan();
}

function release(viewport: Element) {
  const installation = installations.get(viewport);
  if (!installation) return;
  installation.count -= 1;
  if (installation.count > 0) return;
  installations.delete(viewport);
  installation.cleanup();
  syncInFlightForkStyle();
}

/** 移除全部注入（功能关闭或插件卸载时兜底调用）。 */
export function removeAllReplyBranchButtons() {
  for (const [viewport, installation] of Array.from(installations)) {
    installations.delete(viewport);
    installation.cleanup();
  }
  syncInFlightForkStyle();
}

/**
 * 最新一轮是否仍在输出：时间线里有运行中的底栏就是在运行；底部辅助区（不属于任何历史行）已经
 * 是带原生分叉按钮的完成底栏时，原生已判定最新一轮结束（复制按钮同时出现），以此为准；
 * 两者都看不到时参考会话目录的状态。
 */
function isRunning(viewport: Element, sessionBusy: boolean): boolean {
  if (viewport.querySelector(WORKING_SELECTOR)) return true;
  if (!sessionBusy) return false;
  return !Array.from(viewport.querySelectorAll(FOOTER_SELECTOR)).some(
    (footer) => !footer.closest(ROW_SELECTOR) && footer.querySelector(FORK_TRIGGER_SELECTOR),
  );
}

/** 有任一视口启用 A2 时挂上隐藏运行中原生分叉按钮的样式，全部卸载后移除。 */
function syncInFlightForkStyle() {
  if (!isWeb()) return;
  const doc = document!;
  const existing = doc.body.querySelector(`style[${MARK}="${STYLE_MARK_VALUE}"]`);
  if (installations.size === 0) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const style = doc.createElement("style");
  style.setAttribute(MARK, STYLE_MARK_VALUE);
  style.textContent = IN_FLIGHT_FORK_STYLE;
  doc.body.appendChild(style);
}
