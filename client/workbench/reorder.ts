import type { Element } from "../platform/web/dom-types";

export function reorderIds(
  ids: string[],
  source: string,
  target: string,
  after: boolean,
): string[] {
  if (source === target || !ids.includes(source) || !ids.includes(target)) return ids;
  const next = ids.filter((id) => id !== source);
  next.splice(next.indexOf(target) + Number(after), 0, source);
  return next;
}

export interface DragReorderOptions {
  itemPrefix: string;
  handlePrefix?: string;
  horizontal: boolean;
  color: string;
  indicator?: "outline" | "edge";
  onMove: (source: string, target: string, after: boolean) => void;
}

/** 统一的委托式 HTML 拖拽排序实现；支持描边或插入边线指示。 */
export function mountDragReorder(value: unknown, options: DragReorderOptions): () => void {
  const root = value as Element | null;
  if (!root?.querySelectorAll) return () => {};
  const { itemPrefix, horizontal, color, indicator = "outline", onMove } = options;
  const handlePrefix = options.handlePrefix ?? itemPrefix;
  const selector = `[data-testid^="${itemPrefix}"]`;
  const handles = Array.from(root.querySelectorAll(`[data-testid^="${handlePrefix}"]`));
  let source: string | null = null;
  let marked: Element | null = null;
  const clear = () => {
    if (marked) {
      marked.style.boxShadow = "";
      marked.style.outline = "";
      marked.style.outlineOffset = "";
    }
    marked = null;
  };
  for (const handle of handles) {
    handle.setAttribute("draggable", "true");
    handle.style.cursor = "grab";
  }
  interface Drag {
    target: Element;
    relatedTarget?: Element | null;
    clientX: number;
    clientY: number;
    preventDefault(): void;
    dataTransfer?: {
      setData(type: string, value: string): void;
      effectAllowed: string;
      dropEffect: string;
    };
  }
  const destination = (event: Drag) => {
    const node = event.target.closest?.(selector);
    if (!source || !node || !root.contains(node)) return null;
    const id = node.getAttribute("data-testid")!.slice(itemPrefix.length);
    if (id === source) return null;
    const rect = node.getBoundingClientRect();
    return {
      node,
      id,
      after: horizontal
        ? event.clientX > rect.left + rect.width / 2
        : event.clientY > rect.top + rect.height / 2,
    };
  };
  const listeners: Record<string, (raw: unknown) => void> = {
    dragstart(raw) {
      const event = raw as Drag;
      const handle = event.target.closest?.(`[data-testid^="${handlePrefix}"]`);
      if (!handle || !root.contains(handle)) return;
      source =
        handle.closest(selector)?.getAttribute("data-testid")?.slice(itemPrefix.length) ?? null;
      if (source && event.dataTransfer) {
        event.dataTransfer.setData("text/plain", source);
        event.dataTransfer.effectAllowed = "move";
      }
    },
    dragover(raw) {
      const event = raw as Drag;
      const target = destination(event);
      clear();
      if (!target) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      marked = target.node;
      if (indicator === "edge") {
        marked.style.outline = `1px solid ${color}`;
        marked.style.outlineOffset = "-1px";
        marked.style.boxShadow = `inset ${horizontal ? (target.after ? -3 : 3) : 0}px ${horizontal ? 0 : target.after ? -3 : 3}px 0 ${color}`;
      } else {
        marked.style.outline = `2px solid ${color}`;
        marked.style.outlineOffset = "-2px";
      }
    },
    drop(raw) {
      const event = raw as Drag;
      const target = destination(event);
      clear();
      if (source && target) {
        event.preventDefault();
        onMove(source, target.id, target.after);
      }
      source = null;
    },
    dragend() {
      source = null;
      clear();
    },
    dragleave(raw) {
      if (!root.contains((raw as Drag).relatedTarget)) clear();
    },
  };
  for (const [event, listener] of Object.entries(listeners)) root.addEventListener(event, listener);
  return () => {
    clear();
    for (const handle of handles) {
      handle.removeAttribute("draggable");
      handle.style.cursor = "";
    }
    for (const [event, listener] of Object.entries(listeners))
      root.removeEventListener(event, listener);
  };
}

/** Delegated HTML drag sorting; only marked items participate, so All is never a source or target. */
export function mountGroupReorder(
  value: unknown,
  prefix: string,
  horizontal: boolean,
  color: string,
  move: (source: string, target: string, after: boolean) => void,
  handlePrefix = prefix,
) {
  return mountDragReorder(value, {
    itemPrefix: prefix,
    handlePrefix,
    horizontal,
    color,
    indicator: "outline",
    onMove: move,
  });
}
