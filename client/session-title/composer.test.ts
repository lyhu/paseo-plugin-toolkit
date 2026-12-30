import { JSDOM } from "jsdom";
import { afterEach, expect, it, vi } from "vitest";
const platform = vi.hoisted(() => ({ OS: "web" }));
vi.mock("react-native", () => ({ Platform: platform }));
import { installRichEditor } from "../../tests/support/rich-editor";
import { getFocusedComposer, getTitleComposer } from "../platform/host-page/composer-bridge";

afterEach(() => vi.unstubAllGlobals());
function fixture() {
  platform.OS = "web";
  const dom = new JSDOM(`<main>
    <section><span data-testid="session-title-composer-other"></span><textarea data-composer-input>other</textarea></section>
    <section id="current"><span data-testid="session-title-composer-a"></span><textarea data-composer-input></textarea><button role="button" aria-label="Send message"></button></section>
  </main>`);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("MouseEvent", dom.window.MouseEvent);
  for (const marker of dom.window.document.querySelectorAll("span")) {
    Object.defineProperties(marker, { clientWidth: { value: 14 }, clientHeight: { value: 14 } });
  }
  const input = dom.window.document.querySelector("#current textarea")! as HTMLTextAreaElement;
  Object.defineProperties(input, { clientWidth: { value: 400 }, clientHeight: { value: 80 } });
  return { dom, input };
}

it("fills only the clicked conversation and dispatches input without submitting", () => {
  const { input, dom } = fixture();
  const events: string[] = [];
  for (const name of ["input", "keydown", "submit"])
    input.addEventListener(name, () => events.push(name));
  const access = getTitleComposer("a")!;
  expect(access.write("/clear")).toBe(true);
  expect(input.value).toBe("/clear");
  expect(events).toEqual(["input"]);
  expect(dom.window.document.querySelector("textarea")!.value).toBe("other");
  expect(dom.window.document.activeElement).toBe(input);
});

it("refuses to fill an input reused by another conversation", () => {
  const { dom } = fixture();
  const access = getTitleComposer("a")!;
  dom.window.document
    .querySelector("#current span")!
    .setAttribute("data-testid", "session-title-composer-b");
  expect(access.write("/clear")).toBe(false);
});

it("refuses detached inputs and cannot fall through to another pane", () => {
  const { input } = fixture();
  const access = getTitleComposer("a")!;
  input.remove();
  expect(access.write("/clear")).toBe(false);
  expect(getTitleComposer("missing")).toBeUndefined();
});

it("does not access DOM on native clients", () => {
  fixture();
  platform.OS = "ios";
  expect(getTitleComposer("a")).toBeUndefined();
});

it("submits /clear through the host send button after committing its input value", async () => {
  const { input, dom } = fixture();
  const submitted: string[] = [];
  dom.window.document
    .querySelector("button")!
    .addEventListener("click", () => submitted.push(input.value));
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(true);
  expect(submitted).toEqual(["/clear"]);
});

it("submits /clear when a running turn renames the send button", async () => {
  for (const label of [
    "发送并引导",
    "发送并中断",
    "消息排队",
    "中断 Agent",
    "Send and steer",
    "Send and interrupt",
    "Queue message",
    "Interrupt agent",
  ]) {
    const { input, dom } = fixture();
    const button = dom.window.document.querySelector("button")!;
    button.setAttribute("aria-label", label);
    const submitted: string[] = [];
    button.addEventListener("click", () => submitted.push(input.value));
    expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(true);
    expect(submitted).toEqual(["/clear"]);
  }
});

it("refuses to submit with attachments, so /clear cannot fall through to an agent prompt", async () => {
  const { input, dom } = fixture();
  const tray = dom.window.document.createElement("div");
  tray.setAttribute("data-testid", "composer-attachment-tray");
  dom.window.document.querySelector("#current")!.appendChild(tray);
  const click = vi.fn();
  dom.window.document.querySelector("button")!.addEventListener("click", click);
  await expect(getTitleComposer("a")!.submitClear(new AbortController().signal)).rejects.toThrow(
    "附件",
  );
  expect(click).not.toHaveBeenCalled();
  expect(input.value).toBe("");
});

it("does not submit after teardown or when the native send button is disabled", async () => {
  const { dom } = fixture();
  const access = getTitleComposer("a")!;
  const controller = new AbortController();
  controller.abort();
  expect(await access.submitClear(controller.signal)).toBe(false);
  dom.window.document.querySelector("button")!.setAttribute("aria-disabled", "true");
  expect(await access.submitClear(new AbortController().signal)).toBe(false);
});

it("ignores hidden retained track markers belonging to another conversation", async () => {
  const { dom, input } = fixture();
  const track = dom.window.document.createElement("span");
  track.setAttribute("data-testid", "session-title-composer-retained");
  track.style.display = "none";
  dom.window.document.querySelector("#current")!.appendChild(track);
  const submitted: string[] = [];
  dom.window.document
    .querySelector("button")!
    .addEventListener("click", () => submitted.push(input.value));
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(true);
  expect(submitted).toEqual(["/clear"]);
});

it("selects the visible composer when a retained copy of the same session comes first", async () => {
  const { dom, input } = fixture();
  const hidden = dom.window.document.createElement("section");
  hidden.style.display = "none";
  hidden.innerHTML =
    '<span data-testid="session-title-composer-a"></span><textarea data-composer-input></textarea>';
  dom.window.document.querySelector("main")!.prepend(hidden);
  const submitted: string[] = [];
  dom.window.document
    .querySelector("button")!
    .addEventListener("click", () => submitted.push(input.value));
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(true);
  expect(submitted).toEqual(["/clear"]);
  expect(hidden.querySelector("textarea")!.value).toBe("");
});

it("ignores hidden retained textareas within the captured composer scope", async () => {
  const { dom, input } = fixture();
  const hidden = dom.window.document.createElement("textarea");
  hidden.setAttribute("data-composer-input", "");
  hidden.style.display = "none";
  dom.window.document.querySelector("#current")!.appendChild(hidden);
  const submitted: string[] = [];
  dom.window.document
    .querySelector("button")!
    .addEventListener("click", () => submitted.push(input.value));
  expect(await getTitleComposer("a")?.submitClear(new AbortController().signal)).toBe(true);
  expect(submitted).toEqual(["/clear"]);
  expect(hidden.value).toBe("");
});

/** Paseo 0.16 renders the pill track bar in the stream and the composer below it, many layers away. */
function deepFixture() {
  platform.OS = "web";
  const dom = new JSDOM(`<main>
    <div id="other-pane">
      <span data-testid="session-title-composer-other"></span>
      <div><textarea data-composer-input>other</textarea><button role="button" aria-label="Send message"></button></div>
    </div>
    <div id="pane">
      <div class="chat"><div class="stream"><div class="dock">
        <div class="track"><div class="track-content">
          <span data-testid="session-title-composer-a"></span>
        </div></div>
      </div></div></div>
      <div class="composer"><div class="card">
        <div class="input"><textarea data-composer-input></textarea></div>
        <div class="actions"><button role="button" aria-label="发送消息"></button></div>
      </div></div>
    </div>
  </main>`);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("MouseEvent", dom.window.MouseEvent);
  for (const element of dom.window.document.querySelectorAll("span, textarea"))
    Object.defineProperties(element, {
      clientWidth: { value: 320 },
      clientHeight: { value: 24 },
    });
  return {
    dom,
    input: dom.window.document.querySelector("#pane textarea")! as HTMLTextAreaElement,
    other: dom.window.document.querySelector("#other-pane textarea")! as HTMLTextAreaElement,
  };
}

it("finds the composer when the host renders the pill track bar far above it", () => {
  const { input, other } = deepFixture();
  const access = getTitleComposer("a")!;
  expect(access.write("/clear")).toBe(true);
  expect(input.value).toBe("/clear");
  expect(other.value).toBe("other");
});

it("never falls through to another pane when this pill's pane has no composer", () => {
  const { dom } = deepFixture();
  dom.window.document.querySelector("#pane textarea")!.remove();
  expect(getTitleComposer("a")).toBeUndefined();
});

it("submits through the send action of the pill's own composer, not another pane", async () => {
  const { dom, input } = deepFixture();
  const clicks: string[] = [];
  for (const button of dom.window.document.querySelectorAll("button")) {
    button.addEventListener("click", () => clicks.push(button.getAttribute("aria-label")!));
  }
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(true);
  expect(clicks).toEqual(["发送消息"]);
  expect(input.value).toBe("/clear");
});

it("waits for the host to swap the empty-input voice button for the send button", async () => {
  const { dom, input } = deepFixture();
  const actions = dom.window.document.querySelector("#pane .actions")!;
  actions.innerHTML = '<button role="button" aria-label="Voice mode"></button>';
  const clicks: string[] = [];
  input.addEventListener("input", () => {
    // 模拟宿主在 React 提交 hasText 状态后才渲染发送按钮。
    setTimeout(() => {
      actions.innerHTML = '<button role="button" aria-label="Send message"></button>';
      actions.querySelector("button")!.addEventListener("click", () => clicks.push(input.value));
    }, 60);
  });
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(true);
  expect(clicks).toEqual(["/clear"]);
});

it("gives up instead of borrowing another pane's send button when its own never renders", async () => {
  const { dom } = deepFixture();
  dom.window.document.querySelector("#pane .actions button")!.remove();
  const click = vi.fn();
  dom.window.document.querySelector("#other-pane button")!.addEventListener("click", click);
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(false);
  expect(click).not.toHaveBeenCalled();
});

it("targets the composer the plugin API focused", () => {
  const { input } = deepFixture();
  input.focus();
  expect(getFocusedComposer()?.write("/clear")).toBe(true);
  expect(input.value).toBe("/clear");
});

it("drops a focused composer as soon as focus leaves it", () => {
  const { input, other } = deepFixture();
  input.focus();
  const focused = getFocusedComposer()!;
  other.focus();
  expect(focused.write("/clear")).toBe(false);
  expect(input.value).toBe("");
});

it.each(["readonly", "disabled"])("不可编辑输入框 %s 不写入也不提交", async (attr) => {
  const { input } = fixture();
  input.setAttribute(attr, "");
  expect(getTitleComposer("a")!.write("/clear")).toBe(false);
  expect(input.value).toBe("");
});
it("不点击隐藏邻栏的按钮且超时恢复草稿", async () => {
  const { input, dom } = fixture();
  input.value = "草稿";
  dom.window.document.querySelector("button")!.remove();
  const old = dom.window.document.createElement("section");
  old.hidden = true;
  old.innerHTML =
    '<textarea data-composer-input></textarea><button role="button" aria-label="Send message"></button>';
  dom.window.document.querySelector("main")!.appendChild(old);
  const click = vi.fn();
  old.querySelector("button")!.addEventListener("click", click);
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(false);
  expect(click).not.toHaveBeenCalled();
  expect(input.value).toBe("草稿");
});
it("等待中用户修改草稿时不回滚用户输入", async () => {
  const { input } = fixture();
  input.addEventListener("input", () => {
    input.value = "继续编辑";
  });
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(false);
  expect(input.value).toBe("继续编辑");
});

it("宿主在 onPress 期间用加载动画替换 pill 图标（标记消失）时仍提交 /clear", async () => {
  const { input, dom } = fixture();
  const access = getTitleComposer("a")!;
  const click = vi.fn();
  dom.window.document.querySelector("#current button")!.addEventListener("click", click);
  dom.window.document.querySelector("#current span")!.remove();
  expect(await access.submitClear(new AbortController().signal)).toBe(true);
  expect(click).toHaveBeenCalledOnce();
  expect(input.value).toBe("/clear");
});

/** Paseo 0.23+：Web / 桌面端输入框为 Tiptap 富文本编辑器，嵌套比 textarea 多一层 EditorContent。 */
function richFixture(draft = "") {
  platform.OS = "web";
  const dom = new JSDOM(`<main>
    <section><span data-testid="session-title-composer-other"></span><div><div contenteditable="true" data-prompt-editor=""></div></div></section>
    <section id="current"><span data-testid="session-title-composer-a"></span>
      <div class="card"><div class="surface"><div class="scroll"><div class="editor-content">
        <div class="paseo-prompt-editor" contenteditable="true" data-prompt-editor="" id="editor"></div>
      </div></div></div><div class="toolbar"><div class="send"><button role="button" aria-label="发送消息"></button></div></div></div>
    </section>
  </main>`);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("MouseEvent", dom.window.MouseEvent);
  for (const node of dom.window.document.querySelectorAll("span, [data-prompt-editor]")) {
    Object.defineProperties(node, { clientWidth: { value: 400 }, clientHeight: { value: 40 } });
  }
  const element = dom.window.document.querySelector("#editor")!;
  const other = installRichEditor(
    dom.window.document.querySelector("section [data-prompt-editor]"),
    "other",
  );
  const editor = installRichEditor(element, draft);
  return { dom, element, editor, other };
}

it("rich editor: fills only the clicked conversation through the editor", () => {
  const { editor, other } = richFixture();
  const access = getTitleComposer("a")!;
  expect(access.read()).toBe("");
  expect(access.write("/clear")).toBe(true);
  expect(editor.text()).toBe("/clear");
  expect(other.text()).toBe("other");
});

it("rich editor: submits /clear through the host send button and keeps the draft on failure", async () => {
  const { dom, editor } = richFixture();
  const submitted: string[] = [];
  dom.window.document
    .querySelector("#current button")!
    .addEventListener("click", () => submitted.push(editor.text()));
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(true);
  expect(submitted).toEqual(["/clear"]);

  const second = richFixture("草稿");
  second.dom.window.document
    .querySelector("#current button")!
    .setAttribute("aria-disabled", "true");
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(false);
  expect(second.editor.text()).toBe("草稿");
});

it("rich editor: accepts the new Chinese interrupt label while a turn runs", async () => {
  const { dom, editor } = richFixture();
  const button = dom.window.document.querySelector("#current button")!;
  button.setAttribute("aria-label", "中断智能体");
  const submitted: string[] = [];
  button.addEventListener("click", () => submitted.push(editor.text()));
  expect(await getTitleComposer("a")!.submitClear(new AbortController().signal)).toBe(true);
  expect(submitted).toEqual(["/clear"]);
});

it("rich editor: targets the focused editor and refuses read-only editors", () => {
  const { element, editor } = richFixture();
  (element as unknown as HTMLElement).focus();
  expect(getFocusedComposer()?.write("/clear")).toBe(true);
  expect(editor.text()).toBe("/clear");
  element.setAttribute("aria-readonly", "true");
  expect(getTitleComposer("a")!.write("x")).toBe(false);
  expect(editor.text()).toBe("/clear");
});
