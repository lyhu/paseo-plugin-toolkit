import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  claimDraftPredictionWorkspace,
  requestDraftPrediction,
} from "../../shared/composer-prediction/contracts";
import { COMPOSER_INPUT_SELECTOR } from "../platform/host-page/composer-input";
import { createDraftPredictionButton } from "./draft-button";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));

const PILL_SELECTOR = '[data-testid="composer-import-agent-pill"]';
const QUICK_SELECTOR = '[data-testid="toolkit-quick-questions-pill"]';
const BUTTON = "toolkit-draft-prediction-pill";

class FakeNode {
  nodeType = 1;
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: FakeNode[] = [];
  parentElement: FakeNode | null = null;
  textContent = "";
  isConnected = true;
  focused = false;
  dispatched: Array<{ type: string; key?: string }> = [];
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
  removeAttribute(name: string) {
    this.attributes.delete(name);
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
      this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
      this.parentElement = null;
    }
  }
  closest(selector: string) {
    let node = this.parentElement;
    while (node) {
      const testId = node.getAttribute("data-testid") ?? "";
      if (selector.startsWith('[data-testid^="workspace-deck-entry-"]')) {
        if (testId.startsWith("workspace-deck-entry-")) return node;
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
  focus() {
    this.focused = true;
  }
  setSelectionRange() {}
  dispatchEvent(event: { type: string; key?: string }) {
    this.dispatched.push(event);
    return true;
  }
}

const textareaValues = new WeakMap<object, string>();

class FakeTextArea extends FakeNode {
  get value() {
    return textareaValues.get(this) ?? "";
  }
  set value(next: string) {
    textareaValues.set(this, next);
  }
}

class FakeEvent {
  type: string;
  bubbles?: boolean;
  constructor(type: string, options?: { bubbles?: boolean }) {
    this.type = type;
    this.bubbles = options?.bubbles;
  }
  preventDefault() {}
  stopPropagation() {}
}

class FakeKeyboardEvent extends FakeEvent {
  key?: string;
  code?: string;
  isComposing = false;
  constructor(
    type: string,
    options?: { key?: string; code?: string; bubbles?: boolean; cancelable?: boolean },
  ) {
    super(type, options);
    this.key = options?.key;
    this.code = options?.code;
  }
}

function click(node: FakeNode) {
  node.events.get("click")?.({ preventDefault() {}, stopPropagation() {} });
}

type DraftResult = { status: string; text?: string };
let disposers: Array<() => void> = [];

function setup(options: { owns?: boolean; quick?: boolean; results?: DraftResult[] } = {}) {
  const deck = new FakeNode();
  deck.setAttribute("data-testid", "workspace-deck-entry-srv_owner:ws_1");
  const row = new FakeNode();
  const pill = new FakeNode();
  pill.setAttribute("data-testid", "composer-import-agent-pill");
  const composer = new FakeTextArea();
  composer.setAttribute("data-composer-input", "true");
  row.appendChild(pill);
  if (options.quick) {
    const quick = new FakeNode();
    quick.setAttribute("data-testid", "toolkit-quick-questions-pill");
    row.appendChild(quick);
    row.selectorResults.set(QUICK_SELECTOR, [quick]);
  }
  row.appendChild(composer);
  deck.appendChild(row);
  deck.selectorResults.set(PILL_SELECTOR, [pill]);
  row.selectorResults.set(COMPOSER_INPUT_SELECTOR, [composer]);
  const body = new FakeNode();
  body.selectorResults.set(PILL_SELECTOR, [pill]);
  body.selectorResults.set('[data-testid^="workspace-deck-entry-"]', [deck]);
  vi.stubGlobal("document", {
    body,
    createElement: () => new FakeNode(),
    createElementNS: () => new FakeNode(),
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("window", {
    HTMLTextAreaElement: FakeTextArea,
    Event: FakeEvent,
    KeyboardEvent: FakeKeyboardEvent,
    getComputedStyle: () => ({
      display: "flex",
      visibility: "visible",
      backgroundColor: "rgba(0, 0, 0, 0.05)",
      color: "white",
    }),
    addEventListener() {},
    removeEventListener() {},
  });
  const results = [...(options.results ?? [{ status: "generated", text: "跑一下单测" }])];
  const rpc = vi.fn(async (contract: unknown, input: unknown) => {
    if (contract === claimDraftPredictionWorkspace) return { claimed: options.owns ?? true };
    if (contract === requestDraftPrediction) {
      expect(input).toEqual({ workspaceId: "ws_1" });
      return results.shift() ?? { status: "abstained" };
    }
    throw new Error("unexpected RPC");
  });
  disposers.push(createDraftPredictionButton({ rpc } as unknown as PluginClientContext));
  return { row, composer, rpc };
}

function button(row: FakeNode) {
  return row.children.find((child) => child.getAttribute("data-testid") === BUTTON);
}

function labelOf(node: FakeNode) {
  return node.getAttribute("aria-label");
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const dispose of disposers) dispose();
  disposers = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("在拥有工作区的 Host 上挂载到「快捷提问」之后", async () => {
  const { row } = setup({ quick: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(row.children.slice(0, 3).map((child) => child.getAttribute("data-testid"))).toEqual([
    "composer-import-agent-pill",
    "toolkit-quick-questions-pill",
    BUTTON,
  ]);
  expect(labelOf(button(row)!)).toBe("意图预判");
});

it("不拥有工作区的 Host 不挂载", async () => {
  const { row } = setup({ owns: false });
  await vi.advanceTimersByTimeAsync(0);
  expect(button(row)).toBeUndefined();
});

it("草稿为空时把预判结果写入草稿，不发送", async () => {
  const { row, composer } = setup();
  await vi.advanceTimersByTimeAsync(0);
  click(button(row)!);
  await vi.advanceTimersByTimeAsync(0);
  expect(composer.value).toBe("跑一下单测");
  expect(composer.dispatched.some((event) => event.type === "keydown")).toBe(false);
  expect(labelOf(button(row)!)).toBe("意图预判");
});

it("已有草稿时先提示，再次点击才替换且不重复请求", async () => {
  const { row, composer, rpc } = setup();
  composer.value = "我自己的草稿";
  await vi.advanceTimersByTimeAsync(0);
  click(button(row)!);
  await vi.advanceTimersByTimeAsync(0);
  expect(composer.value).toBe("我自己的草稿");
  expect(labelOf(button(row)!)).toBe("已有草稿，再次点击替换");
  click(button(row)!);
  await vi.advanceTimersByTimeAsync(0);
  expect(composer.value).toBe("跑一下单测");
  expect(rpc.mock.calls.filter(([contract]) => contract === requestDraftPrediction)).toHaveLength(
    1,
  );
});

it("未生成时短暂提示原因后恢复文案", async () => {
  const { row, composer } = setup({ results: [{ status: "no-context" }] });
  await vi.advanceTimersByTimeAsync(0);
  click(button(row)!);
  await vi.advanceTimersByTimeAsync(0);
  expect(labelOf(button(row)!)).toBe("暂无可预判内容");
  expect(composer.value).toBe("");
  await vi.advanceTimersByTimeAsync(2_500);
  expect(labelOf(button(row)!)).toBe("意图预判");
});
