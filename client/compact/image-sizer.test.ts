import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupNaturalImageSizing } from "./image-sizer";

describe("natural image sizer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    // @ts-expect-error test cleanup
    delete globalThis.document;
    // @ts-expect-error test cleanup
    delete globalThis.HTMLElement;
    // @ts-expect-error test cleanup
    delete globalThis.MutationObserver;
  });

  it("does not throw in non-browser environments and returns cleanup function", () => {
    const cleanup = setupNaturalImageSizing();
    expect(typeof cleanup).toBe("function");
    expect(() => cleanup()).not.toThrow();
  });

  it("safely constrains assistant response images in DOM", async () => {
    class MockElement {
      styleMap = new Map<string, string>();
      attributes = new Map<string, string>();
      parentElement: MockElement | null = null;
      children: MockElement[] = [];
      tagName = "DIV";

      style = {
        setProperty: (k: string, v: string) => {
          this.styleMap.set(k, v);
        },
        getPropertyPriority: () => "important",
        getPropertyValue: (k: string) => this.styleMap.get(k) ?? "",
      };

      getAttribute(attr: string) {
        return this.attributes.get(attr) ?? null;
      }

      setAttribute(attr: string, val: string) {
        this.attributes.set(attr, val);
      }

      closest(selector: string) {
        // eslint-disable-next-line typescript-eslint/no-this-alias
        let curr: MockElement | null = this;
        while (curr) {
          if (
            selector.includes("assistant-message") &&
            curr.getAttribute("data-testid") === "assistant-message"
          ) {
            return curr;
          }
          if (selector.includes('role="img"') && curr.getAttribute("role") === "img") {
            return curr;
          }
          if (selector.includes("avatar") && curr.getAttribute("data-testid")?.includes("avatar")) {
            return curr;
          }
          curr = curr.parentElement;
        }
        return null;
      }
    }

    class MockImageElement extends MockElement {
      override tagName = "IMG";
      naturalWidth = 240;
      naturalHeight = 120;
      complete = true;
      addEventListener() {}
    }

    // Build hierarchy: assistant-message -> imageFrame -> imageSurface (role="img") -> rnImageRoot -> img
    const message = new MockElement();
    message.setAttribute("data-testid", "assistant-message");

    const imageFrame = new MockElement();
    imageFrame.style.setProperty("min-height", "160px");
    imageFrame.parentElement = message;
    message.children.push(imageFrame);

    const imageSurface = new MockElement();
    imageSurface.setAttribute("role", "img");
    imageSurface.parentElement = imageFrame;
    imageFrame.children.push(imageSurface);

    const rnImageRoot = new MockElement();
    rnImageRoot.parentElement = imageSurface;
    imageSurface.children.push(rnImageRoot);

    const img = new MockImageElement();
    img.parentElement = rnImageRoot;
    rnImageRoot.children.push(img);

    const mockBody = new MockElement();
    const disconnectSpy = vi.fn();

    class MockMutationObserver {
      observe() {}
      disconnect = disconnectSpy;
    }

    const mockDocument = {
      body: mockBody,
      querySelectorAll: vi.fn((sel: string) => {
        if (sel.includes("img")) return [img];
        return [];
      }),
    };

    // @ts-expect-error mock injection
    globalThis.document = mockDocument;
    // @ts-expect-error mock injection
    globalThis.HTMLElement = MockElement;
    // @ts-expect-error mock injection
    globalThis.MutationObserver = MockMutationObserver;

    const cleanup = setupNaturalImageSizing();
    await new Promise((r) => setTimeout(r, 20));

    expect(imageSurface.styleMap.get("width")).toBe("240px");
    expect(imageSurface.styleMap.get("max-width")).toBe("100%");
    expect(imageSurface.styleMap.get("aspect-ratio")).toBe("240 / 120");
    expect(imageSurface.styleMap.get("height")).toBe("auto");
    expect(imageSurface.styleMap.get("align-self")).toBe("flex-start");
    expect(imageSurface.styleMap.get("margin-top")).toBe("0px");
    expect(imageSurface.styleMap.get("margin-bottom")).toBe("0px");

    expect(imageFrame.styleMap.get("min-height")).toBe("0px");
    expect(imageFrame.styleMap.get("align-items")).toBe("flex-start");
    expect(imageFrame.styleMap.get("margin-top")).toBe("0px");
    expect(imageFrame.styleMap.get("margin-bottom")).toBe("0px");

    cleanup();
    expect(imageFrame.styleMap.get("min-height")).toBe("160px");
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    expect(() => cleanup()).not.toThrow();
  });

  it("does not force thumbnail sizing on images inside the fullscreen lightbox", async () => {
    class MockElement {
      styleMap = new Map<string, string>();
      attributes = new Map<string, string>();
      parentElement: MockElement | null = null;
      children: MockElement[] = [];
      tagName = "DIV";

      style = {
        setProperty: (k: string, v: string) => {
          this.styleMap.set(k, v);
        },
        getPropertyPriority: () => "important",
        getPropertyValue: (k: string) => this.styleMap.get(k) ?? "",
      };

      getAttribute(attr: string) {
        return this.attributes.get(attr) ?? null;
      }

      setAttribute(attr: string, val: string) {
        this.attributes.set(attr, val);
      }

      closest(selector: string) {
        // eslint-disable-next-line typescript-eslint/no-this-alias
        let curr: MockElement | null = this;
        while (curr) {
          if (
            selector.includes("attachment-lightbox") &&
            curr.getAttribute("data-testid") === "attachment-lightbox"
          ) {
            return curr;
          }
          curr = curr.parentElement;
        }
        return null;
      }
    }

    class MockImageElement extends MockElement {
      override tagName = "IMG";
      naturalWidth = 1200;
      naturalHeight = 2600;
      complete = true;
      addEventListener() {}
    }

    const lightbox = new MockElement();
    lightbox.setAttribute("data-testid", "attachment-lightbox");

    const imageSurface = new MockElement();
    imageSurface.setAttribute("role", "img");
    imageSurface.parentElement = lightbox;
    lightbox.children.push(imageSurface);

    const img = new MockImageElement();
    img.parentElement = imageSurface;
    imageSurface.children.push(img);

    const mockDocument = {
      body: new MockElement(),
      querySelectorAll: vi.fn((sel: string) => (sel.includes("img") ? [img] : [])),
    };

    // @ts-expect-error mock injection
    globalThis.document = mockDocument;
    // @ts-expect-error mock injection
    globalThis.HTMLElement = MockElement;

    const cleanup = setupNaturalImageSizing();
    await new Promise((r) => setTimeout(r, 20));

    expect(imageSurface.styleMap.size).toBe(0);
    expect(img.styleMap.size).toBe(0);

    cleanup();
  });

  it("caps tall portrait screenshots by height, not just width", async () => {
    class MockElement {
      styleMap = new Map<string, string>();
      attributes = new Map<string, string>();
      parentElement: MockElement | null = null;
      children: MockElement[] = [];
      tagName = "DIV";

      style = {
        setProperty: (k: string, v: string) => {
          this.styleMap.set(k, v);
        },
        getPropertyPriority: () => "important",
        getPropertyValue: (k: string) => this.styleMap.get(k) ?? "",
      };

      getAttribute(attr: string) {
        return this.attributes.get(attr) ?? null;
      }

      setAttribute(attr: string, val: string) {
        this.attributes.set(attr, val);
      }

      closest(selector: string) {
        // eslint-disable-next-line typescript-eslint/no-this-alias
        let curr: MockElement | null = this;
        while (curr) {
          if (
            selector.includes("assistant-message") &&
            curr.getAttribute("data-testid") === "assistant-message"
          ) {
            return curr;
          }
          if (selector.includes('role="img"') && curr.getAttribute("role") === "img") {
            return curr;
          }
          if (selector.includes("avatar") && curr.getAttribute("data-testid")?.includes("avatar")) {
            return curr;
          }
          curr = curr.parentElement;
        }
        return null;
      }
    }

    class MockImageElement extends MockElement {
      override tagName = "IMG";
      naturalWidth = 390;
      naturalHeight = 844;
      complete = true;
      addEventListener() {}
    }

    const message = new MockElement();
    message.setAttribute("data-testid", "assistant-message");
    const imageFrame = new MockElement();
    imageFrame.parentElement = message;
    message.children.push(imageFrame);
    const imageSurface = new MockElement();
    imageSurface.setAttribute("role", "img");
    imageSurface.parentElement = imageFrame;
    imageFrame.children.push(imageSurface);

    const img = new MockImageElement();
    img.parentElement = imageSurface;
    imageSurface.children.push(img);

    const mockDocument = {
      body: new MockElement(),
      querySelectorAll: vi.fn((sel: string) => (sel.includes("img") ? [img] : [])),
    };

    // @ts-expect-error mock injection
    globalThis.document = mockDocument;
    // @ts-expect-error mock injection
    globalThis.HTMLElement = MockElement;

    const cleanup = setupNaturalImageSizing();
    await new Promise((r) => setTimeout(r, 20));

    const width = Number(imageSurface.styleMap.get("width")?.replace("px", ""));
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThan(390);
    const impliedHeight = width * (844 / 390);
    expect(impliedHeight).toBeLessThanOrEqual(320.5);

    cleanup();
  });

  it("缩略图规则仅作用于对话消息容器，不影响导航栏和容器外元素", () => {
    const { window } = new JSDOM(`
      <div data-testid="toolkit-navigation">
        <div role="button"><svg role="img"></svg></div>
        <div><img class="nav-icon" /></div>
      </div>
      <div class="outside" role="img"></div>
      <div data-testid="assistant-message">
        <div class="inside" role="img"></div>
      </div>
    `);
    const { document } = window;
    vi.stubGlobal("document", document);
    const icon = document.querySelector(".nav-icon")!;
    Object.defineProperties(icon, { naturalWidth: { value: 14 }, naturalHeight: { value: 14 } });
    const cleanup = setupNaturalImageSizing();
    try {
      const button = document.querySelector('[role="button"]')!;
      expect(window.getComputedStyle(button).alignSelf).not.toBe("flex-start");
      expect(window.getComputedStyle(button).minHeight).not.toBe("0px");
      expect(window.getComputedStyle(button.firstElementChild!).marginRight).not.toBe("auto");
      expect((icon as HTMLElement).style.width).toBe("");
      expect(window.getComputedStyle(document.querySelector(".outside")!).maxWidth).not.toBe(
        "440px",
      );
      expect(window.getComputedStyle(document.querySelector(".inside")!).maxWidth).toBe("440px");
    } finally {
      cleanup();
      vi.unstubAllGlobals();
      window.close();
    }
  });

  it("自动约束动态新增的对话消息图片", async () => {
    const { window } = new JSDOM(`
      <div data-testid="assistant-message" id="msg"></div>
    `);
    const { document, MutationObserver } = window;
    vi.stubGlobal("document", document);
    vi.stubGlobal("MutationObserver", MutationObserver);
    const cleanup = setupNaturalImageSizing();
    try {
      const msg = document.getElementById("msg")!;
      const surface = document.createElement("div");
      surface.setAttribute("role", "img");
      const img = document.createElement("img");
      Object.defineProperties(img, {
        naturalWidth: { value: 800 },
        naturalHeight: { value: 400 },
        complete: { value: true },
      });
      surface.appendChild(img);
      msg.appendChild(surface);
      await new Promise((r) => setTimeout(r, 10));
      expect(surface.style.width).toBe("440px");
      expect(surface.style.aspectRatio).toBe("800 / 400");
    } finally {
      cleanup();
      vi.unstubAllGlobals();
      window.close();
    }
  });

  it("跳过无子元素的纯文本流式节点，避免触发 querySelectorAll", async () => {
    const { window } = new JSDOM(`<div data-testid="assistant-message" id="msg"></div>`);
    const { document, MutationObserver } = window;
    vi.stubGlobal("document", document);
    vi.stubGlobal("MutationObserver", MutationObserver);
    const cleanup = setupNaturalImageSizing();
    try {
      const msg = document.getElementById("msg")!;
      const span = document.createElement("span");
      span.textContent = "流式文本增量";
      const querySpy = vi.spyOn(span, "querySelectorAll");
      msg.appendChild(span);
      await new Promise((r) => setTimeout(r, 10));
      expect(querySpy).not.toHaveBeenCalled();
    } finally {
      cleanup();
      vi.unstubAllGlobals();
      window.close();
    }
  });

  it("injects declarative style tag scoped to message containers", () => {
    class MockStyleElement {
      attributes = new Map<string, string>();
      textContent = "";
      setAttribute(attr: string, val: string) {
        this.attributes.set(attr, val);
      }
      getAttribute(attr: string) {
        return this.attributes.get(attr) ?? null;
      }
    }

    const appendedElements: MockStyleElement[] = [];
    const mockHead = {
      appendChild: (el: MockStyleElement) => {
        appendedElements.push(el);
      },
    };

    const mockDocument = {
      head: mockHead,
      createElement: (tag: string) => {
        if (tag === "style") return new MockStyleElement();
        return {};
      },
      querySelectorAll: () => [],
    };

    // @ts-expect-error mock injection
    globalThis.document = mockDocument;

    const cleanup = setupNaturalImageSizing();
    expect(appendedElements.length).toBe(1);
    expect(appendedElements[0].getAttribute("data-plugin")).toBe("colorful-image-sizer");
    expect(appendedElements[0].textContent).toContain('[data-testid="assistant-message"]');
    expect(appendedElements[0].textContent).toContain('[data-testid="user-message"]');
    expect(appendedElements[0].textContent).toContain(':has(> [role="img"])');
    expect(appendedElements[0].textContent).toContain('[role="button"]:has([role="img"])');
    expect(appendedElements[0].textContent).toContain(
      ':not([data-testid="attachment-lightbox"] *)',
    );
    expect(appendedElements[0].textContent).toContain(':not([role="dialog"] *)');

    cleanup();
  });
});
