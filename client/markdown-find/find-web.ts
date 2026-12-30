import { Platform } from "react-native";
import { domNode } from "../platform/web/dom";
import { findTextMatches } from "./find-text";

// 本仓库在无 DOM lib 下做类型检查，只声明查找高亮实际用到的最小 Web 接口。
interface TextNodeLike {
  nodeType: number;
  nodeValue: string | null;
  parentElement?: ElementLike | null;
}

interface ElementLike {
  nodeType?: number;
  tagName?: string;
  childNodes?: ArrayLike<unknown>;
  contains?(node: unknown): boolean;
  setAttribute?(name: string, value: string): void;
  focus?(): void;
  scrollIntoView?(options?: { block: string; behavior: string }): void;
}

interface RangeLike {
  setStart(node: unknown, offset: number): void;
  setEnd(node: unknown, offset: number): void;
  startContainer?: unknown;
}

interface StyleElement {
  id: string;
  textContent: string | null;
  remove?(): void;
}

interface HighlightRegistry {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean | void;
}

interface HighlightConstructor {
  new (...ranges: unknown[]): unknown;
}

interface DocumentLike {
  activeElement: unknown;
  head: { appendChild(node: unknown): void } | null;
  createRange(): RangeLike;
  createElement(tag: "style"): StyleElement;
  getElementById(id: string): StyleElement | null;
  addEventListener(
    type: "keydown",
    listener: (event: KeyLikeEvent) => void,
    capture: boolean,
  ): void;
  removeEventListener(
    type: "keydown",
    listener: (event: KeyLikeEvent) => void,
    capture: boolean,
  ): void;
}

interface KeyLikeEvent {
  key: string;
  preventDefault(): void;
  stopPropagation(): void;
}

interface HighlightColors {
  accent: string;
  accentForeground: string;
  statusWarning: string;
  surface0: string;
}

interface TextEntry {
  node: TextNodeLike;
  start: number;
  end: number;
}

const isWeb = Platform.OS === "web";
const ALL_SUFFIX = "-all";
const CURRENT_SUFFIX = "-current";
const STYLE_PREFIX = "paseo-markdown-find-style-";

function getDocument(): DocumentLike | null {
  if (!isWeb) return null;
  return (globalThis as unknown as { document?: DocumentLike }).document ?? null;
}

function getHighlightApi(): {
  Highlight: HighlightConstructor;
  highlights: HighlightRegistry;
} | null {
  if (!isWeb) return null;
  const globals = globalThis as unknown as {
    Highlight?: HighlightConstructor;
    CSS?: { highlights?: HighlightRegistry };
  };
  if (typeof globals.Highlight !== "function" || !globals.CSS?.highlights) return null;
  return { Highlight: globals.Highlight, highlights: globals.CSS.highlights };
}

function getStyleElement(doc: DocumentLike, highlightId: string): StyleElement | null {
  return doc.getElementById(`${STYLE_PREFIX}${highlightId}`);
}

function ensureHighlightStyle(
  doc: DocumentLike,
  highlightId: string,
  colors: HighlightColors,
): void {
  const existing = getStyleElement(doc, highlightId);
  const style =
    existing ??
    (() => {
      const created = doc.createElement("style");
      created.id = `${STYLE_PREFIX}${highlightId}`;
      doc.head?.appendChild(created);
      return created;
    })();
  style.textContent = [
    `::highlight(${highlightId}${ALL_SUFFIX}) { background-color: color-mix(in srgb, ${colors.accent} 34%, transparent); color: inherit; }`,
    `::highlight(${highlightId}${CURRENT_SUFFIX}) { background-color: ${colors.statusWarning}; color: ${colors.accentForeground}; }`,
  ].join("\n");
}

export function clearMarkdownFind(highlightId: string): void {
  const doc = getDocument();
  if (!doc) return;
  const api = getHighlightApi();
  api?.highlights.delete(`${highlightId}${ALL_SUFFIX}`);
  api?.highlights.delete(`${highlightId}${CURRENT_SUFFIX}`);
  getStyleElement(doc, highlightId)?.remove?.();
}

function textEntries(root: ElementLike): TextEntry[] {
  const entries: TextEntry[] = [];
  let offset = 0;
  const walk = (node: unknown) => {
    const current = node as {
      nodeType?: number;
      nodeValue?: string | null;
      tagName?: string;
      childNodes?: ArrayLike<unknown>;
    };
    if (current.nodeType === 3) {
      const value = current.nodeValue ?? "";
      const start = offset;
      offset += value.length;
      if (value) entries.push({ node: node as TextNodeLike, start, end: offset });
      return;
    }
    if (current.nodeType !== 1) return;
    const tag = current.tagName?.toUpperCase();
    if (tag === "SCRIPT" || tag === "STYLE") return;
    for (let i = 0; i < (current.childNodes?.length ?? 0); i++) walk(current.childNodes![i]);
  };
  walk(root);
  return entries;
}

function rangeForMatch(
  doc: DocumentLike,
  entries: readonly TextEntry[],
  start: number,
  end: number,
): RangeLike[] {
  const ranges: RangeLike[] = [];
  for (const entry of entries) {
    const from = Math.max(start, entry.start);
    const to = Math.min(end, entry.end);
    if (from >= to) continue;
    const range = doc.createRange();
    range.setStart(entry.node, from - entry.start);
    range.setEnd(entry.node, to - entry.start);
    ranges.push(range);
  }
  return ranges;
}

function scrollMatchIntoView(range: RangeLike | undefined): void {
  if (!range) return;
  const start = range.startContainer as { parentElement?: ElementLike | null } | null | undefined;
  start?.parentElement?.scrollIntoView?.({ block: "center", behavior: "smooth" });
}

/**
 * 在 Markdown 的已渲染文本上标记全部匹配与当前匹配，返回匹配总数。
 * 使用 CSS Custom Highlight API 只改高亮绘制，不改 Markdown 自己的 DOM。
 */
export function applyMarkdownFind(
  contentRef: unknown,
  query: string,
  activeIndex: number,
  highlightId: string,
  colors: HighlightColors,
): number {
  const doc = getDocument();
  const root = domNode(contentRef) as unknown as ElementLike | null;
  if (!doc || !root) return 0;

  const api = getHighlightApi();
  const allName = `${highlightId}${ALL_SUFFIX}`;
  const currentName = `${highlightId}${CURRENT_SUFFIX}`;
  if (!query.trim()) {
    api?.highlights.delete(allName);
    api?.highlights.delete(currentName);
    return 0;
  }

  const entries = textEntries(root);
  const text = entries
    .map((entry) => (entry.node.nodeValue ?? "").slice(0, entry.end - entry.start))
    .join("");
  const matches = findTextMatches(text, query);
  if (!matches.length) {
    api?.highlights.delete(allName);
    api?.highlights.delete(currentName);
    return 0;
  }

  const allRanges: RangeLike[] = [];
  let currentRanges: RangeLike[] = [];
  const current = activeIndex >= 0 && activeIndex < matches.length ? activeIndex : 0;
  for (let i = 0; i < matches.length; i++) {
    const range = rangeForMatch(doc, entries, matches[i]!.start, matches[i]!.end);
    allRanges.push(...range);
    if (i === current) currentRanges = range;
  }

  if (api) {
    ensureHighlightStyle(doc, highlightId, colors);
    api.highlights.set(allName, new api.Highlight(...allRanges));
    api.highlights.set(currentName, new api.Highlight(...currentRanges));
  }
  scrollMatchIntoView(currentRanges[0]);
  return matches.length;
}

/** 让预览根节点可获得键盘焦点，并在点击预览内部时重新取得焦点。 */
export function focusMarkdownFindRoot(rootRef: unknown): void {
  const doc = getDocument();
  const root = domNode(rootRef) as unknown as ElementLike | null;
  if (!doc || !root) return;
  root.setAttribute?.("tabindex", "-1");
  root.focus?.();
}

export function markdownFindIsFocused(rootRef: unknown): boolean {
  const doc = getDocument();
  const root = domNode(rootRef) as unknown as ElementLike | null;
  if (!doc || !root) return false;
  return doc.activeElement === root || root.contains?.(doc.activeElement) === true;
}

/** 只有当前聚焦的预览才响应 Esc，避免分屏时另一个文件也被关掉查找栏。 */
export function listenForMarkdownEscape(
  onEscape: () => void,
  shouldHandle: () => boolean = () => true,
): () => void {
  const doc = getDocument();
  if (!doc) return () => {};
  const handler = (event: KeyLikeEvent) => {
    if (event.key !== "Escape") return;
    if (!shouldHandle()) return;
    event.preventDefault();
    event.stopPropagation();
    onEscape();
  };
  doc.addEventListener("keydown", handler, true);
  return () => doc.removeEventListener("keydown", handler, true);
}
