// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MARK,
  findAgentViewport,
  installReplyBranchButtons,
  removeAllReplyBranchButtons,
  resolveReplyAnchor,
  updateReplyBranchOptions,
} from "./dom";
import { createReplyBranch, describeError } from ".";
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

  it("创建期间选中项显示已等待的秒数，结束后停止计时", async () => {
    vi.useFakeTimers();
    try {
      const viewport = mountChat();
      let finish!: () => void;
      const onBranch = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
      const progress = vi.fn((seconds: number) => `创建中 ${seconds}`);
      installReplyBranchButtons(viewport as never, { ...options(onBranch), progress });
      (triggers()[0] as HTMLElement).click();
      item("new-tab").click();
      expect(item("new-tab").textContent).toBe("创建中 0");
      expect(item("new-workspace").textContent).toBe("分叉到新工作区");
      await vi.advanceTimersByTimeAsync(2_000);
      expect(item("new-tab").textContent).toBe("创建中 2");
      finish();
      await vi.advanceTimersByTimeAsync(10);
      expect(menu()).toBeNull();
      const calls = progress.mock.calls.length;
      await vi.advanceTimersByTimeAsync(3_000);
      expect(progress).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it("会话运行中只隐藏正在输出的一轮，前面已完成轮次保持可见，结束后再补上", async () => {
    const viewport = mountChat({ running: true });
    installReplyBranchButtons(viewport as never, options());
    // 历史行内的两个完成底栏保留；底部辅助区与运行中的底栏不放。
    expect(triggers()).toHaveLength(2);
    expect(document.querySelector(`#aux [${MARK}]`)).toBeNull();
    expect(document.querySelector(`#running [${MARK}]`)).toBeNull();
    document.getElementById("running")!.remove();
    await flush();
    expect(triggers()).toHaveLength(3);
    (triggers()[2] as HTMLElement).click();
    viewport.insertAdjacentHTML(
      "beforeend",
      `<div id="running">${FOOTER('<div data-testid="turn-working-indicator"></div>')}</div>`,
    );
    await flush();
    expect(triggers()).toHaveLength(2);
    expect(menu()).toBeNull();
  });

  it("已注入的底栏转为运行中时移除其按钮，其他轮次不受影响", async () => {
    const viewport = mountChat();
    installReplyBranchButtons(viewport as never, options());
    expect(triggers()).toHaveLength(3);
    document
      .querySelector("#aux .actions")!
      .insertAdjacentHTML("beforeend", '<div data-testid="turn-working-indicator"></div>');
    await flush();
    expect(triggers()).toHaveLength(2);
    expect(document.querySelector(`#aux [${MARK}]`)).toBeNull();
  });

  it("回答结束、完成底栏挂载时在绘制前同步补上（与复制按钮同一帧）", async () => {
    const viewport = mountChat({ running: true });
    installReplyBranchButtons(viewport as never, options());
    document.getElementById("running")!.remove();
    // 只等一个微任务（MutationObserver 回调），不等动画帧。
    await Promise.resolve();
    expect(triggers()).toHaveLength(3);
  });

  it("会话目录仍报告运行时：最新一轮的完成底栏已出现则以 DOM 为准，否则只保留历史行内的按钮", () => {
    const viewport = mountChat();
    const release = installReplyBranchButtons(viewport as never, {
      ...options(),
      sessionBusy: true,
    });
    expect(triggers()).toHaveLength(3);
    release();
    document.getElementById("aux")!.remove();
    installReplyBranchButtons(viewport as never, { ...options(), sessionBusy: true });
    expect(triggers()).toHaveLength(2);
  });

  it("启用期间隐藏运行中底栏里的原生分叉按钮，全部卸载后恢复", () => {
    const viewport = mountChat({ running: true });
    const style = () => document.querySelector(`style[${MARK}="in-flight-fork-style"]`);
    const release = installReplyBranchButtons(viewport as never, options());
    expect(style()?.textContent).toContain('[data-testid="turn-working-indicator"]');
    expect(style()?.textContent).toContain(':has(> [data-testid="assistant-fork-menu-trigger"])');
    release();
    expect(style()).toBeNull();
    installReplyBranchButtons(viewport as never, options());
    removeAllReplyBranchButtons();
    expect(style()).toBeNull();
  });

  it("就地更新选项：进行中的分支菜单保持打开，运行状态按新值重新扫描", async () => {
    const viewport = mountChat();
    let finish!: () => void;
    const onBranch = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    installReplyBranchButtons(viewport as never, options(onBranch));
    (triggers()[2] as HTMLElement).click();
    item("new-tab").click();
    expect(onBranch).toHaveBeenCalledOnce();
    // 新一轮开始运行、语言切换：都不得打断进行中的请求。
    viewport.insertAdjacentHTML(
      "beforeend",
      `<div id="running">${FOOTER('<div data-testid="turn-working-indicator"></div>')}</div>`,
    );
    updateReplyBranchOptions(viewport as never, {
      ...options(onBranch),
      label: "Fork chat",
      sessionBusy: true,
    });
    await flush();
    expect(menu()).not.toBeNull();
    expect(item("new-tab").getAttribute("aria-busy")).toBe("true");
    finish();
    await flush();
    expect(menu()).toBeNull();
    // 请求结束后补做底部辅助区的运行态隐藏，历史行内的按钮保留；结束后再补上，并使用新文案。
    expect(triggers()).toHaveLength(2);
    document.getElementById("running")!.remove();
    updateReplyBranchOptions(viewport as never, { ...options(onBranch), label: "Fork chat" });
    await flush();
    expect(triggers()).toHaveLength(3);
    expect((triggers()[0] as HTMLElement).getAttribute("aria-label")).toBe("Fork chat");
  });

  it("就地更新选项：仅运行状态或回调变化时不关闭已打开的菜单，外观变化时关闭并改用新文案", () => {
    const viewport = mountChat();
    installReplyBranchButtons(viewport as never, options());
    const first = triggers()[0] as HTMLElement;
    first.click();
    updateReplyBranchOptions(viewport as never, { ...options(), sessionBusy: false });
    expect(menu()).not.toBeNull();
    updateReplyBranchOptions(viewport as never, {
      ...options(),
      menu: { tab: "Fork in a new tab", workspace: "Fork in a new workspace" },
    });
    expect(menu()).toBeNull();
    first.click();
    expect(item("new-tab").textContent).toBe("Fork in a new tab");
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

describe("describeError", () => {
  it("去掉 Paseo 的 RPC 包装，附上原因；Provider 没返回模型时给出可读解释", () => {
    const wrap = (message: string) =>
      new Error(`Request failed: ${message} requestType=plugin.rpc code=plugin_rpc_failed`);
    expect(describeError(wrap("创建分支对话失败，请重试"))).toBe("创建分支对话失败，请重试");
    expect(describeError(wrap("创建分支对话失败，请重试\nUnknown provider"))).toBe(
      "创建分支对话失败，请重试（原因：Unknown provider）",
    );
    expect(
      describeError(
        wrap("创建分支对话失败，请重试\nACP session does not expose model configuration"),
      ),
    ).toBe(
      "创建分支对话失败，请重试（原因：Provider 启动时没有返回可用模型，通常是账号或网络暂时不可用）",
    );
    expect(describeError("boom")).toBe("创建分支对话失败，请重试");
  });
});
