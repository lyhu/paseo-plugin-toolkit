import type { Element } from "../platform/web/dom-types";

/** 宿主 Agent 输入框根节点（`message-input-root`）。 */
const ROOT_SELECTOR = '[data-testid="message-input-root"]';
/** 全屏编辑时宿主去掉卡片边框，此时不画光环，保持原样式。 */
const FULLSCREEN_SELECTOR = '[data-testid="composer-fullscreen"]';
/** 从药丸锚点向上找输入框根节点的层级上限，防止异常 DOM 下无限攀升。 */
const ROOT_SEARCH_DEPTH = 24;
/** 从输入框文本域向上找带边框卡片的层级上限。 */
const CARD_SEARCH_DEPTH = 10;

export type BorderProbe = (node: Element) => boolean;

/**
 * 药丸行与输入框同属一个 Agent 面板：从锚点向上，第一个包含输入框根节点的祖先即该面板。
 * 同一层出现多个输入框时无法判定归属，返回 null，绝不误伤相邻面板。
 */
export function findComposerRoot(anchor: Element | null): Element | null {
  let scope = anchor?.parentElement ?? null;
  for (let depth = 0; scope && depth < ROOT_SEARCH_DEPTH; depth += 1) {
    const roots = scope.querySelectorAll(ROOT_SELECTOR);
    if (roots.length === 1) return roots[0]!;
    if (roots.length > 1) return null;
    scope = scope.parentElement;
  }
  return null;
}

/** 容器内唯一的输入框根节点（如机器人聊天内嵌的宿主 AgentChat）；没有或多于一个时返回 null。 */
export function findComposerRootWithin(container: Element | null): Element | null {
  const roots = container?.querySelectorAll(ROOT_SELECTOR);
  return roots && roots.length === 1 ? roots[0]! : null;
}

/**
 * 输入卡片 = 编辑器之上第一个画了边框的祖先（宿主 `inputWrapper`）。
 * 按样式而非文案或内部 testID 判定，不随语言和按钮状态变化。
 * Paseo 0.23 起 Web / 桌面端输入框改用 Tiptap 富文本编辑器（contenteditable），
 * 旧版本及原生端仍可能是 textarea，因此两者都要支持。
 */
export function findComposerCard(root: Element, hasBorder: BorderProbe): Element | null {
  if (root.querySelector(FULLSCREEN_SELECTOR)) return null;
  const input =
    root.querySelector("textarea") ??
    root.querySelector('[contenteditable="true"]') ??
    root.querySelector('[contenteditable=""]');
  let node = input?.parentElement ?? null;
  for (let depth = 0; node && depth < CARD_SEARCH_DEPTH; depth += 1) {
    if (hasBorder(node)) return node;
    if (node === root) break;
    node = node.parentElement;
  }
  return null;
}

/** 依据计算样式判断节点是否画了可见边框。 */
export function computedBorderProbe(
  getComputedStyle: (node: Element) => { borderTopWidth: string; borderTopStyle: string },
): BorderProbe {
  return (node) => {
    const style = getComputedStyle(node);
    return parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== "none";
  };
}

/** 锚点所属 Agent 的输入卡片；找不到或无法确定归属时返回 null。 */
export function findRunningBorderCard(
  anchor: Element | null,
  hasBorder: BorderProbe,
): Element | null {
  const root = findComposerRoot(anchor);
  return root ? findComposerCard(root, hasBorder) : null;
}
