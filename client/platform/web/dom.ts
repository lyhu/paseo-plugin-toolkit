import { Platform } from "react-native";

// Web 端基础 DOM 抽象、可见性观察、焦点、存储与对话框封装。
// 本插件在无 DOM lib 下进行类型检查，仅声明实际使用的最小接口。

export interface DomFile {
  name: string;
  type: string;
  size: number;
}
export interface DomStyle {
  [property: string]: string | undefined;
}
export interface DomInput {
  type: string;
  multiple: boolean;
  accept: string;
  style: { display: string };
  files: ArrayLike<DomFile> | null;
  onchange: (() => void) | null;
  addEventListener(type: "cancel", listener: () => void): void;
  click(): void;
  remove(): void;
}
export interface DomTextArea {
  value: string;
  rows: number;
  readOnly: boolean;
  scrollHeight: number;
  style: DomStyle;
  setAttribute(name: string, value: string): void;
  remove(): void;
}
export interface DomDiv {
  textContent: string;
  offsetWidth: number;
  offsetHeight: number;
  appendChild(node: DomDiv): void;
  style: DomStyle;
  innerHTML: string;
  setAttribute(name: string, value: string): void;
  remove(): void;
}
export interface DataTransferLike {
  types?: ArrayLike<string>;
  files?: ArrayLike<DomFile>;
  items?: ArrayLike<{ kind: string; type: string; getAsFile(): DomFile | null }>;
  dropEffect?: string;
}
export interface DomEvent {
  preventDefault(): void;
  stopPropagation(): void;
  clipboardData?: DataTransferLike | null;
  dataTransfer?: DataTransferLike | null;
}
/** A DOM element as far as this module is concerned. */
export interface DomElement {
  clientWidth: number;
  parentElement?: DomElement | null;
  addEventListener(type: string, listener: (event: DomEvent) => void): void;
  removeEventListener(type: string, listener: (event: DomEvent) => void): void;
  appendChild?(node: unknown): void;
  focus?(): void;
}
export interface DomImage {
  src: string;
  naturalWidth: number;
  naturalHeight: number;
  decode(): Promise<void>;
}
export interface DomStyleNode {
  id: string;
  textContent: string | null;
  remove?(): void;
}
export interface DomCanvas {
  width: number;
  height: number;
  getContext(type: "2d"): {
    imageSmoothingQuality: string;
    drawImage(
      image: DomImage,
      sx: number,
      sy: number,
      sw: number,
      sh: number,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
    ): void;
  } | null;
  toDataURL(type: string, quality: number): string;
}
export interface TooltipEvent {
  target: unknown;
  relatedTarget: unknown;
  pointerType?: string;
  key?: string;
}
export interface SurfaceElement {
  clientWidth: number;
  clientHeight: number;
  isConnected?: boolean;
  parentElement?: SurfaceElement | null;
  getAttribute?(name: string): string | null;
}
export interface WebListNode {
  scrollHeight: number;
  firstElementChild: unknown;
  scroll(options: { top: number; behavior: "smooth" | "instant" }): void;
}
export type WebList = { getScrollableNode(): unknown } | null;

export type ResizeObserverLike = { observe(target: unknown): void; disconnect(): void };
type MutationObserverLike = {
  observe(target: unknown, options: { attributes: boolean; attributeFilter: string[] }): void;
  disconnect(): void;
};

export const isWeb = Platform.OS === "web";
export const ResizeObserverCtor = (
  globalThis as { ResizeObserver?: new (callback: () => void) => ResizeObserverLike }
).ResizeObserver;

declare const document: {
  createElement(tag: "input"): DomInput;
  createElement(tag: "textarea"): DomTextArea;
  createElement(tag: "div"): DomDiv;
  createElement(tag: "img"): DomImage;
  createElement(tag: "canvas"): DomCanvas;
  createElement(tag: "style"): DomStyleNode;
  getElementById(id: string): DomStyleNode | null;
  body: { appendChild(node: unknown): void };
  head: { appendChild(node: DomStyleNode): void } | null;
  activeElement: unknown;
  addEventListener(type: string, listener: (event: TooltipEvent) => void, capture: boolean): void;
  removeEventListener(
    type: string,
    listener: (event: TooltipEvent) => void,
    capture: boolean,
  ): void;
};
declare const window: {
  innerWidth: number;
  innerHeight: number;
  getComputedStyle(element: unknown): DomStyle;
  matchMedia?(query: string): { matches: boolean };
};
declare const localStorage:
  | { getItem(key: string): string | null; setItem(key: string, value: string): void }
  | undefined;

/** Use the browser's measured end, including a footer still being laid out. */
export function scrollWebListToEnd(list: WebList, animated = false): void {
  if (!isWeb || !list) return;
  const node = list.getScrollableNode() as WebListNode | null;
  // React Native Web replaces node.scrollTo with its {y, animated} API.
  node?.scroll({ top: node.scrollHeight, behavior: animated ? "smooth" : "instant" });
}

export function watchWebListSize(list: WebList, changed: () => void): () => void {
  if (!isWeb || !list) return () => {};
  const node = list.getScrollableNode() as WebListNode | null;
  if (!node) return () => {};
  changed();
  if (!ResizeObserverCtor) return () => {};
  let disposed = false;
  const observer = new ResizeObserverCtor(() => {
    if (!disposed) changed();
  });
  observer.observe(node);
  if (node.firstElementChild) observer.observe(node.firstElementChild);
  return () => {
    disposed = true;
    observer.disconnect();
  };
}

/** The DOM node behind a React Native ref on web (react-native-web refs are the host elements). */
export function domNode(ref: unknown): DomElement | null {
  if (!isWeb || !ref || typeof ref !== "object") return null;
  const candidate = ref as Partial<DomElement> & { getNativeRef?: () => unknown };
  if (typeof candidate.addEventListener === "function") return candidate as DomElement;
  const inner = candidate.getNativeRef?.();
  return inner && typeof (inner as DomElement).addEventListener === "function"
    ? (inner as DomElement)
    : null;
}

/** Scrolls a React Native view's element to the middle of its scroller (web; list estimates can be off for tall rows). */
export function scrollIntoView(ref: unknown): void {
  const node = domNode(ref) as
    | (DomElement & { scrollIntoView?(options: { block: string; behavior: string }): void })
    | null;
  node?.scrollIntoView?.({ block: "center", behavior: "smooth" });
}

interface KeyEventLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

/** Calls `onFind` for ⌘F / Ctrl+F instead of the browser's own find. */
export function listenForFind(
  onFind: () => void,
  /** Returning false leaves the key to another focused surface. */
  shouldHandle: () => boolean = () => true,
): () => void {
  const target = globalThis as {
    addEventListener?(
      type: "keydown",
      listener: (event: KeyEventLike) => void,
      capture: boolean,
    ): void;
    removeEventListener?(
      type: "keydown",
      listener: (event: KeyEventLike) => void,
      capture: boolean,
    ): void;
  };
  if (!isWeb || !target.addEventListener) return () => {};
  const handler = (event: KeyEventLike) => {
    if (
      !(event.metaKey || event.ctrlKey) ||
      event.key.toLowerCase() !== "f" ||
      event.shiftKey ||
      event.altKey
    )
      return;
    if (!shouldHandle()) return;
    event.preventDefault();
    event.stopPropagation();
    onFind();
  };
  target.addEventListener("keydown", handler, true);
  return () => target.removeEventListener?.("keydown", handler, true);
}

const COPIED_STYLES = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "lineHeight",
  "letterSpacing",
  "wordSpacing",
  "textTransform",
  "textIndent",
  "whiteSpace",
  "wordWrap",
  "overflowWrap",
  "wordBreak",
  "tabSize",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
] as const;

export interface TextMeasurer {
  /** Content height of `text` laid out like `source`, or null when it can't be measured yet. */
  measure(source: DomElement | null, text: string): number | null;
  dispose(): void;
}

/** Paseo's composer/input/height.web.ts: a hidden mirror textarea measures the draft's scrollHeight. */
export function createTextMeasurer(): TextMeasurer | null {
  if (!isWeb || typeof document === "undefined") return null;
  const mirror = document.createElement("textarea");
  mirror.setAttribute("aria-hidden", "true");
  mirror.setAttribute("tabindex", "-1");
  mirror.readOnly = true;
  mirror.rows = 1;
  Object.assign(mirror.style, {
    position: "absolute",
    top: "0",
    left: "0",
    visibility: "hidden",
    pointerEvents: "none",
    overflow: "hidden",
    border: "0",
    margin: "0",
    resize: "none",
    zIndex: "-1",
    boxSizing: "border-box",
    height: "0",
  });
  document.body.appendChild(mirror);
  return {
    measure(source, text) {
      if (!source || source.clientWidth <= 0) return null;
      const computed = window.getComputedStyle(source);
      for (const property of COPIED_STYLES) mirror.style[property] = computed[property];
      mirror.style.width = `${source.clientWidth}px`;
      mirror.value = text.endsWith("\n") ? `${text} ` : text;
      return mirror.scrollHeight;
    },
    dispose: () => mirror.remove(),
  };
}

/** Layout presence, not viewport intersection: scrolling must not disconnect a surface. */
export function surfaceIsVisible(node: unknown): boolean {
  if (!node) return false;
  if (!isWeb) return true;
  const element = node as SurfaceElement;
  if (element.isConnected === false || !(element.clientWidth > 0) || !(element.clientHeight > 0))
    return false;
  for (
    let current: SurfaceElement | null | undefined = element;
    current;
    current = current.parentElement
  ) {
    if (
      current.getAttribute?.("aria-hidden") === "true" ||
      current.getAttribute?.("hidden") != null
    )
      return false;
    const style = window.getComputedStyle(current);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse"
    )
      return false;
  }
  return true;
}

/** Expo may retain a mounted screen under a hidden ancestor after navigation. */
export function observeSurfaceVisibility(node: unknown, onChange: () => void): () => void {
  if (!isWeb || !node) return () => {};
  const element = node as SurfaceElement;
  const resize = ResizeObserverCtor ? new ResizeObserverCtor(onChange) : null;
  resize?.observe(element);
  const MutationObserverCtor = (
    globalThis as { MutationObserver?: new (callback: () => void) => MutationObserverLike }
  ).MutationObserver;
  const mutation = MutationObserverCtor ? new MutationObserverCtor(onChange) : null;
  for (
    let current: SurfaceElement | null | undefined = element;
    current;
    current = current.parentElement
  ) {
    mutation?.observe(current, {
      attributes: true,
      attributeFilter: ["style", "class", "hidden", "aria-hidden"],
    });
  }
  return () => {
    resize?.disconnect();
    mutation?.disconnect();
  };
}

/** Calls back when the element's width changes (the draft re-wraps). */
export function observeWidth(element: DomElement | null, onChange: () => void): () => void {
  if (!isWeb || !element || !ResizeObserverCtor) return () => {};
  let width = element.clientWidth;
  const observer = new ResizeObserverCtor(() => {
    if (Math.abs(element.clientWidth - width) < 1) return;
    width = element.clientWidth;
    onChange();
  });
  observer.observe(element);
  return () => observer.disconnect();
}

/** A touch screen is present (an iPad, a touch laptop), even next to a mouse or trackpad. */
export function hasTouchScreen(): boolean {
  if (!isWeb || typeof window === "undefined") return false;
  const query = (window as { matchMedia?: (query: string) => { matches: boolean } }).matchMedia?.(
    "(any-pointer: coarse)",
  );
  const points =
    (window as { navigator?: { maxTouchPoints?: number } }).navigator?.maxTouchPoints ?? 0;
  return Boolean(query?.matches) || points > 0;
}

/** utils/web-focus.ts focusWithRetries: keeps trying for a moment while the surface mounts. */
export function focusWithRetries(element: () => DomElement | null, timeoutMs = 1500): () => void {
  if (!isWeb) return () => {};
  let cancelled = false;
  const deadline = Date.now() + timeoutMs;
  const tick = () => {
    if (cancelled) return;
    const node = element();
    try {
      node?.focus?.();
    } catch {
      // ignore
    }
    if ((node && document.activeElement === node) || Date.now() >= deadline) return;
    requestAnimationFrame(() => requestAnimationFrame(tick));
  };
  requestAnimationFrame(tick);
  return () => {
    cancelled = true;
  };
}

/** A value from the browser's localStorage; null off the web or when storage can't be read. */
export function readWebStorage(key: string): string | null {
  if (!isWeb) return null;
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Writes to the browser's localStorage; a no-op off the web or when storage refuses (quota, disabled). */
export function writeWebStorage(key: string, value: string): void {
  if (!isWeb) return;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    // Quota exceeded or storage disabled.
  }
}

const mountedStyleCounts = new Map<string, number>();

/** Adds a stylesheet to the page once, updating it when the CSS changes; a no-op off the web. */
export function ensureStyle(id: string, css: string): void {
  if (!isWeb || typeof document === "undefined" || !document.head) return;
  const existing = document.getElementById(id);
  if (existing) {
    if (existing.textContent !== css) existing.textContent = css;
    return;
  }
  const node = document.createElement("style");
  node.id = id;
  node.textContent = css;
  document.head.appendChild(node);
}

/** 引用计数安全地挂载样式标签，最后一个使用者卸载时自动移除 DOM 节点。 */
export function mountStyle(id: string, css: string): () => void {
  if (!isWeb || typeof document === "undefined" || !document.head) return () => {};
  ensureStyle(id, css);
  mountedStyleCounts.set(id, (mountedStyleCounts.get(id) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = (mountedStyleCounts.get(id) ?? 1) - 1;
    if (next > 0) {
      mountedStyleCounts.set(id, next);
      return;
    }
    mountedStyleCounts.delete(id);
    document.getElementById(id)?.remove?.();
  };
}

/** Whether the pointer can hover, as on desktop web; false on phones, true when the browser can't say. */
export function hoverCapable(): boolean {
  if (!isWeb) return false;
  try {
    return typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(hover: hover)").matches
      : true;
  } catch {
    return true;
  }
}

const webHost = globalThis as unknown as {
  paseoDesktop?: {
    dialog?: {
      ask?: (
        message: string,
        options: { title: string; okLabel: string; cancelLabel: string; kind: "warning" | "info" },
      ) => Promise<boolean>;
    };
  };
  confirm?: (message?: string) => boolean;
};

export interface WebConfirmInput {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive: boolean;
}

/** Paseo's confirmDialog on the web: the Electron dialog on desktop, confirm() in a browser. False off the web. */
export async function confirmOnWeb(input: WebConfirmInput): Promise<boolean> {
  if (!isWeb) return false;
  (document.activeElement as { blur?: () => void } | null)?.blur?.();
  const ask = webHost.paseoDesktop?.dialog?.ask;
  if (typeof ask === "function") {
    return ask(input.message, {
      title: input.title,
      okLabel: input.confirmLabel,
      cancelLabel: input.cancelLabel,
      kind: input.destructive ? "warning" : "info",
    });
  }
  return webHost.confirm ? webHost.confirm(`${input.title}\n\n${input.message}`) : false;
}
