// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MARK,
  findAgentViewport,
  installReplyBranchButtons,
  removeAllReplyBranchButtons,
  resolveReplyAnchor,
} from "./dom";
import { createReplyBranch } from ".";

vi.mock("react-native", () => ({ Platform: { OS: "web" }, View: () => null }));

const FOOTER = (extra = "") => `
  <div data-testid="turn-footer">
    <div class="actions">
      <div class="copy-slot"></div>
      <div class="fork-slot">
        <div class="fork-trigger" data-testid="assistant-fork-menu-trigger">
          <svg width="14" height="14" stroke="#888"></svg>
        </div>
      </div>
      ${extra}
    </div>
  </div>`;

function mountChat() {
  document.body.innerHTML = `
    <div id="pane">
      <div data-testid="agent-chat-scroll" id="viewport">
        <div data-history-row-id="u1"><div data-testid="user-message">问一</div></div>
        <div data-history-row-id="m1">
          <div data-testid="assistant-message">答一</div>
          ${FOOTER()}
        </div>
        <div data-history-row-id="u2">
          ${FOOTER()}
          <div data-testid="user-message">问二</div>
        </div>
        <div data-history-row-id="m2"><div data-testid="assistant-message">答二</div></div>
        <div id="aux">${FOOTER()}</div>
        <div id="running">${FOOTER('<div data-testid="turn-working-indicator"></div>')}</div>
      </div>
      <div id="composer"><div id="anchor"></div></div>
    </div>`;
  return document.getElementById("viewport")!;
}

const footers = () => Array.from(document.querySelectorAll('[data-testid="turn-footer"]'));
const triggers = () => document.querySelectorAll('[data-testid="toolkit-reply-branch-trigger"]');
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
});

afterEach(() => {
  removeAllReplyBranchButtons();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("A2 DOM 定位", () => {
  it("从输入框锚点找到同一面板的时间线视口，分屏多视口时放弃", () => {
    const viewport = mountChat();
    expect(findAgentViewport(document.getElementById("anchor"))).toBe(viewport);
    document
      .getElementById("pane")!
      .insertAdjacentHTML("beforeend", '<div data-testid="agent-chat-scroll"></div>');
    expect(findAgentViewport(document.getElementById("anchor"))).toBeUndefined();
  });

  it("行内底栏取本行之前的回复；底栏在下一行开头时取上一行；底部辅助区取最后一条回复", () => {
    const viewport = mountChat() as never;
    const [inRow, nextRow, aux] = footers() as never[];
    expect(resolveReplyAnchor(inRow!, viewport)).toEqual({ rowId: "m1", text: "答一" });
    expect(resolveReplyAnchor(nextRow!, viewport)).toEqual({ rowId: "m1", text: "答一" });
    expect(resolveReplyAnchor(aux!, viewport)).toEqual({ rowId: "m2", text: "答二" });
  });
});

describe("A2 按钮注入", () => {
  const options = (onBranch = vi.fn(async () => {})) => ({
    label: "Fork对话",
    unresolved: "无法定位",
    errorColor: "red",
    onBranch,
    describeError: (error: unknown) => (error as Error).message,
  });

  it("只在已完成轮次的原生分叉按钮后注入，点击时传入对应回复", async () => {
    const viewport = mountChat();
    const onBranch = vi.fn(async () => {});
    installReplyBranchButtons(viewport as never, options(onBranch));
    expect(triggers()).toHaveLength(3);
    const first = triggers()[0] as HTMLElement;
    expect(first.parentElement!.previousElementSibling!.className).toBe("fork-slot");
    expect(first.parentElement!.className).toBe("fork-slot");
    expect(first.className).toBe("fork-trigger");
    expect(first.getAttribute("data-pb-tip")).toBe("Fork对话");
    expect(first.getAttribute("data-pb-tip-side")).toBe("top");
    expect(first.hasAttribute("title")).toBe(false);
    expect(document.querySelector("#running [" + MARK + "]")).toBeNull();
    first.click();
    await flush();
    expect(onBranch).toHaveBeenCalledWith({ rowId: "m1", text: "答一" });
  });

  it("失败时在按钮旁显示错误", async () => {
    const viewport = mountChat();
    installReplyBranchButtons(
      viewport as never,
      options(vi.fn(async () => Promise.reject(new Error("找不到这条回复")))),
    );
    (triggers()[2] as HTMLElement).click();
    await flush();
    const note = document.querySelector('[data-toolkit-reply-branch-error="true"]');
    expect(note?.textContent).toBe("找不到这条回复");
  });

  it("新挂载的轮次会被补齐，同一视口重复安装不重复注入", async () => {
    const viewport = mountChat();
    const first = installReplyBranchButtons(viewport as never, options());
    const second = installReplyBranchButtons(viewport as never, options());
    expect(triggers()).toHaveLength(3);
    viewport.insertAdjacentHTML(
      "beforeend",
      `<div data-history-row-id="m3"><div data-testid="assistant-message">答三</div>${FOOTER()}</div>`,
    );
    await flush();
    expect(triggers()).toHaveLength(4);
    first();
    expect(triggers()).toHaveLength(4);
    second();
    await flush();
    expect(document.querySelectorAll(`[${MARK}]`)).toHaveLength(0);
  });
});

describe("createReplyBranch 开关", () => {
  it("开启时注册一个不可见锚点，关闭与卸载时撤销并清空注入", async () => {
    const viewport = mountChat();
    const remove = vi.fn();
    const addComposerPillItem = vi.fn(() => remove);
    const domain = createReplyBranch({ addComposerPillItem } as never);
    domain.setEnabled(true);
    domain.setEnabled(true);
    expect(addComposerPillItem).toHaveBeenCalledOnce();
    expect(addComposerPillItem).toHaveBeenCalledWith(
      expect.objectContaining({ id: "branch-chat-reply-anchor" }),
    );
    installReplyBranchButtons(viewport as never, {
      label: "x",
      unresolved: "x",
      errorColor: "red",
      onBranch: async () => {},
      describeError: () => "x",
    });
    domain.setEnabled(false);
    await flush();
    expect(remove).toHaveBeenCalledOnce();
    expect(document.querySelectorAll(`[${MARK}]`)).toHaveLength(0);
    domain.setEnabled(true);
    expect(addComposerPillItem).toHaveBeenCalledTimes(2);
    await domain.dispose();
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("宿主不支持 composer pill item 时什么也不做", () => {
    const domain = createReplyBranch({} as never);
    expect(() => domain.setEnabled(true)).not.toThrow();
  });
});
