import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Element } from "../web/dom-types";
import {
  createDraftPillButton,
  createDraftPillController,
  DRAFT_PILL_CLAIM_RETRY_MS,
  DRAFT_PILL_FALLBACK_POLL_INTERVAL_MS,
  DRAFT_PILL_MAX_OWNERSHIP_CACHE,
  DRAFT_PILL_SYNC_DEBOUNCE_MS,
} from "./draft-pill-controller";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

const PILL_SELECTOR = '[data-testid="composer-import-agent-pill"]';

class FakeNode {
  nodeType = 1;
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: FakeNode[] = [];
  parentElement: FakeNode | null = null;
  textContent = "";
  isConnected = true;
  rect = { top: 0, bottom: 32, left: 0, width: 100, height: 32 };
  events = new Map<string, (event: unknown) => void>();
  selectorResults = new Map<string, FakeNode[]>();

  get nextElementSibling(): FakeNode | null {
    if (!this.parentElement) return null;
    const index = this.parentElement.children.indexOf(this);
    return index === -1 ? null : (this.parentElement.children[index + 1] ?? null);
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  appendChild(child: FakeNode) {
    this.children.push(child);
    child.parentElement = this;
    child.isConnected = true;
  }
  insertBefore(child: FakeNode, before: FakeNode | null) {
    const index = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(index, 0, child);
    child.parentElement = this;
    child.isConnected = true;
  }
  remove() {
    this.isConnected = false;
    if (this.parentElement) {
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    }
  }
  closest(selector: string) {
    let node = this.parentElement;
    while (node) {
      if (
        selector.startsWith('[data-testid^="workspace-deck-entry-"]') &&
        (node.getAttribute("data-testid") ?? "").startsWith("workspace-deck-entry-")
      ) {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  querySelectorAll(selector: string) {
    return this.selectorResults.get(selector) ?? [];
  }
  getBoundingClientRect() {
    return this.rect;
  }
  addEventListener(name: string, callback: (event: unknown) => void) {
    this.events.set(name, callback);
  }
  removeEventListener() {}
  contains(other: unknown): boolean {
    if (other === this) return true;
    return this.children.some((child) => child.contains(other));
  }
}

function setupDom(workspaceId = "ws_1") {
  const deck = new FakeNode();
  deck.setAttribute("data-testid", `workspace-deck-entry-srv:${workspaceId}`);
  const row = new FakeNode();
  const pill = new FakeNode();
  pill.setAttribute("data-testid", "composer-import-agent-pill");
  row.appendChild(pill);
  deck.appendChild(row);
  deck.selectorResults.set(PILL_SELECTOR, [pill]);

  const body = new FakeNode();
  body.selectorResults.set(PILL_SELECTOR, [pill]);
  body.selectorResults.set('[data-testid^="workspace-deck-entry-"]', [deck]);

  const docListeners = new Map<string, (event: unknown) => void>();
  const doc = {
    body,
    hidden: false,
    createElement: () => new FakeNode(),
    createElementNS: () => new FakeNode(),
    addEventListener: vi.fn((name: string, cb: (event: unknown) => void) => {
      docListeners.set(name, cb);
    }),
    removeEventListener: vi.fn((name: string) => {
      docListeners.delete(name);
    }),
  };
  const win = {
    getComputedStyle: () => ({
      display: "flex",
      visibility: "visible",
      backgroundColor: "rgba(0, 0, 0, 0.05)",
      color: "rgb(10, 10, 10)",
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);

  const setWorkspace = (next: string) => {
    deck.setAttribute("data-testid", `workspace-deck-entry-srv:${next}`);
  };
  return { body, deck, row, pill, doc, win, docListeners, setWorkspace };
}

describe("draft-pill-controller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("归属请求失败后等待重试间隔重新发起 claim", async () => {
    setupDom("ws_retry");
    const claim = vi
      .fn<(id: string) => Promise<{ claimed: boolean }>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ claimed: true });
    const host = createDraftPillController({
      claim,
      buildButton: () =>
        createDraftPillButton({
          testId: "test-pill",
          iconPaths: ["M0 0"],
          getColors: () => host.getColors(),
          onClick() {},
        }).element,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(host.getButton()).toBeNull();

    await vi.advanceTimersByTimeAsync(DRAFT_PILL_CLAIM_RETRY_MS - 1);
    expect(claim).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(claim).toHaveBeenCalledTimes(2);
    expect(host.getButton()).not.toBeNull();
    host.dispose();
  });

  it("归属缓存超过上限时淘汰最旧工作区", async () => {
    const { setWorkspace } = setupDom("ws_0");
    const claim = vi.fn(async () => ({ claimed: true }));
    const host = createDraftPillController({
      claim,
      buildButton: () => new FakeNode() as unknown as Element,
    });

    for (let i = 0; i <= DRAFT_PILL_MAX_OWNERSHIP_CACHE; i += 1) {
      setWorkspace(`ws_${i}`);
      host.remount();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(claim).toHaveBeenCalledTimes(DRAFT_PILL_MAX_OWNERSHIP_CACHE + 1);

    // 切回已淘汰的 ws_0，应重新发起 claim（同时淘汰 ws_1）。
    setWorkspace("ws_0");
    host.remount();
    await vi.advanceTimersByTimeAsync(0);
    expect(claim).toHaveBeenCalledTimes(DRAFT_PILL_MAX_OWNERSHIP_CACHE + 2);

    // 切回仍在缓存中的 ws_2，不应重复 claim。
    setWorkspace("ws_2");
    host.remount();
    await vi.advanceTimersByTimeAsync(0);
    expect(claim).toHaveBeenCalledTimes(DRAFT_PILL_MAX_OWNERSHIP_CACHE + 2);
    host.dispose();
  });

  it("无 MutationObserver 时降级轮询，并在页面隐藏时暂停", async () => {
    vi.stubGlobal("MutationObserver", undefined);
    const { body, doc, docListeners } = setupDom("ws_poll");
    const querySpy = vi.spyOn(body, "querySelectorAll");
    const host = createDraftPillController({
      claim: async () => ({ claimed: true }),
      buildButton: () => new FakeNode() as unknown as Element,
    });

    await vi.advanceTimersByTimeAsync(0);
    querySpy.mockClear();

    await vi.advanceTimersByTimeAsync(DRAFT_PILL_FALLBACK_POLL_INTERVAL_MS);
    expect(querySpy).toHaveBeenCalled();

    querySpy.mockClear();
    doc.hidden = true;
    docListeners.get("visibilitychange")?.({});
    await vi.advanceTimersByTimeAsync(DRAFT_PILL_FALLBACK_POLL_INTERVAL_MS * 3);
    expect(querySpy).not.toHaveBeenCalled();

    doc.hidden = false;
    docListeners.get("visibilitychange")?.({});
    expect(querySpy).toHaveBeenCalled();

    host.dispose();
    expect(doc.removeEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
  });

  it("忽略 ignoredElements 内部的变更，但在外部移除时防抖重同步", async () => {
    let cb:
      | ((
          records: Array<{ addedNodes?: FakeNode[]; removedNodes?: FakeNode[]; target?: unknown }>,
        ) => void)
      | undefined;
    const disconnect = vi.fn();
    class FakeObserver {
      constructor(callback: NonNullable<typeof cb>) {
        cb = callback;
      }
      observe() {}
      disconnect = disconnect;
    }
    vi.stubGlobal("MutationObserver", FakeObserver);

    const { body, deck } = setupDom("ws_obs");
    const popover = new FakeNode();
    const host = createDraftPillController({
      claim: async () => ({ claimed: true }),
      buildButton: () => new FakeNode() as unknown as Element,
      ignoredElements: () => [popover as unknown as Element],
    });
    await vi.advanceTimersByTimeAsync(0);
    const querySpy = vi.spyOn(body, "querySelectorAll");

    const insidePopover = new FakeNode();
    popover.appendChild(insidePopover);
    cb?.([{ target: popover, removedNodes: [insidePopover] }]);
    await vi.advanceTimersByTimeAsync(DRAFT_PILL_SYNC_DEBOUNCE_MS + 20);
    expect(querySpy).not.toHaveBeenCalled();

    cb?.([{ target: deck, removedNodes: [new FakeNode()] }]);
    await vi.advanceTimersByTimeAsync(DRAFT_PILL_SYNC_DEBOUNCE_MS - 1);
    expect(querySpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(querySpy).toHaveBeenCalled();

    host.dispose();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
