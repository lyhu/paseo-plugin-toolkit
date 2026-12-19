// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
// @ts-expect-error @types/react-dom is not installed in this repo
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { NavigationView } from "./navigation-view";
import { navigationFixture } from "./navigation-fixture";
import { clearNavigationMemoryContext } from "./navigation-device";

const miniAgentRef = { hostId: "b", id: "1", title: "验证发布包" };
const aWsRef = { hostId: "a", id: "w1" };
const bWsRef = { hostId: "b", id: "w1" };
const bEmptyProjectRef = { hostId: "b", id: "empty" };

const { sample } = navigationFixture();

const mockCopyText = vi.hoisted(() => vi.fn(async (_text: string) => undefined));
vi.mock("@getpaseo/plugin/client/ui", () => ({ Icon: () => null, copyText: mockCopyText }));
vi.mock("react-native", async () => {
  const React = await import("react");
  const Pressable = ({
    children,
    onPress,
    onContextMenu,
    onLongPress,
    disabled,
    accessibilityLabel,
  }: any) =>
    React.createElement(
      "button",
      {
        type: "button",
        disabled,
        "aria-label": accessibilityLabel,
        onClick: disabled ? undefined : onPress,
        onContextMenu,
        "data-has-long-press": onLongPress ? "true" : undefined,
      },
      children,
    );
  const View = React.forwardRef(
    ({ children, testID, onPointerEnter, onPointerLeave, onFocus, onBlur }: any, ref: any) =>
      React.createElement(
        "div",
        { ref, "data-testid": testID, onPointerEnter, onPointerLeave, onFocus, onBlur },
        children,
      ),
  );
  const ScrollView = ({ children }: any) => React.createElement("div", null, children);
  const Text = ({ children }: any) => React.createElement("span", null, children);
  const Modal = ({ visible, children }: any) =>
    visible ? React.createElement("div", { "data-modal": "true" }, children) : null;
  const TextInput = React.forwardRef(({ value, onChangeText, accessibilityLabel }: any, ref: any) =>
    React.createElement("input", {
      ref,
      "aria-label": accessibilityLabel,
      value: value ?? "",
      onChange: (e: any) => onChangeText?.(e.target.value),
    }),
  );
  return {
    Platform: { OS: "web" },
    Pressable,
    View,
    ScrollView,
    Text,
    TextInput,
    Modal,
    useWindowDimensions: () => ({ width: 1280, height: 800 }),
  };
});

vi.mock("@getpaseo/plugin/client", () => ({
  useProjects: () => [bEmptyProjectRef],
  useWorkspaces: () => [aWsRef, bWsRef],
  useAgents: () => [miniAgentRef],
  getPaseoClient: (hostId: string) => ({
    agents: {
      list: async () => ({
        subscription: {
          release: vi.fn(),
          subscribe(observer: any) {
            const entries = sample.agents
              .filter((a) => a.hostId === hostId)
              .map((agent) => ({ agent }));
            observer.snapshot({ entries, pageInfo: { nextCursor: null } });
          },
        },
      }),
    },
  }),
}));

vi.mock("./device", () => ({
  readDevicePreference: () => null,
  writeDevicePreference: vi.fn(),
}));

const theme = {
  colors: {
    surface0: "#000",
    surface1: "#111",
    surface2: "#222",
    foreground: "#fff",
    foregroundMuted: "#999",
    border: "#333",
    accent: "#09f",
  },
} as any;

describe("NavigationView", () => {
  async function renderView(pinnedWorkspaces: string[] = [], extraPrefs: object = {}) {
    clearNavigationMemoryContext();
    const { snapshot, projects, prefs } = navigationFixture();
    const navigation = {
      openProject: vi.fn(),
      openWorkspace: vi.fn(),
      openAgent: vi.fn(),
    };
    const client = {
      openScreen: vi.fn(),
      rpc: vi.fn(async () => ({ renamed: true, archived: true, deleted: true })),
    } as any;
    const model = {
      hosts: snapshot.hosts.map((h) => ({ id: h.serverId, name: h.label, status: h.status })),
      projects,
      nativeProjects: projects,
      workspaces: [],
      sessions: [],
      preferences: { ...prefs, ...extraPrefs, pinnedWorkspaces },
      memories: [],
      skills: [],
      plans: [],
      loading: false,
      editable: true,
      ai: { initialized: false, serverId: "a" },
      refresh: vi.fn(),
      savePreferences: vi.fn(),
      search: vi.fn(),
      setAIReference: vi.fn(),
      saveMemory: vi.fn(),
      removeMemory: vi.fn(),
      toggleSkill: vi.fn(),
      saveSkill: vi.fn(),
      executePlan: vi.fn(),
      cancelPlan: vi.fn(),
    } as any;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <NavigationView
          configurationHost="a"
          model={model}
          snapshot={snapshot}
          client={client}
          theme={theme}
          navigation={navigation as any}
          active={{ workspace: aWsRef as any, agent: null }}
          layout={{ compact: false, platform: "web" }}
          dismiss={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const clickButton = async (label: string) => {
      const btn = container.querySelector(
        `button[aria-label="${label}"]`,
      ) as HTMLButtonElement | null;
      expect(btn, `Expected button "${label}"`).not.toBeNull();
      await act(async () => {
        btn!.click();
      });
    };

    const search = async (text: string) => {
      const input = container.querySelector("input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          text,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const dispose = async () => {
      await act(async () => root.unmount());
      container.remove();
    };
    return { container, clickButton, navigation, search, dispose, client, model };
  }

  const projectKey = JSON.stringify(["project", "linked", "repo-tom"]);

  it("项目悬停和右键均可置顶整个关联项目，菜单不含归档", async () => {
    const { container, clickButton, model, dispose } = await renderView(['["a","w1"]']);
    const target = container.querySelector('button[aria-label="tom-product"]')!;
    expect(target.getAttribute("data-has-long-press")).toBe("true");
    expect(container.textContent).not.toContain("置顶项目");
    await act(async () => {
      target.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    });
    await clickButton("置顶项目");
    expect(model.savePreferences).toHaveBeenCalledWith({
      pinnedWorkspaces: [projectKey, '["a","w1"]'],
    });
    await act(async () => {
      target.dispatchEvent(new MouseEvent("pointerout", { bubbles: true }));
      target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector("[data-modal]")?.textContent).toContain("置顶项目");
    expect(container.querySelector("[data-modal]")?.textContent).toContain("重命名项目");
    expect(container.querySelector("[data-modal]")?.textContent).toContain("移除项目");
    expect(container.querySelector("[data-modal]")?.textContent).not.toContain("归档");
    await clickButton("置顶项目");
    expect(model.savePreferences).toHaveBeenCalledTimes(2);
    await dispose();
  });

  it("项目与工作区混排，展开只包含关联主机，取消置顶不影响独立工作区", async () => {
    const ws = '["a","w1"]';
    const { container, clickButton, model, search, dispose } = await renderView([projectKey, ws]);
    const rows = () => container.querySelectorAll('[data-testid^="pin-row-"]');
    expect(rows()).toHaveLength(2);
    expect(rows()[0].textContent).not.toContain("release");
    await clickButton("tom-product");
    expect(rows()[0].textContent).toMatch(/api\/main.*web\/main.*release/);
    expect(rows()[0].textContent).not.toContain("docs");
    await act(async () => {
      rows()[0].dispatchEvent(new Event("dragstart", { bubbles: true }));
      rows()[1].dispatchEvent(new MouseEvent("drop", { bubbles: true, clientY: 1 }));
    });
    expect(model.savePreferences).toHaveBeenCalledWith({ pinnedWorkspaces: [ws, projectKey] });
    await clickButton("取消置顶项目");
    expect(model.savePreferences).toHaveBeenLastCalledWith({ pinnedWorkspaces: [ws] });
    for (const mode of ["Host", "名称", "分组"]) {
      await clickButton(mode);
      expect(rows()).toHaveLength(2);
      expect(rows()[0].textContent).toContain("web/main");
      await search("release");
      expect(rows()).toHaveLength(1);
      expect(rows()[0].textContent).toContain("release");
      expect(rows()[0].textContent).not.toContain("api/main");
      await search("");
    }
    await search("docs");
    expect(rows()).toHaveLength(0);
    await dispose();
  });

  it("四种视图共享置顶顺序，搜索去重并保留原位置", async () => {
    const { container, clickButton, search, dispose, navigation } = await renderView([
      '["b","w1"]',
      '["a","w1"]',
      '["a","w2"]',
    ]);
    const section = () => container.querySelector('button[aria-label="已置顶"]')?.parentElement;
    for (const mode of ["项目", "Host", "名称", "分组"]) {
      await clickButton(mode);
      const text = section()!.textContent!;
      expect(text).toMatch(/release.*api\/main.*web\/main/);
      expect(
        container.querySelectorAll('button[aria-label="main (api/main) · 170"]').length,
      ).toBeGreaterThan(1);
    }
    await clickButton("main (api/main) · 170");
    expect(navigation.openWorkspace).toHaveBeenCalledWith(aWsRef);
    await clickButton("已置顶");
    expect(section()?.textContent).not.toContain("release");
    await search("web/main");
    expect(section()?.textContent).toContain("web/main");
    expect(section()?.textContent).not.toContain("api/main");
    expect(container.textContent).toContain("1 项结果");
    await search("blank");
    expect(section()).toBeUndefined();
    await dispose();
  });

  it("拖拽置顶工作区时保留离线未解析的记录", async () => {
    const pins = ['["a","w1"]', '["offline","missing"]', '["b","w1"]'];
    const { container, model, dispose } = await renderView(pins);
    const rows = container.querySelectorAll('[data-testid^="pin-row-"]');
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute("draggable")).toBe("true");
    await act(async () => {
      rows[1].dispatchEvent(new Event("dragstart", { bubbles: true }));
      rows[0].dispatchEvent(new MouseEvent("drop", { bubbles: true, clientY: -1 }));
    });
    expect(model.savePreferences).toHaveBeenCalledWith({
      pinnedWorkspaces: [pins[2], pins[0], pins[1]],
    });
    await dispose();
  });

  it("keeps matching ancestors in every mode and restores collapsed branches after search", async () => {
    const { container, clickButton, search, dispose } = await renderView();
    const branch = (name: string) =>
      container
        .querySelector(`button[aria-label="${name}"]`)
        ?.closest('[data-testid^="nav-branch-"]');
    await clickButton("tom-product");
    expect(container.textContent).not.toContain("release");
    await search("验证发布包");
    expect(branch("tom-product")?.textContent).toContain("release");
    expect(branch("tom-product")?.textContent).toContain("验证发布包");
    expect(container.textContent).not.toContain("构建前端");
    await search("");
    expect(container.textContent).not.toContain("release");
    await search("web/main");
    expect(branch("tom-product")?.textContent).toContain("web/main");
    expect(container.textContent).not.toContain("api/main");
    await clickButton("Host");
    expect(branch("170")?.textContent).toContain("tom-product");
    expect(branch("170")?.textContent).toContain("web/main");
    expect(branch("mini")).toBeUndefined();
    await clickButton("名称");
    expect(branch("tom-product")?.textContent).toContain("web/main");
    await clickButton("分组");
    expect(branch("产品开发")?.textContent).toContain("web/main");
    expect(branch("产品开发")?.textContent).not.toContain("tom-product");
    expect(branch("维护")?.textContent).toContain("tom-product");
    expect(branch("开发机")).toBeUndefined();
    await search("tom 170");
    expect(branch("产品开发")?.textContent).not.toContain("release");
    expect(container.textContent).toContain("2 项结果");
    await search("blank");
    expect(branch("未分组")?.textContent).toContain("暂无工作区");
    await search("never-matches-anything");
    expect(container.textContent).toContain("没有匹配的结果");
    await dispose();
  });

  it("only shows the matched agent under its workspace and restores the original expansion", async () => {
    const { container, clickButton, search, dispose } = await renderView();
    await search("申请迁移");
    expect(container.textContent).toContain("api/main");
    expect(container.textContent).toContain("申请迁移");
    expect(container.textContent).not.toContain("接口文档");
    expect(container.textContent).not.toContain("web/main");
    expect(container.textContent).not.toContain("暂无工作区");
    await clickButton("清除");
    expect(container.textContent).not.toContain("申请迁移");
    expect(container.textContent).toContain("web/main");
    await dispose();
  });

  it("只为运行中的会话行显示不拦截点击的环绕边框", async () => {
    const { container, clickButton, navigation, dispose } = await renderView();
    await clickButton("运行中 3");
    const rings = container.querySelectorAll<SVGSVGElement>("svg[data-toolkit-running-border]");
    expect(rings).toHaveLength(3);
    for (const ring of rings) {
      expect(ring.closest("button")?.textContent).toMatch(/构建前端|验证发布包|检查路由/);
      expect(ring.getAttribute("aria-hidden")).toBe("true");
      expect(ring.style.pointerEvents).toBe("none");
    }
    await clickButton("验证发布包 · mini · tom-product · release");
    expect(navigation.openAgent).toHaveBeenCalledWith(miniAgentRef);
    await clickButton("待确认 1");
    expect(container.textContent).toContain("申请迁移");
    expect(container.querySelector("svg[data-toolkit-running-border]")).toBeNull();
    await dispose();
  });

  it("filters live running agents, opens exact host-scoped ref, and resets to all projects", async () => {
    const { container, clickButton, navigation, dispose } = await renderView();
    expect(container.textContent).not.toContain("空闲");
    expect(container.querySelector('button[aria-label="docs · ○ 空闲"]')?.textContent).toBe("1");
    expect(container.textContent).not.toContain("idle");
    expect(container.textContent).toContain("待确认 +1");
    await clickButton("运行中 3");
    expect(
      container
        .querySelector('button[aria-label="tom-product"]')
        ?.closest('[data-testid^="nav-branch-"]')?.textContent,
    ).toContain("验证发布包");
    expect(container.textContent).not.toContain("api/main");
    expect(container.textContent).not.toContain("申请迁移");
    await clickButton("定位当前");
    expect(container.textContent).toContain("清除条件并定位");
    await clickButton("清除条件并定位");
    expect(container.textContent).toContain("archive");
    await clickButton("运行中 3");
    await clickButton("Host");
    expect(
      container.querySelector('button[aria-label="mini"]')?.parentElement?.textContent,
    ).toContain("验证发布包");
    await clickButton("验证发布包 · mini · tom-product · release");
    expect(navigation.openAgent).toHaveBeenCalledTimes(1);
    expect(navigation.openAgent.mock.calls[0]![0]).toBe(miniAgentRef);

    await clickButton("全部项目 7");
    expect(container.textContent).toContain("blank");
    expect(container.textContent).toContain("archive");

    // 离线工作区按钮禁用，点击不触发导航
    const offlineBtn = container.querySelector(
      'button[aria-label="backup · lab"]',
    ) as HTMLButtonElement | null;
    expect(offlineBtn?.disabled).toBe(true);

    await dispose();
  });

  it("right-clicks a session to rename it through the session-title RPC", async () => {
    const { container, clickButton, client, dispose } = await renderView();
    await clickButton("release · ▶ 运行中");
    const session = container.querySelector(
      'button[aria-label="验证发布包 · mini · tom-product · release"]',
    ) as HTMLButtonElement | null;
    expect(session).not.toBeNull();

    const contextEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 120,
      clientY: 160,
    });
    await act(async () => {
      session!.dispatchEvent(contextEvent);
    });
    expect(contextEvent.defaultPrevented).toBe(true);

    await act(async () => {
      (container.querySelector('button[aria-label="重命名会话"]') as HTMLButtonElement).click();
    });
    const input = container.querySelector(
      'input[aria-label="会话标题"]',
    ) as HTMLInputElement | null;
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "验证发布包 v2",
      );
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      (container.querySelector('button[aria-label="保存"]') as HTMLButtonElement).click();
      await Promise.resolve();
    });

    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc.mock.calls[0]![0]).toMatchObject({ name: "session-title.rename" });
    expect(client.rpc.mock.calls[0]![1]).toEqual({
      agentId: "1",
      workspaceId: "w1",
      previousTitle: "验证发布包",
      title: "验证发布包 v2",
    });
    expect(container.querySelector('button[aria-label="重命名会话"]')).toBeNull();
    await dispose();
  });

  it("隐藏的项目可在侧栏底部恢复，离线项目的记录可清除", async () => {
    const single = JSON.stringify(["project", "single", '["a","p"]']);
    const orphan = JSON.stringify(["project", "single", '["gone","x"]']);
    const { container, clickButton, model, dispose } = await renderView([], {
      hiddenProjects: [single, orphan],
    });
    const branch = () =>
      [...container.querySelectorAll("[data-testid]")].find(
        (el) => el.getAttribute("data-testid") === "nav-branch-" + projectKey,
      );
    expect(branch()).toBeUndefined();
    await clickButton("已隐藏的项目（2）");
    await clickButton("恢复显示：tom-product");
    expect(model.savePreferences).toHaveBeenLastCalledWith({ hiddenProjects: [orphan] });
    await clickButton("清除记录：暂不可用的项目");
    expect(model.savePreferences).toHaveBeenLastCalledWith({ hiddenProjects: [single] });
    await dispose();
  });

  it("旧分支键的置顶仍匹配项目，取消置顶时清理全部别名", async () => {
    const single = JSON.stringify(["project", "single", '["a","p"]']);
    const ws = '["a","w1"]';
    const { container, model, dispose } = await renderView([single, ws]);
    const pinned = [...container.querySelectorAll("[data-testid]")].find(
      (el) => el.getAttribute("data-testid") === "pin-row-" + projectKey,
    );
    expect(pinned).toBeDefined();
    const unpin = container.querySelector(
      'button[aria-label="取消置顶项目"]',
    ) as HTMLButtonElement | null;
    expect(unpin).not.toBeNull();
    await act(async () => unpin!.click());
    expect(model.savePreferences).toHaveBeenLastCalledWith({ pinnedWorkspaces: [ws] });
    await dispose();
  });

  it("键盘焦点进入工作区行时显示行内操作按钮", async () => {
    const { container, dispose } = await renderView();
    const target = container.querySelector(
      'button[aria-label="main (api/main) · 170"]',
    ) as HTMLButtonElement;
    expect(container.querySelector('button[aria-label="置顶工作区"]')).toBeNull();
    await act(async () => target.focus());
    expect(container.querySelector('button[aria-label="置顶工作区"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="更多：main"]')).not.toBeNull();
    await act(async () => target.blur());
    expect(container.querySelector('button[aria-label="置顶工作区"]')).toBeNull();
    await dispose();
  });

  it("shows workspace actions on hover without opening the workspace", async () => {
    mockCopyText.mockClear();
    const { container, clickButton, model, navigation, dispose } = await renderView();
    const target = container.querySelector('button[aria-label="main (api/main) · 170"]')!;
    expect(container.querySelector('button[aria-label="置顶工作区"]')).toBeNull();
    expect(container.querySelector('button[aria-label="复制路径"]')).toBeNull();
    expect(container.querySelector('button[aria-label="更多：main"]')).toBeNull();
    await act(async () => {
      target.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    });
    expect(container.querySelector('button[aria-label="复制路径"]')).toBeNull();
    await clickButton("置顶工作区");
    expect(model.savePreferences).toHaveBeenCalledWith({
      pinnedWorkspaces: [JSON.stringify(["a", "w1"])],
    });
    await clickButton("归档 workspace");
    expect(container.textContent).toContain("可在归档列表中恢复");
    expect(navigation.openWorkspace).not.toHaveBeenCalled();
    await clickButton("取消");
    await clickButton("更多：main");
    expect(container.querySelector('button[aria-label="重命名 workspace"]')).not.toBeNull();
    await clickButton("复制路径");
    expect(mockCopyText).toHaveBeenCalledWith("/a/tom/api/main");
    expect(navigation.openWorkspace).not.toHaveBeenCalled();
    await act(async () => {
      target.dispatchEvent(new MouseEvent("pointerout", { bubbles: true }));
    });
    expect(container.querySelector('button[aria-label="归档 workspace"]')).toBeNull();
    expect(container.querySelector('button[aria-label="更多：main"]')).toBeNull();
    await dispose();
  });

  it("opens the session menu with generate title from the hover more button", async () => {
    const { container, clickButton, dispose } = await renderView();
    await clickButton("release · ▶ 运行中");
    const sessionRow = container.querySelector(
      'button[aria-label="验证发布包 · mini · tom-product · release"]',
    )!;
    expect(sessionRow).not.toBeNull();
    expect(container.querySelector('button[aria-label="更多：验证发布包"]')).toBeNull();
    await act(async () => {
      sessionRow.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    });
    await clickButton("更多：验证发布包");
    expect(container.querySelector('button[aria-label="重命名会话"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="生成标题"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="归档会话"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="删除会话"]')).not.toBeNull();
    await clickButton("关闭导航操作菜单");
    await act(async () => {
      sessionRow.dispatchEvent(new MouseEvent("pointerout", { bubbles: true }));
    });
    expect(container.querySelector('button[aria-label="更多：验证发布包"]')).toBeNull();
    await dispose();
  });

  it("offers group and workspace actions from right-click", async () => {
    const { container, clickButton, dispose } = await renderView();
    const rightClick = async (label: string) => {
      const target = container.querySelector(`button[aria-label="${label}"]`);
      expect(target).not.toBeNull();
      await act(async () => {
        target!.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: 80,
            clientY: 100,
          }),
        );
      });
    };

    await clickButton("分组");
    await rightClick("产品开发");
    expect(container.querySelector('button[aria-label="重命名分组"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="删除分组"]')).not.toBeNull();
    await clickButton("关闭导航操作菜单");

    await clickButton("项目");
    await rightClick("main (api/main) · 170");
    expect(container.querySelector('button[aria-label="置顶工作区"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="重命名 workspace"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="归档 workspace"]')).not.toBeNull();
    await dispose();
  });

  it("空项目占位行支持右键打开项目快捷菜单并在非项目视图显示悬停置顶", async () => {
    const { container, clickButton, dispose } = await renderView();
    const emptyLabel = "blank · mini · 暂无工作区";
    const rightClick = async (label: string) => {
      const target = container.querySelector(`button[aria-label="${label}"]`);
      expect(target).not.toBeNull();
      await act(async () => {
        target!.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: 80,
            clientY: 100,
          }),
        );
      });
    };

    await rightClick(emptyLabel);
    expect(container.querySelector('button[aria-label="置顶项目"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="重命名项目"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="移除项目"]')).not.toBeNull();
    await clickButton("关闭导航操作菜单");

    await clickButton("Host");
    const hostEmptyRow = container.querySelector(`button[aria-label="${emptyLabel}"]`)!;
    expect(hostEmptyRow).not.toBeNull();
    await act(async () => {
      hostEmptyRow.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    });
    expect(container.querySelector('button[aria-label="置顶项目"]')).not.toBeNull();
    await dispose();
  });
});
