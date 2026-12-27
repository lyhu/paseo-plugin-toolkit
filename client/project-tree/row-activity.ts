import { useRef, useState } from "react";

interface FocusEventLike {
  currentTarget?: unknown;
  relatedTarget?: unknown;
  nativeEvent?: { relatedTarget?: unknown };
}

/** 指针悬停或键盘焦点位于行内时显示行内操作按钮，保证键盘用户也能使用。 */
/**
 * 行的悬停 / 焦点状态。menuOpen 表示该行的操作菜单正打开：保持悬停高亮与行内按钮，
 * 让用户明确菜单作用于哪一行。触摸指针不算悬停；焦点在行内按钮之间移动时保持活动。
 * 把返回的 `props` 展开到行容器上即可。
 */
export function useRowActivity(menuOpen = false) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  // 指针按下会聚焦行内按钮，但这种焦点不应让行在鼠标移开后继续保持操作按钮可见。
  const pointerFocus = useRef(false);
  const props = {
    onPointerEnter: (event: { nativeEvent: { pointerType?: string } }) => {
      if (event.nativeEvent.pointerType !== "touch") setHovered(true);
    },
    onPointerLeave: () => {
      setHovered(false);
      pointerFocus.current = false;
    },
    onPointerDown: () => {
      pointerFocus.current = true;
      setFocused(false);
    },
    onFocus: () => {
      if (pointerFocus.current) {
        pointerFocus.current = false;
        return;
      }
      setFocused(true);
    },
    onBlur: (blur: unknown) => {
      pointerFocus.current = false;
      const event = blur as FocusEventLike;
      const next = event.relatedTarget ?? event.nativeEvent?.relatedTarget;
      const row = event.currentTarget as { contains?: (node: unknown) => boolean } | undefined;
      if (next && row?.contains?.(next)) return;
      setFocused(false);
    },
  };
  return { active: hovered || focused || menuOpen, hovered: hovered || menuOpen, menuOpen, props };
}
