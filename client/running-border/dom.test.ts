import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import type { Element } from "../platform/web/dom-types";
import {
  computedBorderProbe,
  findComposerCard,
  findComposerRootWithin,
  findRunningBorderCard,
} from "./dom";

// 按宿主 Agent 面板的结构搭建：药丸行与输入框根节点是兄弟，卡片（inputWrapper）带边框。
const pane = (agent: string, options: { fullscreen?: boolean; richText?: boolean } = {}) => `
  <div data-pane="${agent}">
    <div data-track>
      <span data-anchor="${agent}"></span>
    </div>
    <div data-testid="message-input-root">
      <div ${options.fullscreen ? 'data-testid="composer-fullscreen"' : ""}>
        <div data-card="${agent}" style="border: 1px solid #333; border-radius: 16px">
          <div>${
            options.richText
              ? '<div class="ProseMirror" contenteditable="true"></div>'
              : "<textarea></textarea>"
          }</div>
          <div data-toolbar></div>
        </div>
      </div>
    </div>
  </div>`;

function setup(html: string) {
  const dom = new JSDOM(`<body>${html}</body>`);
  const document = dom.window.document;
  const probe = computedBorderProbe(
    (node) => dom.window.getComputedStyle(node as unknown as globalThis.Element) as never,
  );
  const q = (selector: string) => document.querySelector(selector) as unknown as Element;
  return { document, probe, q };
}

describe("running border dom lookup", () => {
  it("finds the bordered composer card of the anchor's own pane", () => {
    const { probe, q } = setup(`<div>${pane("a")}${pane("b")}</div>`);
    expect(findRunningBorderCard(q('[data-anchor="a"]'), probe)).toBe(q('[data-card="a"]'));
    expect(findRunningBorderCard(q('[data-anchor="b"]'), probe)).toBe(q('[data-card="b"]'));
  });

  it("finds the only composer inside an embedded chat container", () => {
    const { probe, q } = setup(
      `<div data-chat>${pane("a")}</div><div data-two>${pane("b")}${pane("c")}</div>`,
    );
    const root = findComposerRootWithin(q("[data-chat]"));
    expect(root && findComposerCard(root, probe)).toBe(q('[data-card="a"]'));
    expect(findComposerRootWithin(q("[data-two]"))).toBeNull();
    expect(findComposerRootWithin(null)).toBeNull();
  });

  it("finds the bordered composer card around a rich-text editor", () => {
    const { probe, q } = setup(`<div>${pane("a", { richText: true })}</div>`);
    expect(findRunningBorderCard(q('[data-anchor="a"]'), probe)).toBe(q('[data-card="a"]'));
  });

  it("refuses ambiguous scopes with more than one composer", () => {
    const { probe, q } = setup(`
      <div><span data-anchor="x"></span>${pane("a")}${pane("b")}</div>`);
    expect(findRunningBorderCard(q('[data-anchor="x"]'), probe)).toBeNull();
  });

  it("leaves the fullscreen editor untouched", () => {
    const { probe, q } = setup(pane("a", { fullscreen: true }));
    expect(findRunningBorderCard(q('[data-anchor="a"]'), probe)).toBeNull();
  });

  it("returns null without an anchor, textarea or bordered ancestor", () => {
    const { probe, q } = setup(`
      <div><span data-anchor="a"></span>
        <div data-testid="message-input-root"><div><textarea></textarea></div></div>
      </div>`);
    expect(findRunningBorderCard(null, probe)).toBeNull();
    expect(findRunningBorderCard(q('[data-anchor="a"]'), probe)).toBeNull();
    expect(findComposerCard(q('[data-testid="message-input-root"]'), () => true)).toBe(
      q('[data-testid="message-input-root"] > div'),
    );
  });
});
