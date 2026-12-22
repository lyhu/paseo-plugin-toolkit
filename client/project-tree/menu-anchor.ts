export interface MenuAnchor {
  x: number;
  y: number;
}

interface PointerLike {
  pageX?: number;
  pageY?: number;
  clientX?: number;
  clientY?: number;
}

interface AnchorEventLike extends PointerLike {
  nativeEvent?: PointerLike;
  currentTarget?: unknown;
}

/**
 * 从指针/右键/长按/键盘事件中提取菜单锚点坐标。
 * 指针坐标缺失时（如键盘菜单键或 Shift+F10），锚定到触发元素左下角。
 */
export function eventMenuAnchor(event: unknown, fallback: MenuAnchor = { x: 0, y: 0 }): MenuAnchor {
  const source = (event ?? {}) as AnchorEventLike;
  const pointer: PointerLike = source.nativeEvent ?? source;
  const x = Number(pointer.pageX ?? pointer.clientX ?? 0) || 0;
  const y = Number(pointer.pageY ?? pointer.clientY ?? 0) || 0;
  if (x || y) return { x, y };
  const target = source.currentTarget as
    | { getBoundingClientRect?: () => { left: number; bottom: number } }
    | undefined;
  const rect = target?.getBoundingClientRect?.();
  return rect ? { x: rect.left, y: rect.bottom } : fallback;
}
