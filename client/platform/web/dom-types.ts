/**
 * The plugin's shared TS config has no DOM library, so the minimal DOM surface the plugin actually
 * touches is declared here once. Each web-only adapter (`sticky/dom`, `readonly/dom`,
 * `quick-questions/draft-pill`) imports these shapes and declares the globals it uses, so the host conversation
 * selectors, styles and observers stay private to the feature that owns them.
 */

export interface Element {
  parentElement: Element | null;
  nextElementSibling: Element | null;
  previousElementSibling: Element | null;
  textContent: string | null;
  isConnected: boolean;
  clientWidth: number;
  clientHeight: number;
  clientLeft: number;
  clientTop: number;
  scrollTop: number;
  scrollHeight: number;
  firstElementChild: Element | null;
  lastElementChild: Element | null;
  value?: string;
  focus(): void;
  dispatchEvent(event: unknown): boolean;
  setSelectionRange(start: number, end: number): void;
  scrollIntoView(options: { block: string; behavior: string }): void;
  style: Record<string, string>;
  classList: { add(...tokens: string[]): void };
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  closest(selector: string): Element | null;
  querySelector(selector: string): Element | null;
  querySelectorAll(selector: string): ArrayLike<Element>;
  getBoundingClientRect(): {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  };
  contains(other: unknown): boolean;
  appendChild(element: Element): void;
  insertBefore(element: Element, before: Element | null): void;
  cloneNode(deep?: boolean): Element;
  addEventListener(name: string, callback: (event: unknown) => void): void;
  removeEventListener(name: string, callback: (event: unknown) => void): void;
  remove(): void;
}

export interface Document {
  body: Element;
  hidden?: boolean;
  visibilityState?: string;
  createElement(tag: string): Element;
  createElementNS(namespace: string, tag: string): Element;
  addEventListener(name: string, callback: (event: unknown) => void, capture?: boolean): void;
  removeEventListener(name: string, callback: (event: unknown) => void, capture?: boolean): void;
}

export interface Window {
  innerWidth: number;
  innerHeight: number;
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(id: number): void;
  getComputedStyle(element: Element): Record<string, string>;
  addEventListener(name: string, callback: (event: unknown) => void, capture?: boolean): void;
  removeEventListener(name: string, callback: (event: unknown) => void, capture?: boolean): void;
}

export interface MutationObserverApi {
  observe(element: Element, options: Record<string, boolean | string[]>): void;
  disconnect(): void;
}

export interface ResizeObserverApi {
  observe(element: Element): void;
  disconnect(): void;
}

/** The subset of `window` the composer bridge reaches for when restoring a draft. */
export interface WindowConstructors {
  HTMLTextAreaElement?: { prototype: object };
  Event?: new (type: string, options?: { bubbles?: boolean }) => unknown;
  KeyboardEvent?: new (
    type: string,
    options?: { key?: string; code?: string; bubbles?: boolean; cancelable?: boolean },
  ) => unknown;
}

/** 共享的极简 Web Document 接口，避免将 DOM lib 引入原生 bundle。 */
export interface WebDocument {
  body: Element;
  activeElement: Element | null;
  createElement(tag: string): Element;
  createElementNS(namespace: string, tag: string): Element;
  createTextNode(text: string): Element;
  querySelectorAll(selector: string): ArrayLike<Element>;
  addEventListener(name: string, callback: (event: unknown) => void, capture?: boolean): void;
  removeEventListener(name: string, callback: (event: unknown) => void, capture?: boolean): void;
}

/** 共享的极简 Web Window 接口。 */
export interface WebWindow {
  innerWidth: number;
  innerHeight: number;
  location: { pathname: string; search: string };
  history: History;
  getComputedStyle(element: Element): { backgroundColor: string };
  addEventListener(name: string, callback: (event: unknown) => void): void;
  removeEventListener(name: string, callback: (event: unknown) => void): void;
  dispatchEvent(event: unknown): boolean;
}

export interface SidebarMutation {
  target: Element;
  addedNodes: ArrayLike<Element>;
  removedNodes: ArrayLike<Element>;
}

export type SidebarMutationObserver = new (
  callback: (records: readonly SidebarMutation[]) => void,
) => MutationObserverApi & { takeRecords(): SidebarMutation[] };

/** 判断 DOM 节点当前已挂载且具有非零可见尺寸。 */
export const visibleNode = (node: Element): boolean =>
  node.isConnected && node.clientWidth > 0 && node.clientHeight > 0;
