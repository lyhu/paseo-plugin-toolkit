import { JSDOM } from "jsdom";
import { afterEach, expect, it, vi } from "vitest";
import { mountStickyPill } from "./sticky-pill";

afterEach(() => vi.unstubAllGlobals());

it("把开关挂在当前会话的输入框前，并跟随输入框重新挂载", async () => {
  const { window } = new JSDOM(`
    <section><div data-testid="message-input-root"></div></section>
    <main><div id="dock"></div></main>
  `);
  const { document } = window;
  vi.stubGlobal("document", document);
  vi.stubGlobal("MutationObserver", window.MutationObserver);
  const scope = document.querySelector("main")!;
  const dock = document.querySelector("#dock")!;
  const toggle = vi.fn();
  const pill = mountStickyPill(scope, toggle);
  const state = {
    label: "吸顶提问",
    enabled: true,
    border: "#444",
    background: "#222",
    color: "#fff",
    fontSize: 12,
  };
  try {
    pill.update(state);
    expect(document.querySelector("button")).toBeNull();
    const composer = document.createElement("div");
    composer.dataset.testid = "message-input-root";
    dock.appendChild(composer);
    await Promise.resolve();

    const button = scope.querySelector("button")!;
    expect(composer.previousElementSibling).toBe(button);
    expect(button.textContent).toBe("吸顶提问");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    button.click();
    expect(toggle).toHaveBeenCalledOnce();
    pill.update({ ...state, enabled: false });
    expect(button.getAttribute("aria-pressed")).toBe("false");

    const replacement = dock.cloneNode(true) as Element;
    replacement.querySelector("button")?.remove();
    dock.replaceWith(replacement);
    await Promise.resolve();
    expect(replacement.firstElementChild).toBe(button);
    const input = replacement.querySelector('[data-testid="message-input-root"]')!;
    input.innerHTML = '<div data-testid="composer-fullscreen"></div>';
    await Promise.resolve();
    expect(scope.querySelector("button")).toBeNull();
    input.replaceChildren();
    await Promise.resolve();
    expect(input.previousElementSibling).toBe(button);
  } finally {
    pill.dispose();
    window.close();
  }
  expect(scope.querySelector("button")).toBeNull();
});
