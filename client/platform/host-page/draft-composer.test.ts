// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installRichEditor } from "../../../tests/support/rich-editor";
import {
  findDraftComposerInput,
  getDraftComposerAccess,
  resolveEditTarget,
  sendDraftComposer,
} from "./draft-composer";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

it("edits inside the host composer on web", () => {
  const write = vi.fn(() => true);

  expect(resolveEditTarget({ platform: "web", write })).toBe("composer");
  expect(write).toHaveBeenCalledTimes(1);
});

it("opens the popover editor when the web composer cannot be resolved", () => {
  expect(resolveEditTarget({ platform: "web", write: () => false })).toBe("editor");
});

it("never touches composer DOM on native clients", () => {
  for (const platform of ["ios", "android"] as const) {
    const write = vi.fn(() => true);
    expect(resolveEditTarget({ platform, write })).toBe("editor");
    expect(write).not.toHaveBeenCalled();
  }
});

/** Paseo 0.23+：工作区草稿输入框同样是 Tiptap 富文本编辑器。 */
function richDraft(draft = "") {
  const dom = new JSDOM(`<body>
    <div data-testid="workspace-deck-entry-srv:ws-1"><div class="composer">
      <div class="editor-content"><div contenteditable="true" data-prompt-editor="" id="editor"></div></div>
      <div class="row"><div role="button" data-testid="composer-import-agent-pill"></div></div>
    </div></div>
  </body>`);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  const rect = { top: 0, left: 0, right: 300, bottom: 40, width: 300, height: 40 };
  for (const node of dom.window.document.querySelectorAll(
    "#editor, [data-testid='composer-import-agent-pill']",
  )) {
    (node as HTMLElement).getBoundingClientRect = () => rect as DOMRect;
  }
  const element = dom.window.document.querySelector("#editor")!;
  return { dom, element, editor: installRichEditor(element, draft) };
}

describe("draft composer (Paseo 0.23+ rich text editor)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("resolves the rich editor next to the import pill and reads / writes through it", () => {
    const { element, editor } = richDraft("已有草稿");
    expect(findDraftComposerInput("ws-1")).toBe(element);
    const access = getDraftComposerAccess("ws-1")!;
    expect(access.read()).toBe("已有草稿");
    expect(access.write("如何部署？")).toBe(true);
    expect(editor.text()).toBe("如何部署？");
  });

  it("sends by writing through the editor and pressing Enter in it", () => {
    const { element, editor } = richDraft();
    const keys: string[] = [];
    element.addEventListener("keydown", (event) => keys.push((event as KeyboardEvent).key));
    expect(sendDraftComposer("ws-1", "如何部署？")).toBe(true);
    expect(editor.text()).toBe("如何部署？");
    expect(keys).toEqual(["Enter"]);
  });

  it("does not press Enter when the editor cannot be written", () => {
    const { element, editor } = richDraft();
    editor.setEditable(false);
    const keydown = vi.fn();
    element.addEventListener("keydown", keydown);
    expect(sendDraftComposer("ws-1", "如何部署？")).toBe(false);
    expect(keydown).not.toHaveBeenCalled();
  });
});
