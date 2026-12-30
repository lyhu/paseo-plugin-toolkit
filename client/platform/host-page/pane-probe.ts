import type { Element } from "../web/dom-types";

export interface PaneProbeOptions {
  /** 从锚点向上攀爬的最大层级上限，默认 24。 */
  maxDepth?: number;
  /** 是否先检查锚点自身（或其 closest 祖先）直接匹配 selector。 */
  includeSelf?: boolean;
}

/**
 * 统一的面板唯一目标探测原语：
 * 从锚点元素向上攀爬，返回第一个恰好包含 1 个匹配 `selector` 子节点的祖先中的该目标；
 * 若同一层出现多个目标（分屏多面板）则返回 null，绝不误伤相邻面板。
 */
export function findUniqueInPane(
  anchor: Element | null,
  selector: string,
  options: PaneProbeOptions = {},
): Element | null {
  if (!anchor) return null;
  const { maxDepth = 24, includeSelf = false } = options;
  if (includeSelf) {
    const direct = anchor.closest?.(selector);
    if (direct) return direct;
  }
  let scope: Element | null = includeSelf ? anchor : anchor.parentElement;
  for (let depth = 0; scope && depth < maxDepth; depth += 1) {
    const matches = scope.querySelectorAll(selector);
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) return null;
    scope = scope.parentElement;
  }
  return null;
}
