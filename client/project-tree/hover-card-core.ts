import type { Element, WebDocument, WebWindow } from "../platform/web/dom-types";

export const CARD_SVG_NS = "http://www.w3.org/2000/svg";

/** Lucide copy / check 图标路径，供新版摘要卡片与旧版镜像卡片共用。 */
export const CARD_COPY_ICON = [
  ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }],
  ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }],
] as const;
export const CARD_CHECK_ICON = [["path", { d: "M20 6 9 17l-5-5" }]] as const;

export const HOVER_CARD_HIDE_DELAY = 100;

export interface CardRect {
  left: number;
  right: number;
  top: number;
  width?: number;
  height: number;
}

export interface HoverCardPlacementOptions {
  anchor: CardRect;
  /** 可选的侧栏容器矩形；传入时优先紧贴容器边缘而不是行本身。 */
  container?: CardRect | null;
  cardWidth: number;
  cardHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  /** 卡片与锚点边缘的间距。 */
  offset: number;
  /** 卡片与视口边缘的最小安全距离。 */
  edge: number;
  /** 纵向相对锚点顶部的微调（例如新版卡片 `-4`）。 */
  topShift?: number;
  /** 右侧放不下时是否强制至少保留 `edge` 间距（左侧同样不会越界）。 */
  round?: boolean;
}

/**
 * 计算固定定位悬停卡片的屏幕坐标：默认贴右侧，空间不足时翻到左侧，并对视口四边做夹紧。
 */
export function computeHoverCardPosition(options: HoverCardPlacementOptions): {
  left: number;
  top: number;
} {
  const {
    anchor,
    container,
    cardWidth,
    cardHeight,
    viewportWidth,
    viewportHeight,
    offset,
    edge,
    topShift = 0,
    round = false,
  } = options;
  const rightEdge = container?.right ?? anchor.right;
  const leftEdge = container?.left ?? anchor.left;
  let left = rightEdge + offset;
  if (viewportWidth > 0 && rightEdge + offset + cardWidth > viewportWidth - edge) {
    left = leftEdge - cardWidth - offset;
  }
  if (viewportWidth > 0) {
    left = Math.max(edge, Math.min(viewportWidth - cardWidth - edge, left));
  } else {
    left = Math.max(edge, left);
  }
  const desiredTop = anchor.top + topShift;
  const top =
    viewportHeight > 0
      ? Math.max(edge, Math.min(desiredTop, viewportHeight - cardHeight - edge))
      : Math.max(edge, desiredTop);
  return round ? { left: Math.round(left), top: Math.round(top) } : { left, top };
}

/** 应用定位结果到浮层元素。 */
export function applyHoverCardPosition(
  element: Element,
  position: { left: number; top: number },
): void {
  element.style.left = `${position.left}px`;
  element.style.top = `${position.top}px`;
}

/** 在父元素内绘制小尺寸 Lucide 线性图标（替换旧子节点）。 */
export function drawCardSvgIcon(
  doc: Pick<WebDocument, "createElementNS">,
  parent: Element,
  shapes: readonly (readonly [string, Readonly<Record<string, string>>])[],
  size = 12,
  strokeWidth = "2",
): Element {
  while (parent.firstElementChild) parent.firstElementChild.remove();
  const svg = doc.createElementNS(CARD_SVG_NS, "svg");
  for (const [name, value] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": strokeWidth,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  })) {
    svg.setAttribute(name, value);
  }
  for (const [tag, attrs] of shapes) {
    const shape = doc.createElementNS(CARD_SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value);
    svg.appendChild(shape);
  }
  parent.appendChild(svg);
  return svg;
}

/** 管理悬停卡片离开后的延时关闭计时器。 */
export function createHoverCardCloseTimer(onClose: () => void, delay = HOVER_CARD_HIDE_DELAY) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const schedule = () => {
    clear();
    timer = setTimeout(() => {
      timer = undefined;
      onClose();
    }, delay);
  };
  return { clear, schedule };
}

/** 绑定全局滚动与窗口尺寸变化监听，触发关闭并返回幂等解绑函数。 */
export function bindHoverCardViewportDismiss(
  doc: Pick<WebDocument, "addEventListener" | "removeEventListener">,
  win: Pick<WebWindow, "addEventListener" | "removeEventListener">,
  onDismiss: () => void,
): () => void {
  doc.addEventListener("scroll", onDismiss, true);
  win.addEventListener("resize", onDismiss);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    doc.removeEventListener("scroll", onDismiss, true);
    win.removeEventListener("resize", onDismiss);
  };
}
