/**
 * Paseo 0.23+ 富文本输入框（Tiptap / ProseMirror）的最小替身：在 jsdom 节点上挂 `editor`，
 * 只实现插件用到的部分（`view.state.doc.textBetween`、`tr.replaceWith`、`dispatch`、`commands.focus`），
 * 并像宿主一样按段落渲染 DOM、在内容为空时加上 `data-empty`。
 */
export interface FakeRichEditor {
  /** 当前提示文本（每段一行，以 `\n` 连接）。 */
  text(): string;
  /** 已派发的事务数量（宿主据此同步草稿状态）。 */
  readonly dispatched: string[];
  /** 是否调用过 `commands.focus("end")`。 */
  readonly focusedAtEnd: boolean;
  setEditable(editable: boolean): void;
  /** 模拟宿主卸载编辑器。 */
  destroy(): void;
}

interface ElementLike {
  innerHTML: string;
  ownerDocument: { createElement(tag: string): { textContent: string | null } };
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  focus(): void;
}

export function installRichEditor(element: unknown, initial = ""): FakeRichEditor {
  const node = element as ElementLike;
  let lines = initial.split("\n");
  let editable = true;
  let destroyed = false;
  let focusedAtEnd = false;
  const dispatched: string[] = [];

  const render = () => {
    node.innerHTML = "";
    for (const line of lines) {
      const paragraph = node.ownerDocument.createElement("p");
      paragraph.textContent = line;
      (node as unknown as { appendChild(child: unknown): void }).appendChild(paragraph);
    }
    if (lines.length === 1 && lines[0] === "") node.setAttribute("data-empty", "");
    else node.removeAttribute("data-empty");
  };

  const doc = () => {
    const text = lines.join("\n");
    return {
      // 每段占「开始 + 内容 + 结束」，足以让 0..size 覆盖全文。
      content: { size: lines.reduce((size, line) => size + line.length + 2, 0) },
      textBetween: (_from: number, _to: number, separator: string) =>
        text.split("\n").join(separator),
    };
  };

  const transaction = (next: string[]) => ({
    next,
    replaceWith(from: number, to: number, content: readonly { line: string }[]) {
      if (from !== 0 || to !== doc().content.size) throw new Error("only whole-document replace");
      return transaction(content.map((paragraph) => paragraph.line));
    },
    scrollIntoView() {
      return this;
    },
  });

  const view = {
    get editable() {
      return editable;
    },
    get state() {
      return {
        doc: doc(),
        tr: transaction(lines),
        schema: {
          text: (value: string) => ({ text: value }),
          nodes: {
            paragraph: {
              create: (_attrs: null, content?: { text: string }) => ({ line: content?.text ?? "" }),
            },
          },
        },
      };
    },
    dispatch(tr: { next: string[] }) {
      lines = tr.next.length ? tr.next : [""];
      dispatched.push(lines.join("\n"));
      render();
    },
    focus() {
      node.focus();
    },
  };

  (node as unknown as { editor: unknown }).editor = {
    get isDestroyed() {
      return destroyed;
    },
    view,
    commands: {
      focus(position: "end") {
        focusedAtEnd = position === "end";
        node.focus();
        return true;
      },
    },
  };
  render();

  return {
    text: () => lines.join("\n"),
    dispatched,
    get focusedAtEnd() {
      return focusedAtEnd;
    },
    setEditable(next) {
      editable = next;
    },
    destroy() {
      destroyed = true;
    },
  };
}
