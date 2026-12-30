import type { Element, WindowConstructors } from "../web/dom-types";

// 宿主输入框（Agent / 草稿 composer）的读写原语。不依赖 react-native，供各功能共用：
// Paseo 0.23 起 Web / 桌面端输入框从 textarea 换成 Tiptap 富文本编辑器（contenteditable），
// 插件里凡是直接读写宿主输入框 DOM 的地方都必须经过这里，不能再假定 `value` / textarea。

declare const window: WindowConstructors;

/**
 * 宿主输入框：Paseo 0.23 起 Web / 桌面端改用 Tiptap 富文本编辑器（带 `data-prompt-editor` 的
 * contenteditable 根节点），旧版本为 `textarea[data-composer-input]`，两者都要支持。
 */
export const COMPOSER_INPUT_SELECTOR = "textarea[data-composer-input], [data-prompt-editor]";
/** 富文本编辑器内容为空时宿主加在编辑器根节点上的标记。 */
const RICH_EDITOR_EMPTY_ATTR = "data-empty";
/** 宿主提示文本的换行规则（与 Paseo prompt 文档一致：每行一个段落，读出时以 `\n` 连接）。 */
const LINE_BREAKS = /\r\n?|\n/;

/** 输入框可编辑：没有处于禁用、只读或 inert 祖先之下。 */
export function editableComposerInput(input: Element): boolean {
  return !input.closest(
    '[disabled], [readonly], [aria-disabled="true"], [aria-readonly="true"], [inert]',
  );
}

/* ---------- 富文本编辑器（Paseo 0.23+，Tiptap / ProseMirror） ---------- */

interface RichNode {
  content: { size: number };
  textBetween(from: number, to: number, blockSeparator: string): string;
}
interface RichTransaction {
  replaceWith(from: number, to: number, content: readonly unknown[]): RichTransaction;
  scrollIntoView(): RichTransaction;
}
interface RichView {
  editable: boolean;
  state: {
    doc: RichNode;
    tr: RichTransaction;
    schema: {
      text(text: string): unknown;
      nodes: { paragraph?: { create(attrs: null, content?: unknown): unknown } };
    };
  };
  dispatch(transaction: RichTransaction): void;
  focus(): void;
}
interface RichEditor {
  isDestroyed?: boolean;
  view?: RichView;
  commands?: { focus?(position: "end"): boolean };
}

/** 是否为富文本编辑器根节点（不是 textarea）。 */
export function isRichComposerInput(input: Element): boolean {
  return typeof input.value !== "string" && input.getAttribute("data-prompt-editor") !== null;
}

/**
 * Tiptap 会把编辑器实例挂在可编辑根节点的 `editor` 属性上（宿主未公开，仅在 Web 端存在）。
 * 拿不到或已销毁时返回 undefined，调用方回退到只读 DOM 或报告失败。
 */
function richView(input: Element): RichView | undefined {
  const editor = (input as unknown as { editor?: RichEditor }).editor;
  if (!editor || editor.isDestroyed) return undefined;
  const view = editor.view;
  return view && typeof view.dispatch === "function" && view.state ? view : undefined;
}

/**
 * 读取富文本编辑器的提示文本：优先读编辑器状态（与宿主发送的文本一致，文件引用等 token 读作原文）；
 * 取不到编辑器实例时按段落读 DOM（token 优先取 `data-token-source` 原文）。
 */
function readRichText(input: Element): string {
  const view = richView(input);
  if (view) {
    const { doc } = view.state;
    return doc.textBetween(0, doc.content.size, "\n");
  }
  if (input.getAttribute(RICH_EDITOR_EMPTY_ATTR) !== null) return "";
  const lines: string[] = [];
  for (let block = input.firstElementChild; block; block = block.nextElementSibling) {
    const tokens = Array.from(block.querySelectorAll("[data-token-source]"));
    let line = block.textContent ?? "";
    for (const token of tokens) {
      const shown = token.textContent ?? "";
      const source = token.getAttribute("data-token-source") ?? shown;
      if (shown) line = line.replace(shown, source);
    }
    lines.push(line);
  }
  return lines.join("\n");
}

/**
 * 用编辑器事务整体替换富文本编辑器内容并把光标放到末尾：宿主监听事务同步草稿状态（与用户输入一致），
 * 之后的 token 识别也由宿主完成。拿不到编辑器实例或编辑器只读时返回 false，绝不直接改写 DOM。
 */
function writeRichText(input: Element, text: string): boolean {
  if (!editableComposerInput(input)) return false;
  const view = richView(input);
  if (!view || !view.editable) return false;
  const { state } = view;
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return false;
  try {
    const lines = text
      .split(LINE_BREAKS)
      .map((line) => paragraph.create(null, line ? state.schema.text(line) : undefined));
    view.dispatch(state.tr.replaceWith(0, state.doc.content.size, lines).scrollIntoView());
    const editor = (input as unknown as { editor?: RichEditor }).editor;
    if (typeof editor?.commands?.focus === "function") editor.commands.focus("end");
    else view.focus();
  } catch {
    return false;
  }
  return true;
}

/** 读取宿主输入框文本：textarea 读 `value`，富文本编辑器读编辑器状态。 */
export function readComposerText(input: Element): string {
  if (typeof input.value === "string") return input.value;
  return isRichComposerInput(input) ? readRichText(input) : (input.textContent ?? "");
}

/**
 * 写入宿主输入框并把光标放到末尾，返回是否成功；只写入不发送。textarea 用原生 setter 赋值并派发
 * input 事件（React 内部追踪节点上次的值，必须这样才能触发状态更新）；富文本编辑器用编辑器事务。
 */
export function writeComposerText(input: Element, text: string): boolean {
  if (isRichComposerInput(input)) return writeRichText(input, text);
  if (typeof input.value !== "string") return false;
  if (!editableComposerInput(input)) return false;
  const descriptor =
    window.HTMLTextAreaElement &&
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
  // React 内部追踪节点上次的值，必须通过原生 setter 赋值并派发 input 事件才能触发状态更新。
  if (!descriptor?.set || !window.Event) return false;
  (descriptor.set as (value: string) => void).call(input, text);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  input.focus();
  input.setSelectionRange(text.length, text.length);
  return true;
}
