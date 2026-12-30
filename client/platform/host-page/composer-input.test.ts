// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installRichEditor } from "../../../tests/support/rich-editor";
import type { Element as PluginElement } from "../web/dom-types";
import {
  COMPOSER_INPUT_SELECTOR,
  isRichComposerInput,
  readComposerText,
  writeComposerText,
} from "./composer-input";

const RICH =
  '<div class="paseo-prompt-editor" contenteditable="true" data-prompt-editor="" aria-placeholder="输入消息"></div>';

function setup(markup: string) {
  const dom = new JSDOM(`<body><div data-testid="message-input-root">${markup}</div></body>`);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  const input = dom.window.document.querySelector(COMPOSER_INPUT_SELECTOR)!;
  return { dom, input, node: input as unknown as PluginElement };
}

afterEach(() => vi.unstubAllGlobals());

describe("composer input (Paseo 0.23+ rich text editor)", () => {
  it("finds the rich text editor and tells it apart from a textarea", () => {
    const rich = setup(RICH);
    expect(rich.input.getAttribute("data-prompt-editor")).toBe("");
    expect(isRichComposerInput(rich.node)).toBe(true);
    const plain = setup("<textarea data-composer-input></textarea>");
    expect(plain.input.tagName).toBe("TEXTAREA");
    expect(isRichComposerInput(plain.node)).toBe(false);
  });

  it("reads the editor state, line by line", () => {
    const { input, node } = setup(RICH);
    installRichEditor(input, "第一行\n第二行");
    expect(readComposerText(node)).toBe("第一行\n第二行");
  });

  it("replaces the whole draft through an editor transaction and puts the caret at the end", () => {
    const { input, node } = setup(RICH);
    const editor = installRichEditor(input, "旧草稿");
    expect(writeComposerText(node, "/clear")).toBe(true);
    expect(editor.text()).toBe("/clear");
    expect(editor.dispatched).toEqual(["/clear"]);
    expect(editor.focusedAtEnd).toBe(true);
    expect(readComposerText(node)).toBe("/clear");
    expect(input.hasAttribute("data-empty")).toBe(false);
    // 多行文本按段落写入，CRLF 也按换行处理。
    expect(writeComposerText(node, "a\r\nb\nc")).toBe(true);
    expect(readComposerText(node)).toBe("a\nb\nc");
    expect(writeComposerText(node, "")).toBe(true);
    expect(input.hasAttribute("data-empty")).toBe(true);
  });

  it("refuses read-only, locked or destroyed editors and never rewrites the DOM itself", () => {
    const { input, node } = setup(RICH);
    const editor = installRichEditor(input, "草稿");
    input.setAttribute("aria-readonly", "true");
    expect(writeComposerText(node, "x")).toBe(false);
    input.removeAttribute("aria-readonly");
    editor.setEditable(false);
    expect(writeComposerText(node, "x")).toBe(false);
    editor.setEditable(true);
    editor.destroy();
    expect(writeComposerText(node, "x")).toBe(false);
    expect(editor.dispatched).toEqual([]);
    expect(input.textContent).toBe("草稿");
  });

  it("refuses to write when the editor instance is unavailable", () => {
    const { input, node } = setup(RICH);
    input.innerHTML = "<p>草稿</p>";
    expect(writeComposerText(node, "x")).toBe(false);
    expect(input.textContent).toBe("草稿");
  });

  it("falls back to the DOM for reads, keeping token sources and the empty mark", () => {
    const { input, node } = setup(RICH);
    input.innerHTML =
      '<p>看 <span data-token-source="@src/a.ts" contenteditable="false">a.ts</span> 这里</p><p>第二行</p>';
    expect(readComposerText(node)).toBe("看 @src/a.ts 这里\n第二行");
    input.innerHTML = "<p><br></p>";
    input.setAttribute("data-empty", "");
    expect(readComposerText(node)).toBe("");
  });

  it("still writes textareas through the native setter and an input event", () => {
    const { dom, input, node } = setup("<textarea data-composer-input></textarea>");
    const onInput = vi.fn();
    input.addEventListener("input", onInput);
    expect(writeComposerText(node, "下一步")).toBe(true);
    expect((input as HTMLTextAreaElement).value).toBe("下一步");
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(dom.window.document.activeElement).toBe(input);
    expect(readComposerText(node)).toBe("下一步");
  });
});
