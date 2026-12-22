import type { Element, MutationObserverApi } from "../chat-view/dom";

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
