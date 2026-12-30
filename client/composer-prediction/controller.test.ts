// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Element as PluginElement } from "../platform/web/dom-types";
import { createComposerPredictionController } from "./controller";

const OVERLAY = '[data-testid="toolkit-composer-prediction"]';

const TEXTAREA_MARKUP = "<textarea data-composer-input></textarea>";
/** Paseo 0.23 起 Web / 桌面端的富文本输入框：空内容时宿主加上 `data-empty`。 */
const RICH_EDITOR_MARKUP =
  '<div class="paseo-prompt-editor" contenteditable="true" data-prompt-editor="" data-empty="" aria-placeholder="输入消息"><p><br></p></div>';

function setup(
  prediction: {
    text: string;
    sourceTurnId: string;
    generatedAt: string;
  } | null,
  markup = TEXTAREA_MARKUP,
) {
  const dom = new JSDOM(`<body><div data-testid="message-input-root">${markup}</div></body>`, {
    pretendToBeVisual: true,
  });
  const win = dom.window;
  (globalThis as { document?: unknown }).document = win.document;
  (globalThis as { window?: unknown }).window = win;
  const root = win.document.querySelector(
    '[data-testid="message-input-root"]',
  ) as unknown as PluginElement;
  const input = win.document.querySelector(
    "textarea, [data-prompt-editor]",
  ) as unknown as HTMLTextAreaElement;
  input.getBoundingClientRect = () =>
    ({
      top: 10,
      left: 20,
      right: 320,
      bottom: 70,
      width: 300,
      height: 60,
      x: 20,
      y: 10,
      toJSON() {},
    }) as DOMRect;
  let push: ((value: typeof prediction) => void) | undefined;
  const unwatch = vi.fn();
  const watchPrediction = vi.fn(
    (_agentId: string, onPrediction: (value: typeof prediction) => void) => {
      push = onPrediction;
      // 与服务端一致：订阅建立后推送当前值。
      queueMicrotask(() => onPrediction(prediction));
      return unwatch;
    },
  );
  const dismissPrediction = vi.fn().mockResolvedValue(undefined);
  const markShown = vi.fn().mockResolvedValue(undefined);
  const writeDraft = vi.fn((_agentId: string, text: string, node: { value?: string }) => {
    node.value = text;
    return true;
  });
  const controller = createComposerPredictionController({
    watchPrediction,
    dismissPrediction,
    markShown,
    writeDraft,
  });
  const detach = controller.attach("agent-1", () => root, "按 Tab 接受");
  return {
    dom,
    win,
    root,
    input,
    watchPrediction,
    unwatch,
    push: (value: typeof prediction) => push?.(value),
    dismissPrediction,
    markShown,
    writeDraft,
    controller,
    detach,
  };
}

async function overlay(dom: JSDOM): Promise<Element | null> {
  await vi.waitFor(() => expect(dom.window.document.querySelector(OVERLAY)).not.toBeNull());
  return dom.window.document.querySelector(OVERLAY);
}

afterEach(() => {
  delete (globalThis as { document?: unknown }).document;
  delete (globalThis as { window?: unknown }).window;
});

describe("composer prediction controller", () => {
  it("reports each prediction as shown once, across re-syncs and attachments", async () => {
    const { dom, root, input, controller, markShown, push } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    expect(markShown).toHaveBeenCalledWith("agent-1", "t1");
    // 重新同步（输入后清空）与同一会话的第二个挂载都不重复上报。
    input.value = "x";
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    controller.attach("agent-1", () => root, "按 Tab 接受");
    push({ text: "再下一步", sourceTurnId: "t2", generatedAt: "now" });
    input.value = "";
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(markShown).toHaveBeenCalledWith("agent-1", "t2"));
    expect(markShown).toHaveBeenCalledTimes(2);
    controller.dispose();
  });

  it("shows the prediction and hint in an empty idle composer", async () => {
    const { dom, controller } = setup({
      text: "下一步跑测试",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    const layer = await overlay(dom);
    expect(layer!.textContent).toContain("下一步跑测试");
    expect(layer!.textContent).toContain("按 Tab 接受");
    expect((layer as HTMLElement).style.pointerEvents).toBe("none");
    controller.dispose();
    expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
  });

  it("does not show anything while the input already has a draft", async () => {
    const { dom, input, controller, writeDraft } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    input.value = "已有草稿";
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(dom.window.document.querySelector(OVERLAY)).toBeNull());
    input.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(writeDraft).not.toHaveBeenCalled();
    controller.dispose();
  });

  it("accepts with Tab as an editable draft without sending", async () => {
    const { dom, win, input, controller, writeDraft, dismissPrediction } = setup({
      text: "下一步跑测试",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    const event = new win.KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(writeDraft.mock.calls[0]?.[0]).toBe("agent-1");
    expect(writeDraft.mock.calls[0]?.[1]).toBe("下一步跑测试");
    expect(writeDraft.mock.calls[0]?.[2]).toBe(input);
    expect(input.value).toBe("下一步跑测试");
    expect(dismissPrediction).toHaveBeenCalledWith("agent-1", "t1", "accepted");
    expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
    controller.dispose();
  });

  it("ignores Enter and modified Tab", async () => {
    const { dom, win, input, controller, writeDraft } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    input.dispatchEvent(
      new win.KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
    input.dispatchEvent(
      new win.KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(writeDraft).not.toHaveBeenCalled();
    expect(dom.window.document.querySelector(OVERLAY)).not.toBeNull();
    controller.dispose();
  });

  it("lets Ctrl/Alt/Meta+Tab, repeated Tab and composing Tab through to the host", async () => {
    const { dom, win, input, controller, writeDraft } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    for (const init of [
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { repeat: true },
      { isComposing: true },
    ]) {
      const event = new win.KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
        ...init,
      });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(writeDraft).not.toHaveBeenCalled();
    expect(dom.window.document.querySelector(OVERLAY)).not.toBeNull();
    controller.dispose();
  });

  it("dismisses the prediction with Escape without writing a draft", async () => {
    const { dom, win, input, controller, writeDraft, dismissPrediction, push } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    const event = new win.KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(writeDraft).not.toHaveBeenCalled();
    expect(input.value).toBe("");
    expect(dismissPrediction).toHaveBeenCalledWith("agent-1", "t1", "dismissed");
    expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
    // 即使服务端还没确认忽略又推送了同一轮，也不再显示；没有预测时 Escape 交还宿主。
    push({ text: "下一步", sourceTurnId: "t1", generatedAt: "now" });
    expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
    const again = new win.KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
    controller.dispose();
  });

  it("does not swallow Tab or hide when writing the draft fails", async () => {
    const { dom, win, input, controller, writeDraft, dismissPrediction } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    writeDraft.mockReturnValueOnce(false);
    const event = new win.KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    expect(writeDraft).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);
    expect(dismissPrediction).not.toHaveBeenCalled();
    expect(dom.window.document.querySelector(OVERLAY)).not.toBeNull();
    controller.dispose();
  });

  it("hides the placeholder while shown and restores it on hide and dispose", async () => {
    const { dom, input, push, controller } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    expect(input.getAttribute("data-toolkit-prediction-placeholder")).toBe("true");
    expect(dom.window.document.querySelectorAll("style")).toHaveLength(1);
    push(null);
    expect(input.hasAttribute("data-toolkit-prediction-placeholder")).toBe(false);
    push({ text: "又一条", sourceTurnId: "t2", generatedAt: "now" });
    expect(input.getAttribute("data-toolkit-prediction-placeholder")).toBe("true");
    controller.dispose();
    expect(input.hasAttribute("data-toolkit-prediction-placeholder")).toBe(false);
    expect(dom.window.document.querySelectorAll("style")).toHaveLength(0);
  });

  it("rebinds to a replaced input and follows window resizes", async () => {
    const { dom, win, root, input, controller, writeDraft, push } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    const layer = (await overlay(dom)) as HTMLElement;
    expect(layer.style.top).toBe("10px");
    // 输入框移动后，窗口缩放在下一帧触发重新对齐。
    input.getBoundingClientRect = () =>
      ({
        top: 50,
        left: 20,
        right: 320,
        bottom: 110,
        width: 300,
        height: 60,
      }) as DOMRect;
    win.dispatchEvent(new win.Event("resize"));
    // 只等一帧：不能依赖 500ms 的兜底轮询。
    await new Promise<void>((resolve) => win.requestAnimationFrame(() => resolve()));
    expect((dom.window.document.querySelector(OVERLAY) as HTMLElement).style.top).toBe("50px");

    // 宿主重建了文本域：旧节点不再响应，新节点接管 Tab。
    const replacement = win.document.createElement("textarea");
    replacement.setAttribute("data-composer-input", "");
    replacement.getBoundingClientRect = input.getBoundingClientRect;
    input.replaceWith(replacement);
    push({ text: "下一步", sourceTurnId: "t1", generatedAt: "now" });
    input.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(writeDraft).not.toHaveBeenCalled();
    replacement.dispatchEvent(
      new win.KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(writeDraft).toHaveBeenCalledTimes(1);
    expect(writeDraft.mock.calls[0]?.[2]).toBe(replacement);
    expect((root as unknown as HTMLElement).contains(replacement)).toBe(true);
    controller.dispose();
  });

  it("hides and dismisses the prediction once the user types", async () => {
    const { dom, win, input, controller, dismissPrediction } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    input.value = "新的";
    input.dispatchEvent(new win.Event("input", { bubbles: true }));
    expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
    expect(dismissPrediction).toHaveBeenCalledWith("agent-1", "t1", "typed");
    controller.dispose();
    expect(dismissPrediction).toHaveBeenCalledTimes(1);
  });

  it("hides during IME composition and restores the empty comparison after it", async () => {
    const { dom, win, input, controller } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    input.dispatchEvent(new win.CompositionEvent("compositionstart", { bubbles: true }));
    expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
    input.dispatchEvent(new win.CompositionEvent("compositionend", { bubbles: true }));
    expect(dom.window.document.querySelector(OVERLAY)).not.toBeNull();
    controller.dispose();
  });

  it("leaves Tab alone when there is no prediction", async () => {
    const { dom, win, input, controller, writeDraft } = setup(null);
    await vi.waitFor(() => expect(dom.window.document.querySelector(OVERLAY)).toBeNull());
    const event = new win.KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(writeDraft).not.toHaveBeenCalled();
    controller.dispose();
  });

  it("does not show when the host input is missing", async () => {
    const { dom, controller, detach } = setup({
      text: "下一步",
      sourceTurnId: "t1",
      generatedAt: "now",
    });
    await overlay(dom);
    detach();
    expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
    controller.dispose();
  });
  it("subscribes once per attachment and never polls the server", async () => {
    vi.useFakeTimers();
    try {
      const { watchPrediction, controller } = setup(null);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(watchPrediction).toHaveBeenCalledTimes(1);
      expect(watchPrediction.mock.calls[0]![0]).toBe("agent-1");
      expect(vi.getTimerCount()).toBe(0);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows pushed predictions and hides them when the server clears them", async () => {
    const { dom, push, controller } = setup(null);
    await Promise.resolve();
    expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
    push({ text: "推送来的预测", sourceTurnId: "t2", generatedAt: "now" });
    expect((await overlay(dom))!.textContent).toContain("推送来的预测");
    push(null);
    expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
    controller.dispose();
  });

  it("tracks the DOM only while a prediction is pending and stops once it is accepted", async () => {
    vi.useFakeTimers();
    try {
      const { dom, win, input, controller } = setup({
        text: "下一步",
        sourceTurnId: "t1",
        generatedAt: "now",
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(dom.window.document.querySelector(OVERLAY)).not.toBeNull();
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(vi.getTimerCount()).toBe(1);
      input.dispatchEvent(
        new win.KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      );
      await vi.advanceTimersByTimeAsync(2_000);
      expect(vi.getTimerCount()).toBe(0);
      controller.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("unsubscribes on detach and dispose", async () => {
    const first = setup(null);
    first.detach();
    expect(first.unwatch).toHaveBeenCalledTimes(1);
    first.controller.dispose();
    expect(first.unwatch).toHaveBeenCalledTimes(1);
    const second = setup(null);
    second.controller.dispose();
    expect(second.unwatch).toHaveBeenCalledTimes(1);
  });

  describe("rich text composer (Paseo 0.23+)", () => {
    const prediction = { text: "下一步跑测试", sourceTurnId: "t1", generatedAt: "now" };

    it("shows the prediction in an empty editor and hides the host placeholder", async () => {
      const { dom, input, controller } = setup(prediction, RICH_EDITOR_MARKUP);
      const layer = await overlay(dom);
      expect(layer!.textContent).toContain("下一步跑测试");
      expect(input.getAttribute("data-toolkit-prediction-placeholder")).toBe("true");
      const css = dom.window.document.querySelector("style")!.textContent ?? "";
      expect(css).toContain(
        '[data-prompt-editor][data-toolkit-prediction-placeholder="true"]::before',
      );
      controller.dispose();
      expect(input.hasAttribute("data-toolkit-prediction-placeholder")).toBe(false);
    });

    it("does not show while the editor has a draft", async () => {
      const { dom, controller } = setup(
        prediction,
        '<div contenteditable="true" data-prompt-editor=""><p>已有草稿</p></div>',
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
      controller.dispose();
    });

    it("accepts with Tab through the host API", async () => {
      const { dom, win, input, controller, writeDraft, dismissPrediction } = setup(
        prediction,
        RICH_EDITOR_MARKUP,
      );
      await overlay(dom);
      const event = new win.KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(writeDraft.mock.calls[0]?.[1]).toBe("下一步跑测试");
      expect(writeDraft.mock.calls[0]?.[2]).toBe(input);
      expect(dismissPrediction).toHaveBeenCalledWith("agent-1", "t1", "accepted");
      expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
      controller.dispose();
    });

    it("hides and dismisses once the user types, even before the empty mark updates", async () => {
      const { dom, win, input, controller, dismissPrediction } = setup(
        prediction,
        RICH_EDITOR_MARKUP,
      );
      await overlay(dom);
      // 浏览器先改 DOM 并派发 input，编辑器稍后才移除 data-empty。
      (input as unknown as HTMLElement).innerHTML = "<p>新</p>";
      input.dispatchEvent(new win.Event("input", { bubbles: true }));
      expect(dom.window.document.querySelector(OVERLAY)).toBeNull();
      expect(dismissPrediction).toHaveBeenCalledWith("agent-1", "t1", "typed");
      controller.dispose();
    });
  });
});
