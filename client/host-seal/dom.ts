import type { Document, Element, ResizeObserverApi, Window } from "../platform/web/dom-types";
import { findUniqueInPane } from "../platform/host-page/pane-probe";

declare const document: Document;
declare const window: Window;
declare const ResizeObserver: (new (callback: () => void) => ResizeObserverApi) | undefined;

/** 宿主 Agent 会话的滚动视口。 */
const SCROLL_SELECTOR = '[data-testid="agent-chat-scroll"]';
/** 从锚点向上找会话视口的层级上限，防止异常 DOM 下无限攀升。 */
const SEARCH_DEPTH = 24;
/** 印章距会话视口左上角的偏移。 */
const OFFSET_TOP = 10;
const OFFSET_LEFT = 14;

export const HOST_SEAL_ATTR = "data-toolkit-host-seal";
/**
 * 印章与吸顶提问层挂在同一个父节点下；吸顶提问层的 z-index 为 20，
 * 印章必须低于它，重叠时吸顶提问始终在最前面。
 */
export const HOST_SEAL_Z_INDEX = "10";

export interface HostSealAppearance {
  /** 主机名，只显示这一项。 */
  label: string;
  /** 文字与边框颜色，取主题的次要前景色，保持低调。 */
  color: string;
  /** 底色，取主题背景色，正文滚过时不与印章文字混在一起。 */
  background: string;
}

export interface HostSealHandle {
  readonly viewport: Element;
  /** 印章节点与会话视口是否都仍在文档中。 */
  isAttached(): boolean;
  update(appearance: HostSealAppearance): void;
  reposition(): void;
  dispose(): void;
}

/**
 * 输入框药丸行与会话视口同属一个 Agent 面板：从锚点向上，第一个包含会话视口的祖先即该面板。
 * 同一层出现多个视口时无法判定归属，返回 null，绝不把印章挂到相邻面板。
 */
export function findChatViewport(anchor: Element | null): Element | null {
  return findUniqueInPane(anchor, SCROLL_SELECTOR, { maxDepth: SEARCH_DEPTH });
}

const SHARED_FILTER_ID = "toolkit-host-seal-ink";
const SHARED_FILTER_ATTR = "data-toolkit-host-seal-filter";
const sharedFilterRefs = new WeakMap<Document, { count: number; node: Element }>();

/** 全局共享单一 SVG 滤镜节点（按文档引用计数挂载/释放），避免多会话重复创建 GPU 噪声滤镜。 */
function acquireSharedInkFilter(doc: Document): () => void {
  const existing = sharedFilterRefs.get(doc);
  if (existing && existing.node.isConnected) {
    existing.count += 1;
  } else {
    const node = createInkFilter(SHARED_FILTER_ID);
    node.setAttribute(SHARED_FILTER_ATTR, "");
    doc.body?.appendChild(node);
    sharedFilterRefs.set(doc, { count: 1, node });
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const entry = sharedFilterRefs.get(doc);
    if (!entry) return;
    entry.count -= 1;
    if (entry.count <= 0) {
      sharedFilterRefs.delete(doc);
      entry.node.remove();
    }
  };
}

/** 极轻的印泥颗粒与边缘起伏；只作用于印章自身，不影响周围内容。 */
function createInkFilter(id: string): Element {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [name, value] of Object.entries({ width: "0", height: "0", "aria-hidden": "true" }))
    svg.setAttribute(name, value);
  svg.style.position = "absolute";
  const filter = document.createElementNS(ns, "filter");
  for (const [name, value] of Object.entries({
    id,
    x: "-10%",
    y: "-30%",
    width: "120%",
    height: "160%",
  }))
    filter.setAttribute(name, value);
  const steps: Array<[string, Record<string, string>]> = [
    [
      "feTurbulence",
      { type: "fractalNoise", baseFrequency: "0.9", numOctaves: "3", seed: "11", result: "noise" },
    ],
    [
      "feColorMatrix",
      {
        in: "noise",
        type: "matrix",
        values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -0.9 0 0 0 1.4",
        result: "mask",
      },
    ],
    ["feComposite", { in: "SourceGraphic", in2: "mask", operator: "in", result: "inked" }],
    [
      "feTurbulence",
      { type: "fractalNoise", baseFrequency: "0.05", numOctaves: "2", seed: "5", result: "warp" },
    ],
    [
      "feDisplacementMap",
      { in: "inked", in2: "warp", scale: "1.4", xChannelSelector: "R", yChannelSelector: "G" },
    ],
  ];
  for (const [tag, attrs] of steps) {
    const node = document.createElementNS(ns, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    filter.appendChild(node);
  }
  svg.appendChild(filter);
  return svg;
}

function mix(color: string, percent: number) {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

/**
 * 在会话视口左上角挂一枚只写主机名的印章。印章与吸顶提问层同挂在视口的父节点下，
 * 不随正文滚动、不拦截指针事件，层级低于吸顶提问层。
 */
export function mountHostSeal(
  viewport: Element,
  appearance: HostSealAppearance,
): HostSealHandle | null {
  const parent = viewport.parentElement;
  if (!parent) return null;
  const releaseFilter = acquireSharedInkFilter(document);

  const seal = document.createElement("div");
  seal.setAttribute(HOST_SEAL_ATTR, "");
  // 纯展示：主机信息在侧栏与原生头部均可获得，不进入读屏顺序。
  seal.setAttribute("aria-hidden", "true");
  Object.assign(seal.style, {
    position: "absolute",
    zIndex: HOST_SEAL_Z_INDEX,
    pointerEvents: "none",
    userSelect: "none",
    boxSizing: "border-box",
    maxWidth: "140px",
    padding: "3px 8px 2px",
    borderRadius: "4px",
    borderWidth: "1px",
    borderStyle: "solid",
    transform: "rotate(-3deg)",
    transformOrigin: "left top",
    fontFamily: '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif',
    fontSize: "11px",
    fontWeight: "700",
    lineHeight: "14px",
    letterSpacing: "0.06em",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    filter: `url(#${SHARED_FILTER_ID})`,
  });
  // 内框：传统印章的双线边。
  const frame = document.createElement("span");
  Object.assign(frame.style, {
    position: "absolute",
    top: "2px",
    right: "2px",
    bottom: "2px",
    left: "2px",
    borderRadius: "2px",
    borderWidth: "1px",
    borderStyle: "solid",
    pointerEvents: "none",
  });
  const text = document.createElement("span");
  seal.appendChild(frame);
  seal.appendChild(text);
  parent.appendChild(seal);

  let disposed = false;
  let frameRequest: number | null = null;
  const applied: Record<string, string> = {};

  function setStyle(node: Element, key: string, value: string) {
    const cacheKey = `${node === seal ? "s" : "f"}:${key}`;
    if (applied[cacheKey] === value) return;
    node.style[key] = value;
    applied[cacheKey] = value;
  }

  function update(next: HostSealAppearance) {
    if (disposed) return;
    if (text.textContent !== next.label) text.textContent = next.label;
    setStyle(seal, "color", next.color);
    setStyle(seal, "borderColor", mix(next.color, 55));
    setStyle(seal, "backgroundColor", mix(next.background, 88));
    setStyle(frame, "borderColor", mix(next.color, 28));
  }

  function reposition() {
    frameRequest = null;
    if (disposed || !parent || !viewport.isConnected) return;
    const view = viewport.getBoundingClientRect();
    const box = parent.getBoundingClientRect();
    if (view.width <= 0 || view.height <= 0) {
      setStyle(seal, "display", "none");
      return;
    }
    setStyle(seal, "display", "block");
    setStyle(seal, "top", `${Math.round(view.top - box.top - parent.clientTop + OFFSET_TOP)}px`);
    setStyle(
      seal,
      "left",
      `${Math.round(view.left - box.left - parent.clientLeft + OFFSET_LEFT)}px`,
    );
  }

  function schedule() {
    if (disposed || frameRequest !== null) return;
    frameRequest = window.requestAnimationFrame(reposition);
  }

  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
  resizeObserver?.observe(viewport);
  resizeObserver?.observe(parent);
  window.addEventListener("resize", schedule);

  update(appearance);
  reposition();

  return {
    viewport,
    isAttached: () => !disposed && seal.isConnected && viewport.isConnected,
    update,
    reposition: schedule,
    dispose() {
      if (disposed) return;
      disposed = true;
      resizeObserver?.disconnect();
      window.removeEventListener("resize", schedule);
      if (frameRequest !== null) window.cancelAnimationFrame(frameRequest);
      seal.remove();
      releaseFilter();
    },
  };
}
