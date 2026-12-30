import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Element } from "../platform/web/dom-types";
import { findChatViewport, HOST_SEAL_ATTR, HOST_SEAL_Z_INDEX, mountHostSeal } from "./dom";

// 按宿主 Agent 面板的结构搭建：视口与吸顶提问层同挂在一个父节点下，药丸行在输入框附近。
const pane = (agent: string) => `
  <div data-pane="${agent}">
    <div data-viewport-parent="${agent}" style="position: relative">
      <div data-testid="agent-chat-scroll" data-viewport="${agent}"></div>
      <div data-conversation-sticky-message="true" style="position: absolute; z-index: 20"></div>
    </div>
    <div data-track><span data-anchor="${agent}"></span></div>
  </div>`;

function setup(html: string) {
  const dom = new JSDOM(`<body>${html}</body>`);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("window", {
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0) as unknown as number,
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  const q = (selector: string) => dom.window.document.querySelector(selector) as unknown as Element;
  return { q, document: dom.window.document };
}

const appearance = { label: "mac-pro", color: "rgb(140, 150, 165)", background: "rgb(11, 14, 19)" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("host seal", () => {
  it("finds the chat viewport of the anchor's own pane", () => {
    const { q } = setup(`<div>${pane("a")}${pane("b")}</div>`);
    expect(findChatViewport(q('[data-anchor="a"]'))).toBe(q('[data-viewport="a"]'));
    expect(findChatViewport(q('[data-anchor="b"]'))).toBe(q('[data-viewport="b"]'));
    expect(findChatViewport(null)).toBeNull();
  });

  it("refuses to guess when several viewports share one scope", () => {
    const { q } = setup(
      `<div data-scope><div data-testid="agent-chat-scroll"></div><div data-testid="agent-chat-scroll"></div><span data-anchor></span></div>`,
    );
    expect(findChatViewport(q("[data-anchor]"))).toBeNull();
  });

  it("mounts beside the viewport, below the sticky question layer, showing only the host name", () => {
    const { q } = setup(pane("a"));
    const handle = mountHostSeal(q('[data-viewport="a"]'), appearance)!;
    const seal = q(`[${HOST_SEAL_ATTR}]`);
    expect(seal.parentElement).toBe(q('[data-viewport-parent="a"]'));
    expect(seal.textContent).toBe("mac-pro");
    expect(seal.style.position).toBe("absolute");
    expect(seal.style.pointerEvents).toBe("none");
    expect(seal.getAttribute("aria-hidden")).toBe("true");
    const sticky = q("[data-conversation-sticky-message]");
    expect(Number(seal.style.zIndex)).toBe(Number(HOST_SEAL_Z_INDEX));
    expect(Number(seal.style.zIndex)).toBeLessThan(Number(sticky.style.zIndex));
    expect(handle.isAttached()).toBe(true);

    handle.update({ ...appearance, label: "ubuntu-dev" });
    expect(seal.textContent).toBe("ubuntu-dev");

    handle.dispose();
    expect(q(`[${HOST_SEAL_ATTR}]`)).toBeNull();
    expect(handle.isAttached()).toBe(false);
  });

  it("reports detachment once the host replaces the viewport", () => {
    const { q } = setup(pane("a"));
    const handle = mountHostSeal(q('[data-viewport="a"]'), appearance)!;
    q('[data-viewport="a"]').remove();
    expect(handle.isAttached()).toBe(false);
    handle.dispose();
  });
});
