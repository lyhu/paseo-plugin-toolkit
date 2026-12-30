// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Element as PluginElement } from "../platform/web/dom-types";
import { installRichEditor } from "../../tests/support/rich-editor";
import { writePredictionDraft } from "./draft";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

function textarea() {
  const dom = new JSDOM("<body><textarea data-composer-input></textarea></body>");
  (globalThis as { document?: unknown }).document = dom.window.document;
  (globalThis as { window?: unknown }).window = dom.window;
  const input = dom.window.document.querySelector("textarea")!;
  return { dom, input, node: input as unknown as PluginElement };
}

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
  delete (globalThis as { window?: unknown }).window;
});

describe("writePredictionDraft", () => {
  it("uses the host composer API and puts the caret at the end without sending", () => {
    const { input, node } = textarea();
    const composer = {
      setPrompt: vi.fn(),
      focus: vi.fn().mockResolvedValue(undefined),
      submit: vi.fn(),
    };
    const composers = vi.fn(() => [composer]);
    expect(writePredictionDraft({ composers } as never, "agent-1", "跑测试", node)).toBe(true);
    expect(composers).toHaveBeenCalledWith({ agentId: "agent-1" });
    expect(composer.setPrompt).toHaveBeenCalledWith("跑测试");
    expect(composer.focus).toHaveBeenCalledWith({
      selection: { start: 3, end: 3 },
    });
    expect(composer.submit).not.toHaveBeenCalled();
    // 宿主 API 成功时不直接改文本域。
    expect(input.value).toBe("");
  });

  it("falls back to the visible textarea when no composer is available or it throws", () => {
    const { dom, input, node } = textarea();
    const onInput = vi.fn();
    input.addEventListener("input", onInput);
    expect(writePredictionDraft({ composers: () => [] } as never, "a", "下一步", node)).toBe(true);
    expect(input.value).toBe("下一步");
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(dom.window.document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(3);

    input.value = "";
    const broken = {
      setPrompt: vi.fn(() => {
        throw new Error("unavailable");
      }),
      focus: vi.fn(),
    };
    expect(writePredictionDraft({ composers: () => [broken] } as never, "a", "再来", node)).toBe(
      true,
    );
    expect(input.value).toBe("再来");
  });

  it("reports failure when the textarea is not editable", () => {
    const { input, node } = textarea();
    input.setAttribute("readonly", "");
    expect(writePredictionDraft({ composers: () => [] } as never, "a", "下一步", node)).toBe(false);
    expect(input.value).toBe("");
  });

  it("falls back to an editor transaction for the rich text editor (Paseo 0.23+)", () => {
    const dom = new JSDOM(
      '<body><div contenteditable="true" data-prompt-editor="" data-empty=""><p><br></p></div></body>',
    );
    (globalThis as { document?: unknown }).document = dom.window.document;
    (globalThis as { window?: unknown }).window = dom.window;
    const element = dom.window.document.querySelector("[data-prompt-editor]")!;
    const node = element as unknown as PluginElement;
    // 没有编辑器实例时不改写 DOM，返回 false 让 Tab 交给宿主。
    expect(writePredictionDraft({ composers: () => [] } as never, "a", "下一步", node)).toBe(false);
    expect(element.textContent).toBe("");
    const editor = installRichEditor(element);
    expect(writePredictionDraft({ composers: () => [] } as never, "a", "下一步", node)).toBe(true);
    expect(editor.text()).toBe("下一步");
    expect(editor.focusedAtEnd).toBe(true);
  });
});
