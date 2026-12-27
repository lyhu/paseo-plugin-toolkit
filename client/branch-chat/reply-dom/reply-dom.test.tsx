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
import { encodeWorkspaceSegment, workspaceAgentRoute } from "./navigate";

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

function mountChat({ running = false } = {}) {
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
        ${running ? `<div id="running">${FOOTER('<div data-testid="turn-working-indicator"></div>')}</div>` : ""}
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
  const options = (onBranch = vi.fn(async (..._args: unknown[]) => {})) => ({
    label: "Fork对话",
    menu: { tab: "分叉到新标签页", workspace: "分叉到新工作区" },
    colors: { surface: "#111", border: "#222", foreground: "#eee", hover: "#333" },
    fontSize: 13,
    unresolved: "无法定位",
    errorColor: "red",
    onBranch,
    describeError: (error: unknown) => (error as Error).message,
  });
  const menu = () => document.querySelector('[data-testid="toolkit-reply-branch-menu"]');
  const item = (target: "new-tab" | "new-workspace") =>
    document.querySelector(`[data-testid="toolkit-reply-branch-${target}"]`) as HTMLElement;

  it("只在已完成轮次的原生分叉按钮后注入，点按弹出两项菜单，选中后传入对应回复与目标", async () => {
    const viewport = mountChat();
    const onBranch = vi.fn(async (..._args: unknown[]) => {});
    installReplyBranchButtons(viewport as never, options(onBranch));
    expect(triggers()).toHaveLength(3);
    const first = triggers()[0] as HTMLElement;
    expect(first.parentElement!.previousElementSibling!.className).toBe("fork-slot");
    expect(first.parentElement!.className).toBe("fork-slot");
    expect(first.className).toBe("fork-trigger");
    expect(first.getAttribute("data-pb-tip")).toBe("Fork对话");
    expect(first.getAttribute("data-pb-tip-side")).toBe("top");
    expect(first.getAttribute("aria-haspopup")).toBe("menu");
    expect(first.hasAttribute("title")).toBe(false);
    first.click();
    expect(onBranch).not.toHaveBeenCalled();
    expect(menu()?.parentElement).toBe(document.body);
    expect(menu()?.getAttribute(MARK)).toBe("menu");
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(item("new-tab").textContent).toBe("分叉到新标签页");
    expect(item("new-workspace").textContent).toBe("分叉到新工作区");
    item("new-workspace").click();
    await flush();
    expect(onBranch).toHaveBeenCalledWith({ rowId: "m1", text: "答一" }, "workspace");
    expect(menu()).toBeNull();
    expect(first.getAttribute("aria-expanded")).toBe("false");
  });

  it("再次点按、点击外部或按 Escape 时关闭菜单，键盘可打开并选择", async () => {
    const viewport = mountChat();
    const onBranch = vi.fn(async (..._args: unknown[]) => {});
    installReplyBranchButtons(viewport as never, options(onBranch));
    const first = triggers()[0] as HTMLElement;
    first.click();
    first.click();
    expect(menu()).toBeNull();
    first.click();
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(menu()).toBeNull();
    first.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(document.activeElement).toBe(item("new-tab"));
    menu()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(menu()).toBeNull();
    first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    menu()!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(item("new-workspace"));
    menu()!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    menu()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flush();
    expect(onBranch).toHaveBeenCalledWith({ rowId: "m1", text: "答一" }, "tab");
  });

  it("失败时关闭菜单并在按钮旁显示错误", async () => {
    const viewport = mountChat();
    installReplyBranchButtons(
      viewport as never,
      options(vi.fn(async () => Promise.reject(new Error("找不到这条回复")))),
    );
    (triggers()[2] as HTMLElement).click();
    item("new-tab").click();
    await flush();
    expect(menu()).toBeNull();
    const note = document.querySelector('[data-toolkit-reply-branch-error="true"]');
    expect(note?.textContent).toBe("找不到这条回复");
  });

  it("会话运行中不显示任何按钮，结束后再补上", async () => {
    const viewport = mountChat({ running: true });
    installReplyBranchButtons(viewport as never, options());
    expect(triggers()).toHaveLength(0);
    document.getElementById("running")!.remove();
    await flush();
    expect(triggers()).toHaveLength(3);
    (triggers()[0] as HTMLElement).click();
    viewport.insertAdjacentHTML(
      "beforeend",
      `<div id="running">${FOOTER('<div data-testid="turn-working-indicator"></div>')}</div>`,
    );
    await flush();
    expect(triggers()).toHaveLength(0);
    expect(menu()).toBeNull();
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

describe("分叉到新工作区的跳转地址", () => {
  it("与 Paseo 工作区路由一致，带上打开会话的意图", () => {
    expect(encodeWorkspaceSegment("wks_0123456789abcdef")).toBe("wks_0123456789abcdef");
    expect(encodeWorkspaceSegment("/repo/a")).toBe("b64_L3JlcG8vYQ");
    expect(workspaceAgentRoute({ serverId: "local", workspaceId: "wks_1", agentId: "a-1" })).toBe(
      "/h/local/workspace/wks_1?open=agent%3Aa-1",
    );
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
      menu: { tab: "x", workspace: "x" },
      colors: { surface: "x", border: "x", foreground: "x", hover: "x" },
      fontSize: 13,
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
