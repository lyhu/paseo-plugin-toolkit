import type { Element, WebDocument } from "../platform/web/dom-types";

/**
 * 右侧活动栏的 DOM 适配层：只有这里知道宿主的 testID 与结构。
 *
 * 宿主没有公开的 Explorer 布局扩展点，因此：
 * - 活动栏作为绝对定位层挂在当前可见的 `workspace-shell` 里，并给 shell 留出右侧内边距；
 * - Explorer 顶部的标题条（窗口拖拽区与 Windows 窗口按钮安全区）保留，只把其中的页签行设为不可见，
 *   并叠加一个只读的当前视图名；
 * - 活动栏只在 Explorer 展开时挂载，并把宿主的「切换侧边栏」按钮换成活动栏顶部同一位置的按钮；
 *   收起后整体卸载，宿主按钮重新显示，快捷键始终可用。
 * 以上样式全部挂在 shell 的 `HOST_ATTR` 标记之下，活动栏卸载即恢复原生界面。
 */

type HtmlElement = Element & { innerHTML: string; offsetWidth: number };

declare const document: WebDocument & { head?: Element };
declare const window: {
  innerWidth: number;
  getComputedStyle(element: Element): { backgroundColor: string };
};

export const RAIL_WIDTH = 40;
export const RAIL_ATTR = "data-toolkit-explorer-rail";
export const HOST_ATTR = "data-toolkit-rail-host";
export const TITLE_ATTR = "data-toolkit-explorer-title";
/** 活动栏接管「切换侧边栏」按钮时写在 shell 上；定制窗口按钮占用右上角时不接管。 */
export const TOGGLE_ATTR = "data-toolkit-rail-toggle";
/** 低于此宽度宿主改用抽屉式 Explorer（styles/unistyles.ts 的 md 断点）。 */
export const COMPACT_WIDTH = 600;
const DEFAULT_HEADER = 36;

const SHELL = '[data-testid="workspace-shell"]';
const EXPLORER = '[data-testid="workspace-explorer-sidebar"]';
const TABS_ROW = '[data-testid="workspace-tabs-row"]';
const TOGGLE = '[data-testid="workspace-explorer-toggle"]';

const HOST = `[${HOST_ATTR}]`;
const RAIL = `[${RAIL_ATTR}]`;

export const RAIL_CSS = `
${HOST} { padding-right: ${RAIL_WIDTH}px !important; box-sizing: border-box !important; }
${HOST} ${EXPLORER} ${TABS_ROW} { visibility: hidden !important; }
${HOST}[${TOGGLE_ATTR}] ${TOGGLE} { display: none !important; }
${RAIL} {
  position: absolute; top: 0; right: 0; bottom: 0; width: ${RAIL_WIDTH}px; z-index: 2;
  display: flex; flex-direction: column; align-items: stretch; box-sizing: border-box;
  border-left: 1px solid var(--tk-er-border); background: var(--tk-er-bg);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --tk-er-fg: #e6e6e6; --tk-er-bg: #15161a; --tk-er-border: rgba(255, 255, 255, 0.09);
  --tk-er-hover: rgba(255, 255, 255, 0.07); --tk-er-accent: #6e9eff;
}
${RAIL}[data-theme="light"] {
  --tk-er-fg: #1f2328; --tk-er-bg: #f6f7f9; --tk-er-border: rgba(0, 0, 0, 0.1);
  --tk-er-hover: rgba(0, 0, 0, 0.06); --tk-er-accent: #2f6fde;
}
${RAIL} .tk-er-head {
  flex: none; box-sizing: border-box; border-bottom: 1px solid var(--tk-er-border);
  display: flex; align-items: center; justify-content: center;
  -webkit-app-region: drag;
}
${RAIL} .tk-er-toggle {
  width: 28px; height: 28px; padding: 0; margin: 0; border: 0; border-radius: 6px;
  display: flex; align-items: center; justify-content: center; background: transparent;
  color: var(--tk-er-fg); opacity: 0.6; cursor: pointer; -webkit-app-region: no-drag;
}
${RAIL} .tk-er-toggle:hover { opacity: 1; background: var(--tk-er-hover); }
${RAIL} .tk-er-toggle:focus-visible { outline: 2px solid var(--tk-er-accent); outline-offset: -2px; }
${RAIL} .tk-er-toggle svg { width: 16px; height: 16px; display: block; pointer-events: none; }
${RAIL} .tk-er-list {
  flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; scrollbar-width: none;
  display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 0;
}
${RAIL} .tk-er-btn {
  position: relative; flex: none; width: 32px; height: 32px; padding: 0; margin: 0;
  display: flex; align-items: center; justify-content: center; border: 0; border-radius: 6px;
  background: transparent; color: var(--tk-er-fg); opacity: 0.6; cursor: pointer;
}
${RAIL} .tk-er-btn:hover { opacity: 1; background: var(--tk-er-hover); }
${RAIL} .tk-er-btn:focus-visible { outline: 2px solid var(--tk-er-accent); outline-offset: -2px; }
${RAIL} .tk-er-btn[data-active="true"] { opacity: 1; background: var(--tk-er-hover); }
${RAIL} .tk-er-btn[data-active="true"]::after {
  content: ""; position: absolute; top: 6px; bottom: 6px; right: -4px; width: 2px;
  border-radius: 1px; background: var(--tk-er-accent);
}
${RAIL} .tk-er-btn[data-unavailable="true"] { opacity: 0.3; }
${RAIL} .tk-er-btn svg { width: 18px; height: 18px; display: block; pointer-events: none; }
${RAIL} .tk-er-dot {
  position: absolute; top: 5px; right: 5px; width: 6px; height: 6px; border-radius: 50%;
  background: #e5a13a; box-shadow: 0 0 0 2px var(--tk-er-bg); pointer-events: none;
}
${RAIL} .tk-er-close {
  position: absolute; top: -3px; right: -3px; width: 14px; height: 14px; border-radius: 50%;
  display: none; align-items: center; justify-content: center;
  background: var(--tk-er-bg); color: var(--tk-er-fg); border: 1px solid var(--tk-er-border);
}
${RAIL} .tk-er-btn:hover .tk-er-close { display: flex; }
${RAIL} .tk-er-close svg { width: 10px; height: 10px; }
${RAIL} .tk-er-pop {
  position: absolute; right: ${RAIL_WIDTH + 4}px; width: 260px; padding: 10px 12px;
  border-radius: 8px; border: 1px solid var(--tk-er-border); background: var(--tk-er-bg);
  color: var(--tk-er-fg); font-size: 12px; line-height: 18px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28); -webkit-app-region: no-drag;
}
${RAIL} .tk-er-pop strong { display: block; font-size: 13px; margin-bottom: 4px; }
[${TITLE_ATTR}] {
  position: absolute; left: 0; z-index: 1; display: flex; align-items: center;
  padding: 0 14px; box-sizing: border-box; pointer-events: none; overflow: hidden;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 13px; font-weight: 600; white-space: nowrap; text-overflow: ellipsis;
}
`;

const SVG_ATTRS =
  'xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

/** 仅用于本模块常量图标，外部文本一律走 textContent。 */
function svg(paths: string): string {
  return `<svg ${SVG_ATTRS}>${paths}</svg>`;
}

function visible(node: Element): boolean {
  if (!node.isConnected) return false;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function isCompactWindow(): boolean {
  return typeof window !== "undefined" && window.innerWidth < COMPACT_WIDTH;
}

declare const navigator: { userAgent?: string } | undefined;

/** Windows / Linux 桌面端的窗口按钮在右上角，会盖住活动栏顶部，此时保留宿主自己的切换按钮。 */
export function hasTrailingWindowControls(): boolean {
  const agent = typeof navigator === "undefined" ? "" : (navigator?.userAgent ?? "");
  return /Electron/i.test(agent) && !/Macintosh|Mac OS X/i.test(agent);
}

/** 当前屏幕上的工作区 shell；保留在后台的其他工作区不可见，不参与。 */
export function findVisibleShell(): Element | null {
  if (typeof document === "undefined") return null;
  const shells = Array.from(document.querySelectorAll(SHELL));
  return shells.find(visible) ?? null;
}

export function findExplorer(shell: Element): Element | null {
  const docks = Array.from(shell.querySelectorAll(EXPLORER));
  return docks.find(visible) ?? null;
}

/** Explorer 标题条里的页签行（已被设为不可见，但仍占位）。 */
export function findExplorerTabsRow(explorer: Element): Element | null {
  return explorer.querySelector(TABS_ROW);
}

/** 活动栏顶部留白的高度：与 Explorer 标题条或正文区页签条底边对齐。 */
export function headerHeight(shell: Element, explorer: Element | null): number {
  const top = shell.getBoundingClientRect().top;
  const row =
    (explorer && findExplorerTabsRow(explorer)) ??
    Array.from(shell.querySelectorAll(TABS_ROW)).find(
      (candidate) => !candidate.closest(EXPLORER) && visible(candidate),
    ) ??
    null;
  if (!row) return DEFAULT_HEADER;
  const height = Math.round(row.getBoundingClientRect().bottom - top);
  return height >= 24 && height <= 120 ? height : DEFAULT_HEADER;
}

function parseRgb(value: string): [number, number, number, number] | null {
  const match = /rgba?\(([^)]+)\)/.exec(value);
  if (!match?.[1]) return null;
  const parts = match[1]
    .split(/[\s,/]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some((part) => !Number.isFinite(part))) return null;
  return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1];
}

/** 沿祖先找到第一个不透明背景，按亮度判断深浅主题；读不到时按深色处理。 */
export function surfaceTheme(node: Element): { theme: "dark" | "light"; background: string } {
  let current: Element | null = node;
  while (current) {
    const background = window.getComputedStyle(current).backgroundColor;
    const rgb = parseRgb(background ?? "");
    if (rgb && rgb[3] > 0) {
      const [r, g, b] = rgb;
      const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      return { theme: luminance < 0.5 ? "dark" : "light", background };
    }
    current = current.parentElement;
  }
  return { theme: "dark", background: "" };
}

export interface RailParts {
  root: Element;
  head: Element;
  list: Element;
}

export function createRail(token: string): RailParts {
  const root = document.createElement("div");
  root.setAttribute(RAIL_ATTR, token);
  root.setAttribute("role", "toolbar");
  root.setAttribute("aria-orientation", "vertical");
  const head = document.createElement("div");
  head.setAttribute("class", "tk-er-head");
  const list = document.createElement("div");
  list.setAttribute("class", "tk-er-list");
  root.appendChild(head);
  root.appendChild(list);
  return { root, head, list };
}

export interface RailButton {
  key: string;
  label: string;
  icon: string;
  active: boolean;
  dot: boolean;
  unavailable: boolean;
  /** 非固定入口：悬停时显示关闭按钮。 */
  closeLabel?: string;
}

/** 整体重绘按钮列表（调用方用签名去重）；外部文本只经 textContent / 属性写入。 */
export function renderRail(
  parts: RailParts,
  buttons: readonly RailButton[],
  options: {
    top: number;
    theme: "dark" | "light";
    background: string;
    label: string;
    /** 顶部「隐藏侧边栏」按钮的文案；为 null 时不显示（宿主按钮保留）。 */
    toggleLabel: string | null;
  },
): void {
  parts.root.setAttribute("data-theme", options.theme);
  const head = parts.head as HtmlElement;
  head.innerHTML = "";
  if (options.toggleLabel) {
    const toggle = document.createElement("button") as HtmlElement;
    toggle.setAttribute("type", "button");
    toggle.setAttribute("class", "tk-er-toggle");
    toggle.setAttribute("data-rail-toggle", "true");
    toggle.setAttribute("data-window-no-drag", "");
    toggle.setAttribute("aria-label", options.toggleLabel);
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("data-pb-tip", options.toggleLabel);
    toggle.setAttribute("data-pb-tip-side", "bottom");
    toggle.innerHTML = svg(PANEL_RIGHT_ICON);
    head.appendChild(toggle);
  }
  parts.root.setAttribute("aria-label", options.label);
  if (options.background) parts.root.style.background = options.background;
  parts.head.style.height = `${options.top}px`;
  const list = parts.list as HtmlElement;
  list.innerHTML = "";
  for (const item of buttons) {
    const button = document.createElement("button") as HtmlElement;
    button.setAttribute("type", "button");
    button.setAttribute("class", "tk-er-btn");
    button.setAttribute("data-rail-key", item.key);
    button.setAttribute("data-active", String(item.active));
    button.setAttribute("data-unavailable", String(item.unavailable));
    button.setAttribute("aria-pressed", String(item.active));
    button.setAttribute("aria-label", item.label);
    button.setAttribute("data-pb-tip", item.label);
    button.setAttribute("data-pb-tip-side", "bottom");
    button.innerHTML = svg(item.icon);
    if (item.dot) {
      const dot = document.createElement("span");
      dot.setAttribute("class", "tk-er-dot");
      button.appendChild(dot);
    }
    if (item.closeLabel) {
      const close = document.createElement("span") as HtmlElement;
      close.setAttribute("class", "tk-er-close");
      close.setAttribute("data-rail-close", item.key);
      close.setAttribute("role", "button");
      close.setAttribute("aria-label", item.closeLabel);
      close.setAttribute("data-pb-tip", item.closeLabel);
      close.setAttribute("data-pb-tip-side", "bottom");
      close.innerHTML = svg(CLOSE_ICON);
      button.appendChild(close);
    }
    list.appendChild(button);
  }
}

const CLOSE_ICON = '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>';
/** 与宿主「切换侧边栏」相同的 lucide `panel-right`。 */
const PANEL_RIGHT_ICON = '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>';

/** 在指定按钮旁显示提示气泡；返回移除函数。 */
export function showRailPopover(
  parts: RailParts,
  key: string,
  content: { title: string; body: string },
): () => void {
  parts.root.querySelector(".tk-er-pop")?.remove();
  const anchor = parts.list.querySelector(`[data-rail-key="${key}"]`);
  const pop = document.createElement("div");
  pop.setAttribute("class", "tk-er-pop");
  pop.setAttribute("role", "status");
  const title = document.createElement("strong");
  title.textContent = content.title;
  const body = document.createElement("div");
  body.textContent = content.body;
  pop.appendChild(title);
  pop.appendChild(body);
  const rootTop = parts.root.getBoundingClientRect().top;
  const top = anchor ? anchor.getBoundingClientRect().top - rootTop : 48;
  pop.style.top = `${Math.max(4, Math.round(top))}px`;
  parts.root.appendChild(pop);
  return () => pop.remove();
}

/** 本实例写入的标题节点选择器；标记值为实例令牌，多主机实例互不删除对方的节点。 */
function ownTitle(token: string): string {
  return `[${TITLE_ATTR}="${token}"]`;
}

/** Explorer 标题条上的当前视图名；与被隐藏的页签行同高同位。只处理本实例（`token`）的节点。 */
export function syncExplorerTitle(
  explorer: Element | null,
  title: string | null,
  theme: "dark" | "light",
  token: string,
): void {
  const existing =
    typeof document === "undefined" ? [] : document.querySelectorAll(ownTitle(token));
  const row = explorer ? findExplorerTabsRow(explorer) : null;
  for (const node of Array.from(existing)) {
    if (!explorer || node.parentElement !== explorer || !title || !row) node.remove();
  }
  if (!explorer || !title || !row) return;
  let node = explorer.querySelector(`:scope > ${ownTitle(token)}`);
  if (!node) {
    node = document.createElement("div");
    node.setAttribute(TITLE_ATTR, token);
    node.setAttribute("aria-hidden", "true");
    explorer.appendChild(node);
  }
  const base = explorer.getBoundingClientRect();
  const rect = row.getBoundingClientRect();
  node.style.top = `${Math.round(rect.top - base.top)}px`;
  node.style.height = `${Math.round(rect.height)}px`;
  node.style.maxWidth = `${Math.max(0, Math.round(rect.width))}px`;
  node.style.color = theme === "dark" ? "#e6e6e6" : "#1f2328";
  if (node.textContent !== title) node.textContent = title;
}

/**
 * 移除本实例的标题节点。不能删其他实例的：否则非属主实例每次卸载都会删掉属主的标题，
 * 属主的 MutationObserver 重建后又触发非属主卸载，形成逐帧循环。
 */
export function removeExplorerTitles(token: string): void {
  if (typeof document === "undefined") return;
  for (const node of Array.from(document.querySelectorAll(ownTitle(token)))) node.remove();
}

/** 清除本实例留在其他 shell 上的标记；其他插件实例（其他主机）的标记不动。 */
export function clearHostMarks(token: string, except?: Element | null): void {
  if (typeof document === "undefined") return;
  for (const node of Array.from(document.querySelectorAll(HOST))) {
    if (node !== except && node.getAttribute(HOST_ATTR) === token) {
      node.removeAttribute(HOST_ATTR);
      node.removeAttribute(TOGGLE_ATTR);
    }
  }
}

/** shell 是否已被另一个仍在运行的插件实例占用。 */
export function claimedByOther(shell: Element, token: string): boolean {
  const owner = shell.getAttribute(HOST_ATTR);
  if (!owner || owner === token) return false;
  return !!shell.querySelector(`:scope > [${RAIL_ATTR}="${owner}"]`);
}
