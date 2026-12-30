import { useEffect, useRef } from "react";
import type {
  Document,
  Element,
  MutationObserverApi,
  ResizeObserverApi,
} from "../platform/web/dom-types";

/**
 * Paseo 的归档撤销 Toast 由宿主创建，插件没有移动它的公开 API。这里只调整宿主 Toast
 * 外层容器的定位，不移动节点，也不重建撤销逻辑：按钮、快捷键和超时仍归宿主所有。
 */
const TOAST_SELECTOR = '[data-testid="agent-archived-toast"]';
const DOCK_SELECTOR = '[data-testid="toolkit-session-list-undo-dock"]';
const HOST_ATTRIBUTE = "data-toolkit-session-undo-host";
const ACTIVE_ATTRIBUTE = "data-toolkit-session-undo-active";
const STYLE_ATTRIBUTE = "data-toolkit-session-undo-style";
const TOP_VARIABLE = "--toolkit-session-undo-top";
const LEFT_VARIABLE = "--toolkit-session-undo-left";
const WIDTH_VARIABLE = "--toolkit-session-undo-width";
const HEIGHT_VARIABLE = "--toolkit-session-undo-height";
const DOCK_GAP = 8;

const DOCK_STYLES = `
[${HOST_ATTRIBUTE}] {
  position: fixed !important;
  top: var(${TOP_VARIABLE}) !important;
  left: var(${LEFT_VARIABLE}) !important;
  right: auto !important;
  bottom: auto !important;
  width: var(${WIDTH_VARIABLE}) !important;
}
${DOCK_SELECTOR}[${ACTIVE_ATTRIBUTE}] {
  height: calc(var(${HEIGHT_VARIABLE}, 0px) + ${DOCK_GAP}px) !important;
}
`;

type DockStyle = Element["style"] & {
  setProperty(name: string, value: string): void;
  getPropertyValue(name: string): string;
  removeProperty(name: string): void;
};
type DockElement = Element & { ownerDocument: DockDocument; style: DockStyle };
type DockWindow = {
  getComputedStyle(element: Element): Record<string, string>;
  addEventListener(name: string, callback: (event: unknown) => void): void;
  removeEventListener(name: string, callback: (event: unknown) => void): void;
};
type DockDocument = Document & {
  defaultView?: DockWindow | null;
  head?: Element | null;
  querySelector(selector: string): Element | null;
  querySelectorAll(selector: string): ArrayLike<Element>;
};
type ResizeObserverConstructor = new (callback: () => void) => ResizeObserverApi;

interface DockMutationRecord {
  type?: string;
  target?: unknown;
  addedNodes?: ArrayLike<unknown>;
  removedNodes?: ArrayLike<unknown>;
}

type DockMutationObserverCtor = new (
  callback: (records: DockMutationRecord[]) => void,
) => MutationObserverApi;

declare const document: DockDocument | undefined;
declare const MutationObserver: DockMutationObserverCtor | undefined;
declare const ResizeObserver: ResizeObserverConstructor | undefined;

interface SharedController {
  callbacks: Set<() => void>;
  dispose: () => void;
}

const controllers = new WeakMap<object, SharedController>();

function isVisible(element: DockElement, requireHeight: boolean): boolean {
  if (!element.isConnected) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || (requireHeight && rect.height <= 0)) return false;
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  return style?.display !== "none" && style?.visibility !== "hidden";
}

function onlyVisibleDock(doc: DockDocument): DockElement | null {
  const docks = Array.from(doc.querySelectorAll(DOCK_SELECTOR)).filter((element) =>
    isVisible(element as DockElement, false),
  );
  return docks.length === 1 ? (docks[0] as DockElement) : null;
}

function findToast(doc: DockDocument): DockElement | null {
  const toast = doc.querySelector(TOAST_SELECTOR);
  return toast && isVisible(toast as DockElement, true) ? (toast as DockElement) : null;
}

/** 找到真正负责绝对定位的 Toast 外层容器，而不是只改提示内部的小卡片。 */
function findToastContainer(doc: DockDocument, toast: DockElement): DockElement | null {
  let element = toast.parentElement as DockElement | null;
  while (element && element !== doc.body) {
    const position = doc.defaultView?.getComputedStyle(element).position;
    if (position === "absolute" || position === "fixed") return element;
    element = element.parentElement as DockElement | null;
  }
  return null;
}

function setVariable(element: DockElement, name: string, value: string): void {
  if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
}

function removeVariable(element: DockElement, name: string): void {
  if (element.style.getPropertyValue(name)) element.style.removeProperty(name);
}

function createController(doc: DockDocument, notifyReleased: () => void): () => void {
  let active: { host: DockElement; dock: DockElement; styles: DockElement } | null = null;
  let scheduled = false;
  let disposed = false;
  let resizeObserver: ResizeObserverApi | undefined;
  let activeAttrObserver: MutationObserverApi | undefined;
  let layoutListenersAttached = false;

  const schedule = () => {
    if (scheduled || disposed) return;
    scheduled = true;
    // 在浏览器绘制前处理 React 对 Toast 的替换/移除，避免其他 Toast 闪到会话列表里。
    queueMicrotask(() => {
      scheduled = false;
      if (!disposed) sync();
    });
  };

  const attachLayoutListeners = () => {
    if (layoutListenersAttached) return;
    layoutListenersAttached = true;
    doc.addEventListener("scroll", schedule, true);
    doc.defaultView?.addEventListener("resize", schedule);
  };

  const detachLayoutListeners = () => {
    if (!layoutListenersAttached) return;
    layoutListenersAttached = false;
    doc.removeEventListener("scroll", schedule, true);
    doc.defaultView?.removeEventListener("resize", schedule);
  };

  const detach = (notify: boolean) => {
    if (!active) return;
    const { host, dock, styles } = active;
    active = null;
    detachLayoutListeners();
    activeAttrObserver?.disconnect();
    activeAttrObserver = undefined;
    host.removeAttribute(HOST_ATTRIBUTE);
    for (const name of [TOP_VARIABLE, LEFT_VARIABLE, WIDTH_VARIABLE]) removeVariable(host, name);
    dock.removeAttribute(ACTIVE_ATTRIBUTE);
    removeVariable(dock, HEIGHT_VARIABLE);
    styles.remove();
    resizeObserver?.disconnect();
    resizeObserver = undefined;
    if (notify) {
      try {
        notifyReleased();
      } catch {
        /* 列表刷新失败不应影响宿主撤销提示。 */
      }
    }
  };

  const position = (host: DockElement, dock: DockElement) => {
    const dockRect = dock.getBoundingClientRect();
    setVariable(host, TOP_VARIABLE, `${dockRect.top}px`);
    setVariable(host, LEFT_VARIABLE, `${dockRect.left}px`);
    setVariable(host, WIDTH_VARIABLE, `${dockRect.width}px`);
    const hostHeight = host.getBoundingClientRect().height;
    setVariable(dock, HEIGHT_VARIABLE, `${Math.max(0, Math.ceil(hostHeight))}px`);
  };

  const attach = (host: DockElement, dock: DockElement) => {
    const styles = doc.createElement("style") as DockElement;
    styles.setAttribute(STYLE_ATTRIBUTE, "");
    styles.textContent = DOCK_STYLES;
    (doc.head ?? doc.body).appendChild(styles);
    host.setAttribute(HOST_ATTRIBUTE, "");
    dock.setAttribute(ACTIVE_ATTRIBUTE, "");
    active = { host, dock, styles };
    attachLayoutListeners();
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(schedule);
      resizeObserver.observe(host);
      resizeObserver.observe(dock);
    }
    // 仅在停靠激活期间监听宿主页容器自身样式改写，避免空闲时全局观察全页属性变更。
    if (typeof MutationObserver !== "undefined") {
      activeAttrObserver = new MutationObserver(() => schedule());
      activeAttrObserver.observe(host, { attributes: true, attributeFilter: ["style", "class"] });
    }
    position(host, dock);
  };

  function sync(): void {
    if (disposed) return;
    // 先查归档提示（99.9% 的空闲时间不存在），避免无提示时触发停靠位 getBoundingClientRect 回流。
    const toast = findToast(doc);
    if (!toast) {
      detach(true);
      return;
    }
    const dock = onlyVisibleDock(doc);
    const host = dock ? findToastContainer(doc, toast) : null;
    if (!dock || !host) {
      detach(true);
      return;
    }
    if (active?.host === host && active.dock === dock) {
      position(host, dock);
      return;
    }
    detach(false);
    attach(host, dock);
  }

  const RELEVANT_SELECTOR = `${TOAST_SELECTOR}, ${DOCK_SELECTOR}`;

  const nodeTouchesDockOrToast = (node: unknown): boolean => {
    const el = node as
      | (Element & {
          nodeType?: number;
          firstElementChild?: Element | null;
          matches?: (selector: string) => boolean;
          querySelector?: (selector: string) => Element | null;
        })
      | null;
    if (!el || el.nodeType !== 1) return false;
    if (typeof el.matches === "function") {
      try {
        if (el.matches(RELEVANT_SELECTOR)) return true;
      } catch {
        // 忽略受限环境 matches 异常
      }
    }
    // 普通流式输出叶子元素无子元素时直接跳过，避免无谓 querySelector。
    if (!el.firstElementChild && typeof el.firstElementChild !== "undefined") return false;
    return typeof el.querySelector === "function"
      ? Boolean(el.querySelector(RELEVANT_SELECTOR))
      : false;
  };

  const hasRelevantMutation = (nodes: ArrayLike<unknown> | undefined): boolean => {
    if (!nodes) return false;
    for (let i = 0; i < nodes.length; i += 1) {
      if (nodeTouchesDockOrToast(nodes[i])) return true;
    }
    return false;
  };

  // 空闲时仅在新增/移除涉及归档 Toast 或停靠位，或 data-testid 变更时调度，
  // 彻底过滤流式对话吐字与常规侧栏 DOM 变动引发的全文档查询。
  const observer =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver((records) => {
          if (
            active ||
            !Array.isArray(records) ||
            records.length === 0 ||
            records.some(
              (record) =>
                record.type === "attributes" ||
                hasRelevantMutation(record.addedNodes) ||
                hasRelevantMutation(record.removedNodes),
            )
          ) {
            schedule();
          }
        })
      : undefined;
  observer?.observe(doc.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["data-testid"],
  });

  // sync 在首次挂载时立即生效，无需等下一帧才能给出现在已有的提示让位。
  sync();

  return () => {
    disposed = true;
    observer?.disconnect();
    detachLayoutListeners();
    detach(false);
  };
}

/**
 * 在 Web 文档内唯一管理归档提示的停靠。多个面板共享一个控制器，只有页面中恰好存在一个
 * 可见停靠位时才会接管；否则恢复宿主提示的默认位置。
 */
export function installSessionUndoDock(doc: object, onReleased?: () => void): () => void {
  const target = doc as DockDocument;
  let shared = controllers.get(target);
  if (!shared) {
    const callbacks = new Set<() => void>();
    const dispose = createController(target, () => {
      for (const callback of Array.from(callbacks)) {
        try {
          callback();
        } catch {
          /* 单个面板刷新失败时仍要继续通知其他面板。 */
        }
      }
    });
    shared = { callbacks, dispose };
    controllers.set(target, shared);
  }
  const controller = shared;
  const callback = onReleased ?? (() => {});
  controller.callbacks.add(callback);
  return () => {
    controller.callbacks.delete(callback);
    if (controller.callbacks.size > 0) return;
    controller.dispose();
    controllers.delete(target);
  };
}

/** 会话列表面板挂载期间注册 Web 停靠；原生端没有宿主 Toast DOM 时自动跳过。 */
export function useSessionUndoDock(onReleased: () => void): void {
  const latest = useRef(onReleased);
  latest.current = onReleased;
  useEffect(() => {
    if (typeof document === "undefined") return;
    return installSessionUndoDock(document, () => latest.current());
  }, []);
}
