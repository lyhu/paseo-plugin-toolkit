// @vitest-environment jsdom
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Element as PluginElement } from "../chat-view/dom";
import { createComposerPredictionController } from "./controller";

const OVERLAY = '[data-testid="toolkit-composer-prediction"]';

function setup(prediction: { text: string; sourceTurnId: string; generatedAt: string } | null) {
  const dom = new JSDOM(
    '<body><div data-testid="message-input-root"><textarea data-composer-input></textarea></div></body>',
    { pretendToBeVisual: true },
  );
  const win = dom.window;
  (globalThis as { document?: unknown }).document = win.document;
  (globalThis as { window?: unknown }).window = win;
  const root = win.document.querySelector(
    '[data-testid="message-input-root"]',
  ) as unknown as PluginElement;
  const input = win.document.querySelector("textarea") as unknown as HTMLTextAreaElement;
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
  const readPrediction = vi.fn().mockResolvedValue(prediction);
  const dismissPrediction = vi.fn().mockResolvedValue(undefined);
  const writeDraft = vi.fn((_agentId: string, text: string, node: { value?: string }) => {
    node.value = text;
    return true;
  });
  const controller = createComposerPredictionController({
    readPrediction,
    dismissPrediction,
    writeDraft,
  });
  const detach = controller.attach("agent-1", () => root, "按 Tab 接受");
  return {
    dom,
    win,
    root,
    input,
    readPrediction,
    dismissPrediction,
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
      new dom.window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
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
    expect(dismissPrediction).toHaveBeenCalledWith("agent-1", "t1");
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
      new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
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
    expect(dismissPrediction).toHaveBeenCalledWith("agent-1", "t1");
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
});
