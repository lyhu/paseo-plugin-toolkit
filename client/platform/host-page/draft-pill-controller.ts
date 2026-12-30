import { Platform } from "react-native";
import type { Document, Element, MutationObserverApi, Window } from "../web/dom-types";
import { findDraftComposerInput } from "./draft-composer";
import {
  createIcon,
  labelElement,
  mix,
  stopEvent,
  visibleImportPill,
  workspaceIdFor,
} from "./import-pill";

declare const document: Document;
declare const window: Window;
interface MutationRecordLike {
  addedNodes?: ArrayLike<{ nodeType?: number }>;
  removedNodes?: ArrayLike<{ nodeType?: number }>;
  target?: unknown;
}
declare const MutationObserver:
  | (new (callback: (records: MutationRecordLike[]) => void) => MutationObserverApi)
  | undefined;

export const DRAFT_PILL_SYNC_DEBOUNCE_MS = 100;
export const DRAFT_PILL_FALLBACK_POLL_INTERVAL_MS = 1000;
export const DRAFT_PILL_CLAIM_RETRY_MS = 3000;
export const DRAFT_PILL_MAX_OWNERSHIP_CACHE = 64;

const DEFAULT_TRANSITION = "background-color 120ms ease, color 120ms ease";

export interface DraftPillColors {
  baseBackground: string;
  baseColor: string;
  hoverBackground: string;
  hoverColor: string;
}

const DEFAULT_COLORS: DraftPillColors = {
  baseBackground: "transparent",
  baseColor: "inherit",
  hoverBackground: "transparent",
  hoverColor: "inherit",
};

export interface DraftPillControllerOptions {
  /** 创建时是否立即开始监听与同步；默认 true。 */
  initialEnabled?: boolean;
  /** 询问当前 Host 是否拥有该工作区；只有拥有者才挂载按钮。 */
  claim(workspaceId: string): Promise<{ claimed: boolean }>;
  /** 构建要插入到草稿行的按钮节点。 */
  buildButton(): Element;
  /** 决定按钮插入到哪个同级节点之后；默认紧跟「导入会话」pill。 */
  mountAfter?(parent: Element, pill: Element): Element;
  /** 按钮样式 transition 字符串。 */
  transition?: string;
  /** 按钮基础 cursor 样式；省略时交由 onStyled 自行维护。 */
  cursor?: string;
  /** 首次挂载或锚点 pill 变更并应用基础样式后调用。 */
  onStyled?(button: Element, pill: Element, colors: DraftPillColors): void;
  /** 除按钮自身外，需要从 MutationObserver 中忽略的元素（如弹层 popover）。 */
  ignoredElements?(): Array<Element | null | undefined>;
  /** 检测到工作区切换时调用（在更新 workspaceId 之前触发）。 */
  onWorkspaceChange?(nextWorkspaceId: string): void;
  /** 脱离草稿行时调用（如关闭弹层、重置业务状态）。 */
  onDetach?(): void;
  /** 每次 sync 完成时调用（如重新定位弹层）。 */
  onSync?(): void;
}

export interface DraftPillHost {
  setEnabled(next: boolean): void;
  isEnabled(): boolean;
  /** 强制移除按钮并重新同步（如语言切换后重建文案与节点）。 */
  remount(): void;
  getWorkspaceId(): string;
  getAnchor(): Element | null;
  getButton(): Element | null;
  getColors(): DraftPillColors;
  dispose(): void;
}

export function isDraftPillWeb(): boolean {
  return Platform.OS === "web" && typeof document !== "undefined";
}

/** 计算并应用与「导入会话」pill 一致的基础样式，返回基础与悬停配色。 */
export function applyDraftPillStyle(
  element: Element,
  pill: Element,
  workspaceId: string,
  options?: { transition?: string; cursor?: string },
): DraftPillColors {
  const pillStyle = window.getComputedStyle(pill);
  const pillLabel = labelElement(pill);
  const labelStyle = pillLabel ? window.getComputedStyle(pillLabel) : pillStyle;
  const input = findDraftComposerInput(workspaceId);
  const inputStyle = input ? window.getComputedStyle(input) : labelStyle;
  const baseBackground = pillStyle.backgroundColor || "transparent";
  const baseColor = labelStyle.color || pillStyle.color || "inherit";
  const hoverColor = inputStyle.color || baseColor;
  const hoverBackground =
    baseBackground === "transparent"
      ? baseBackground
      : mix(baseBackground, hoverColor || baseColor, 7);
  const style: Record<string, string> = {
    appearance: "none",
    webkitAppearance: "none",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    columnGap: pillStyle.gap || "8px",
    minHeight: pillStyle.minHeight || "32px",
    paddingTop: pillStyle.paddingTop || "4px",
    paddingRight: pillStyle.paddingRight || "12px",
    paddingBottom: pillStyle.paddingBottom || "4px",
    paddingLeft: pillStyle.paddingLeft || "12px",
    borderRadius: pillStyle.borderTopLeftRadius || "16px",
    borderWidth: pillStyle.borderTopWidth || "1px",
    borderStyle: pillStyle.borderTopStyle || "solid",
    borderColor: pillStyle.borderTopColor || "transparent",
    backgroundColor: baseBackground,
    color: baseColor,
    fontFamily: labelStyle.fontFamily || pillStyle.fontFamily || "inherit",
    fontSize: labelStyle.fontSize || pillStyle.fontSize || "13px",
    fontWeight: labelStyle.fontWeight || "400",
    lineHeight: labelStyle.lineHeight || "normal",
    whiteSpace: "nowrap",
    boxSizing: "border-box",
    transition: options?.transition ?? DEFAULT_TRANSITION,
  };
  if (options?.cursor !== undefined) style.cursor = options.cursor;
  Object.assign(element.style, style);
  return { baseBackground, baseColor, hoverBackground, hoverColor };
}

/** 创建带图标与文案的标准草稿胶囊按钮，并统一绑定点击拦截与悬停配色。 */
export function createDraftPillButton(options: {
  testId: string;
  iconPaths: string[];
  iconSize?: number;
  attributes?: Record<string, string>;
  getColors(): DraftPillColors;
  canHover?(): boolean;
  onClick(): void;
}): { element: Element; label: Element } {
  const element = document.createElement("button");
  element.setAttribute("type", "button");
  element.setAttribute("data-testid", options.testId);
  if (options.attributes) {
    for (const [name, value] of Object.entries(options.attributes)) {
      element.setAttribute(name, value);
    }
  }
  const icon = createIcon(options.iconPaths, options.iconSize ?? 14);
  icon.style.pointerEvents = "none";
  const label = document.createElement("span");
  label.style.pointerEvents = "none";
  element.appendChild(icon);
  element.appendChild(label);
  element.addEventListener("click", (event) => {
    stopEvent(event);
    options.onClick();
  });
  element.addEventListener("mouseenter", () => {
    if (!element.isConnected || (options.canHover && !options.canHover())) return;
    const colors = options.getColors();
    element.style.backgroundColor = colors.hoverBackground;
    element.style.color = colors.hoverColor;
  });
  element.addEventListener("mouseleave", () => {
    if (!element.isConnected) return;
    const colors = options.getColors();
    element.style.backgroundColor = colors.baseBackground;
    element.style.color = colors.baseColor;
  });
  return { element, label };
}

function isInsideAny(target: unknown, elements: Element[]): boolean {
  for (let index = 0; index < elements.length; index += 1) {
    const element = elements[index]!;
    if (target === element || element.contains(target)) return true;
  }
  return false;
}

function hasRelevantNodes(
  nodes: ArrayLike<{ nodeType?: number }> | undefined,
  ignored: Element[],
): boolean {
  if (!nodes) return false;
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (!node || node.nodeType !== 1) continue;
    if (isInsideAny(node, ignored)) continue;
    return true;
  }
  return false;
}

/**
 * 草稿胶囊的公共宿主适配器：统一管理「导入会话」pill 发现、工作区归属仲裁（含缓存上限与失败重试）、
 * `MutationObserver` 100ms 防抖监听、无 Observer 降级轮询及页面隐藏暂停。
 */
export function createDraftPillController(options: DraftPillControllerOptions): DraftPillHost {
  let enabled = options.initialEnabled ?? true;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let observer: MutationObserverApi | null = null;
  let detachSyncListeners: (() => void) | null = null;
  let button: Element | null = null;
  let anchor: Element | null = null;
  let styledPill: Element | null = null;
  let workspaceId = "";
  /** 多个 Host 都会加载插件，只有拥有该工作区的 Host 才允许挂载按钮。 */
  let ownership: "unknown" | "owned" | "foreign" = "unknown";
  const ownershipByWorkspace = new Map<string, boolean>();
  let claimToken = 0;
  let claimRetry: ReturnType<typeof setTimeout> | undefined;
  let colors: DraftPillColors = { ...DEFAULT_COLORS };

  function sync() {
    if (stopped || !enabled || !isDraftPillWeb()) return;
    const pill = visibleImportPill();
    const nextWorkspaceId = pill ? workspaceIdFor(pill) : "";
    if (!pill || !nextWorkspaceId) {
      detach();
      return;
    }
    if (nextWorkspaceId !== workspaceId) {
      options.onWorkspaceChange?.(nextWorkspaceId);
      workspaceId = nextWorkspaceId;
      const claimed = ownershipByWorkspace.get(nextWorkspaceId);
      ownership = claimed === undefined ? "unknown" : claimed ? "owned" : "foreign";
      if (claimed === undefined) claimOwnership();
    }
    anchor = pill;
    if (ownership === "owned") mountButton(pill);
    else removeButton();
    options.onSync?.();
  }

  function claimOwnership() {
    const target = workspaceId;
    if (!target || stopped || !enabled) return;
    clearClaimRetry();
    const token = ++claimToken;
    void options
      .claim(target)
      .then((result) => {
        if (stopped || !enabled || workspaceId !== target || token !== claimToken) return;
        ownershipByWorkspace.set(target, result.claimed);
        if (ownershipByWorkspace.size > DRAFT_PILL_MAX_OWNERSHIP_CACHE) {
          const oldest = ownershipByWorkspace.keys().next().value;
          if (oldest !== undefined) ownershipByWorkspace.delete(oldest);
        }
        ownership = result.claimed ? "owned" : "foreign";
        if (result.claimed) sync();
        else removeButton();
      })
      .catch(() => {
        if (stopped || !enabled || workspaceId !== target || token !== claimToken) return;
        // 归属未知时延迟重试，避免断开连接的 Host 误占草稿行。
        ownership = "unknown";
        claimRetry = setTimeout(() => {
          claimRetry = undefined;
          claimOwnership();
        }, DRAFT_PILL_CLAIM_RETRY_MS);
      });
  }

  function clearClaimRetry() {
    if (claimRetry !== undefined) clearTimeout(claimRetry);
    claimRetry = undefined;
  }

  function mountButton(pill: Element) {
    const parent = pill.parentElement;
    if (!parent) return;
    if (!button) button = options.buildButton();
    // 只在按钮脱离时插入；每次都校正位置会让多个插件实例反复互换。
    if (button.parentElement !== parent) {
      const after = options.mountAfter ? options.mountAfter(parent, pill) : pill;
      parent.insertBefore(button, after.nextElementSibling);
    }
    if (styledPill !== pill) {
      colors = applyDraftPillStyle(button, pill, workspaceId, {
        transition: options.transition,
        cursor: options.cursor,
      });
      options.onStyled?.(button, pill, colors);
      styledPill = pill;
    }
  }

  function detach() {
    options.onDetach?.();
    removeButton();
    claimToken += 1;
    clearClaimRetry();
    ownership = "unknown";
    workspaceId = "";
  }

  function removeButton() {
    button?.remove();
    button = null;
    anchor = null;
    styledPill = null;
  }

  function collectIgnored(): Element[] {
    const ignored: Element[] = [];
    if (button) ignored.push(button);
    const extras = options.ignoredElements?.();
    if (extras) {
      for (const element of extras) {
        if (element) ignored.push(element);
      }
    }
    return ignored;
  }

  /** 已挂载时只关心节点移除（按钮或锚点可能被宿主重建），未挂载时新增节点也要检查。 */
  function isRelevantMutation(records: MutationRecordLike[]): boolean {
    if (!Array.isArray(records) || records.length === 0) return true;
    const mounted = Boolean(button?.isConnected && anchor?.isConnected);
    const ignored = collectIgnored();
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index]!;
      if (isInsideAny(record.target, ignored)) continue;
      if (hasRelevantNodes(record.removedNodes, ignored)) return true;
      if (!mounted && hasRelevantNodes(record.addedNodes, ignored)) return true;
    }
    return false;
  }

  function scheduleSync() {
    if (stopped || !enabled || !isDraftPillWeb() || syncTimer !== undefined) return;
    syncTimer = setTimeout(() => {
      syncTimer = undefined;
      sync();
    }, DRAFT_PILL_SYNC_DEBOUNCE_MS);
  }

  function start() {
    if (stopped || !enabled || !isDraftPillWeb()) return;
    if (typeof document !== "undefined" && document.hidden) return;
    if (!observer && !timer) {
      if (typeof MutationObserver === "function" && document.body) {
        observer = new MutationObserver((records) => {
          if (isRelevantMutation(records)) scheduleSync();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        if (window.addEventListener && window.removeEventListener) {
          window.addEventListener("resize", scheduleSync);
          window.addEventListener("popstate", scheduleSync);
          detachSyncListeners = () => {
            window.removeEventListener("resize", scheduleSync);
            window.removeEventListener("popstate", scheduleSync);
          };
        }
      } else {
        timer = setInterval(sync, DRAFT_PILL_FALLBACK_POLL_INTERVAL_MS);
      }
      sync();
    }
  }

  function stop() {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    if (syncTimer !== undefined) clearTimeout(syncTimer);
    syncTimer = undefined;
    observer?.disconnect();
    observer = null;
    detachSyncListeners?.();
    detachSyncListeners = null;
  }

  const onVisibilityChange = () => {
    if (stopped || !enabled || !isDraftPillWeb()) return;
    if (document.hidden) stop();
    else start();
  };
  if (isDraftPillWeb() && typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  if (enabled) start();

  return {
    setEnabled(next: boolean) {
      if (stopped || next === enabled) return;
      enabled = next;
      if (next) start();
      else {
        stop();
        detach();
      }
    },
    isEnabled() {
      return enabled && !stopped;
    },
    remount() {
      if (stopped || !enabled || !isDraftPillWeb()) return;
      removeButton();
      sync();
    },
    getWorkspaceId() {
      return workspaceId;
    },
    getAnchor() {
      return anchor;
    },
    getButton() {
      return button;
    },
    getColors() {
      return colors;
    },
    dispose() {
      if (stopped) return;
      stopped = true;
      enabled = false;
      stop();
      detach();
      ownershipByWorkspace.clear();
      if (isDraftPillWeb() && typeof document !== "undefined" && document.removeEventListener) {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    },
  };
}
