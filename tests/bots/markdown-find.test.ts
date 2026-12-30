// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { findTextMatches } from "../../client/markdown-find/find-text";
import {
  applyMarkdownFind,
  clearMarkdownFind,
  markdownFindIsFocused,
  focusMarkdownFindRoot,
} from "../../client/markdown-find/find-web";
import { listenForFind } from "../../client/platform/web/dom";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

interface TestElement {
  innerHTML: string;
  setAttribute(name: string, value: string): void;
  focus(): void;
  contains(node: unknown): boolean;
}
interface TestDocument {
  body: { appendChild(node: unknown): void };
  createElement(tag: "div"): TestElement;
  getElementById(id: string): { textContent: string | null } | null;
}
interface FakeHighlight {
  ranges: { toString(): string }[];
}
interface FakeHighlightRegistry {
  get(name: string): FakeHighlight | undefined;
  has(name: string): boolean;
}

const testGlobals = globalThis as unknown as {
  document: TestDocument;
  Highlight: new (...ranges: unknown[]) => FakeHighlight;
  CSS: { highlights: FakeHighlightRegistry };
};
const colors = {
  accent: "#7c3aed",
  accentForeground: "#ffffff",
  statusWarning: "#f59e0b",
  surface0: "#ffffff",
};

function mountMarkdown(html: string): TestElement {
  const root = testGlobals.document.createElement("div");
  root.innerHTML = html;
  testGlobals.document.body.appendChild(root);
  return root;
}

class HighlightMock {
  ranges: { toString(): string }[];
  constructor(...ranges: { toString(): string }[]) {
    this.ranges = ranges;
  }
}

const registry = new Map<string, FakeHighlight>();
if (!testGlobals.CSS) {
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: { highlights: registry },
  });
} else {
  testGlobals.CSS.highlights = registry;
}
testGlobals.Highlight = HighlightMock as unknown as typeof testGlobals.Highlight;

afterEach(() => {
  clearMarkdownFind("md-test");
  registry.clear();
});

describe("Markdown find", () => {
  it("matches rendered text literally and ignores case", () => {
    expect(findTextMatches("Invoice invoice INVOICE", "invoice")).toEqual([
      { start: 0, end: 7 },
      { start: 8, end: 15 },
      { start: 16, end: 23 },
    ]);
    expect(findTextMatches("a.b axb a.b", "a.b")).toHaveLength(2);
    expect(findTextMatches("hello", " ")).toEqual([]);
  });

  it("highlights all rendered matches and distinguishes the current match", () => {
    const root = mountMarkdown(
      "<p>Invoice <strong>invoice</strong> and INVOICE</p><p>An invoice here.</p>",
    );
    const count = applyMarkdownFind(root, "invoice", 1, "md-test", colors);
    expect(count).toBe(4);
    const all = registry.get("md-test-all");
    const current = registry.get("md-test-current");
    expect(all?.ranges).toHaveLength(4);
    expect(current?.ranges.map((range) => range.toString())).toEqual(["invoice"]);
    expect(all?.ranges.map((range) => range.toString())).toEqual([
      "Invoice",
      "invoice",
      "INVOICE",
      "invoice",
    ]);
    expect(
      testGlobals.document.getElementById("paseo-markdown-find-style-md-test")?.textContent,
    ).toContain("::highlight(md-test-all)");
  });

  it("matches across inline text nodes", () => {
    const root = mountMarkdown("<p><strong>In</strong>voice IV<em>OICE</em></p>");
    expect(applyMarkdownFind(root, "invoice", 0, "md-test", colors)).toBe(1);
    expect(registry.get("md-test-all")?.ranges).toHaveLength(2);
    expect(
      registry
        .get("md-test-all")
        ?.ranges.map((range) => range.toString())
        .join(""),
    ).toBe("Invoice");
  });

  it("clears highlights and recognizes the focused preview root", () => {
    const root = mountMarkdown("<p>invoice</p>");
    focusMarkdownFindRoot(root);
    expect(markdownFindIsFocused(root)).toBe(true);
    applyMarkdownFind(root, "invoice", 0, "md-test", colors);
    expect(registry.has("md-test-all")).toBe(true);
    clearMarkdownFind("md-test");
    expect(registry.has("md-test-all")).toBe(false);
    expect(testGlobals.document.getElementById("paseo-markdown-find-style-md-test")).toBeNull();
  });

  it("leaves Cmd+F to the focused surface, and claims it by default", () => {
    const dispatch = globalThis as unknown as {
      KeyboardEvent: new (type: string, options: Record<string, unknown>) => unknown;
      dispatchEvent(event: unknown): boolean;
    };
    const onFind = vi.fn();
    const stopGuarded = listenForFind(onFind, () => false);
    const unhandled = new dispatch.KeyboardEvent("keydown", {
      key: "f",
      metaKey: true,
      cancelable: true,
      bubbles: true,
    }) as { defaultPrevented: boolean };
    dispatch.dispatchEvent(unhandled);
    expect(onFind).not.toHaveBeenCalled();
    expect(unhandled.defaultPrevented).toBe(false);
    stopGuarded();

    const stopDefault = listenForFind(onFind);
    const handled = new dispatch.KeyboardEvent("keydown", {
      key: "F",
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
    }) as { defaultPrevented: boolean };
    dispatch.dispatchEvent(handled);
    expect(onFind).toHaveBeenCalledOnce();
    expect(handled.defaultPrevented).toBe(true);
    stopDefault();
  });
});
