// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from "react";
// @ts-expect-error @types/react-dom is not installed in this repo
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as sorting from "./navigation-sort";
import { NavigationView } from "./navigation-view";
import { navigationFixture } from "./navigation-fixture";
import { clearNavigationMemoryContext } from "./navigation-device";
import { dismissSessionArchiveUndo, readSessionArchiveUndo } from "../session-title/archive-undo";
import { configureEntryMarks, resetEntryMarks, setEntryMark } from "../entry-color/store";
import {
  projectEntryMarkKeys,
  sessionEntryMarkKey,
  workspaceEntryMarkKey,
} from "../../shared/entry-marks/contracts";

const localAgentRef = { hostId: "a", id: "2", title: "接口文档" };
const miniAgentRef = { hostId: "b", id: "1", title: "验证发布包" };
const aWsRef = { hostId: "a", id: "w1" };
const bWsRef = { hostId: "b", id: "w1" };
const bEmptyProjectRef = { hostId: "b", id: "empty" };

const { sample } = navigationFixture();

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  slowHost: "",
  observers: new Map<string, any>(),
  copyText: vi.fn(async (_text: string) => undefined),
  toast: { show: vi.fn(), error: vi.fn() },
  createTerminal: vi.fn(async () => ({ id: "t-1" })),
  workspaceRef: vi.fn(),
  openPanel: vi.fn(),
  removeProject: vi.fn(async (_host: string, _projectId: string, _options?: unknown) => ({
    removedWorkspaceIds: [],
  })),
  writeDevicePreference: vi.fn(),
  actionHandlers: new Map<string, () => void>(),
  terminalGroups: [] as Array<{ key: string; items: any[] }>,
  terminalTitles: new Map<string, string>(),
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const React = await import("react");
  const Content = ({ children }: any) => React.createElement("div", { role: "dialog" }, children);
  return {
    Modal: Object.assign(({ children }: any) => children, { Content }),
    Icon: () => null,
    Shortcut: () => null,
    copyText: mocks.copyText,
    useToast: () => mocks.toast,
    ProviderIcon: ({ provider }: any) =>
      React.createElement("i", { "data-provider-icon": provider }),
    ProjectIcon: ({ displayName }: any) =>
      React.createElement("i", { "data-project-icon": displayName }),
  };
});
vi.mock("react-native", async () => {
  const React = await import("react");
  const Pressable = ({
    children,
    onPress,
    onContextMenu,
    onLongPress,
    disabled,
    accessibilityLabel,
    accessibilityState,
  }: any) =>
    React.createElement(
      "button",
      {
        type: "button",
        disabled,
        "aria-label": accessibilityLabel,
        "aria-expanded": accessibilityState?.expanded,
        onClick: disabled ? undefined : onPress,
        onContextMenu,
        "data-has-long-press": onLongPress ? "true" : undefined,
      },
      children,
    );
  const View = React.forwardRef(
    (
      {
        children,
        testID,
        accessibilityLabel,
        onPointerEnter,
        onPointerLeave,
        onPointerDown,
        onFocus,
        onBlur,
      }: any,
      ref: any,
    ) =>
      React.createElement(
        "div",
        {
          ref,
          "data-testid": testID,
          "aria-label": accessibilityLabel,
          onPointerEnter,
          onPointerLeave,
          onPointerDown,
          onFocus,
          onBlur,
        },
        children,
      ),
  );
  const ScrollView = ({ children }: any) => React.createElement("div", null, children);
  const Text = ({ children, testID }: any) =>
    React.createElement("span", { "data-testid": testID }, children);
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
  useProjects: () => [{ hostId: "a", id: "t" }, bEmptyProjectRef],
  useWorkspaces: () => [aWsRef, bWsRef],
  useAgents: () => [localAgentRef, miniAgentRef],
  useTerminals: (query?: { groupBy?: unknown }) => (query?.groupBy ? mocks.terminalGroups : []),
  useTerminal: (ref: any, selector?: (snapshot: any) => unknown) => {
    const snapshot = { ref, title: mocks.terminalTitles.get(ref.key) ?? "" };
    return selector ? selector(snapshot) : snapshot;
  },
  useActionHandler: (action: string, handler: () => void) => {
    mocks.actionHandlers.set(action, handler);
  },
  getPaseoClient: (hostId: string) => ({
    projects: {
      remove: (projectId: string, options?: unknown) =>
        mocks.removeProject(hostId, projectId, options),
    },
    workspaces: {
      ref: (id: string) => {
        mocks.workspaceRef(hostId, id);
        return { terminals: { create: mocks.createTerminal } };
      },
    },
    agents: {
      list: async ({ page }: any) => {
        mocks.list(hostId, page.cursor);
        if (page.cursor) return new Promise(() => {});
        return {
          subscription: {
            release: vi.fn(),
            subscribe(observer: any) {
              mocks.observers.set(hostId, observer);
              const entries = sample.agents
                .filter((a) => a.hostId === hostId)
                .map((agent) => ({ agent }));
              observer.snapshot({
                entries,
                pageInfo: { nextCursor: hostId === mocks.slowHost ? "more" : null },
              });
            },
          },
        };
      },
    },
  }),
}));

vi.mock("./device", () => ({
  readDevicePreference: () => null,
  writeDevicePreference: mocks.writeDevicePreference,
}));

function byTestId(container: Element, id: string) {
  return [...container.querySelectorAll("[data-testid]")].find(
    (el) => el.getAttribute("data-testid") === id,
  );
}

const theme = {
  colors: {
    surface0: "#000",
    surface1: "#111",
    surface2: "#222",
    foreground: "#fff",
    foregroundMuted: "#999",
    border: "#333",
    accent: "#09f",
    statusSuccess: "#0f0",
  },
} as any;

describe("NavigationView", () => {
  afterEach(() => {
    dismissSessionArchiveUndo();
  });

  async function renderView(
    pinnedWorkspaces: string[] = [],
    extraPrefs: object = {},
    delayed = false,
  ) {
    clearNavigationMemoryContext();
    const { snapshot, projects, prefs } = navigationFixture();
    const navigation = {
      openProject: vi.fn(),
      openWorkspace: vi.fn(),
      openAgent: vi.fn(),
      openTerminal: vi.fn(),
    };
    const client = {
      openScreen: vi.fn(),
      rpc: vi.fn(async () => ({ renamed: true, archived: true, deleted: true })),
      workspaceLayout: (workspaceId: string) => ({
        open: (...args: unknown[]) => mocks.openPanel(workspaceId, ...args),
      }),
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

    const render = async (pending: boolean) =>
      act(async () => {
        root.render(
          <NavigationView
            configurationHost="a"
            model={model}
            snapshot={pending ? { ...snapshot, catalogs: {} } : snapshot}
            client={client}
            theme={theme}
            navigation={navigation as any}
            active={{ workspace: aWsRef as any, agent: null }}
            layout={{ compact: false, platform: "web" }}
            dismiss={vi.fn()}
          />,
        );
      });
    await render(delayed);
    if (delayed) await render(false);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const button = (label: string) =>
      container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
    const clickButton = async (label: string) => {
      const btn = button(label);
      expect(btn, `Expected button "${label}"`).not.toBeNull();
      await act(async () => {
        btn!.click();
      });
    };
    const rightClick = async (label: string) => {
      const target = button(label);
      expect(target, `Expected button "${label}"`).not.toBeNull();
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
    const hover = async (label: string, over = true) => {
      const target = button(label);
      expect(target, `Expected button "${label}"`).not.toBeNull();
      await act(async () => {
        target!.dispatchEvent(
          new MouseEvent(over ? "pointerover" : "pointerout", { bubbles: true }),
        );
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
    /** 浏览方式：点按搜索栏下方的常驻页签。 */
    const selectMode = async (label: string) => {
      await clickButton(label);
    };
    const dispose = async () => {
      await act(async () => root.unmount());
      container.remove();
    };
    return {
      container,
      button,
      clickButton,
      rightClick,
      hover,
      navigation,
      search,
      selectMode,
      dispose,
      client,
      model,
    };
  }

  const projectKey = JSON.stringify(["project", "linked", "repo-tom"]);

  it.each(["项目", "Host", "名称", "分组"])(
    "%s 视图清除条件后展开独立置顶与置顶项目",
    async (mode) => {
      const key = JSON.stringify(["a", "w1"]);
      for (const pins of [[key], [projectKey], [key, projectKey]]) {
        const { container, selectMode, search, clickButton, button, dispose } =
          await renderView(pins);
        try {
          await selectMode(mode);
          await clickButton("全部折叠");
          await search("no-match-999");
          await clickButton("定位当前");
          await clickButton("清除条件并定位");
          expect(button("已置顶")?.getAttribute("aria-expanded")).toBe("true");
          const row = byTestId(
            container,
            "pin-row-" + (pins.includes(projectKey) ? projectKey : key),
          );
          expect(row?.textContent).toContain("main");
          if (pins.length === 1 && pins[0] === key) expect(row?.textContent).toContain("170");
        } finally {
          await dispose();
        }
      }
    },
  );

  it("正文检索按会话索引、取消、重试、定位和确认清除", async () => {
    const { model, search, clickButton, button, navigation, container, dispose } =
      await renderView();
    const session = { serverId: "a", workspaceId: "w1", agentId: "2", title: "接口文档", count: 1 };
    const queued = { ...session, status: "queued" },
      failed = { ...session, status: "failed", error: "读取失败" };
    const ready = { ...session, status: "ready", indexedAt: "2026-12-01" };
    model.readIndexStatus = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([queued])
      .mockResolvedValueOnce([failed])
      .mockResolvedValue([ready]);
    model.indexSession = vi.fn();
    model.cancelIndex = vi.fn();
    model.clearSearchIndex = vi.fn();
    model.search.mockResolvedValue({
      results: [{ ...session, id: "hit", kind: "session", detail: "全文命中" }],
    });
    try {
      await search("接口");
      expect(model.readIndexStatus).not.toHaveBeenCalled();
      await clickButton("搜索历史正文");
      expect(model.indexSession).not.toHaveBeenCalled();
      await clickButton("索引：接口文档");
      expect(model.indexSession).toHaveBeenCalledWith(
        expect.objectContaining({ id: "2", serverId: "a", workspaceId: "w1" }),
      );
      await clickButton("取消索引：接口文档");
      expect(model.cancelIndex).toHaveBeenCalledWith(queued);
      expect(container.textContent).toContain("读取失败");
      await clickButton("重试：接口文档");
      await clickButton("检索正文");
      expect(model.search).toHaveBeenCalledWith("接口", "history");
      expect(container.textContent).toContain("全文命中");
      await clickButton("清除索引：接口文档");
      expect(model.clearSearchIndex).not.toHaveBeenCalled();
      await clickButton("取消清除");
      await clickButton("清除索引：接口文档");
      await clickButton("确认清除");
      expect(model.clearSearchIndex).toHaveBeenCalledWith(ready);
      await clickButton("检索正文");
      await clickButton("打开会话：接口文档");
      expect(navigation.openAgent).toHaveBeenCalledWith(localAgentRef);
      expect(button("检索正文")).toBeNull();
    } finally {
      await dispose();
    }
  });

  it("管理分组中可预览快照，取消和修订冲突均不写入", async () => {
    const { client, clickButton, container, dispose } = await renderView();
    const display = { tabs: [], pinnedWorkspaces: [], hiddenProjects: [] };
    const history = {
      revision: 1,
      workbenchRevision: 3,
      canUndo: false,
      snapshots: [
        {
          id: "s",
          name: "原配置",
          createdAt: "2026",
          preview: { nodesChanged: 1, workspacePlacementsChanged: false },
        },
      ],
    };
    const preview = {
      ...history,
      comparison: { before: display, after: { ...display, pinnedWorkspaces: ['["e","w1"]'] } },
    };
    client.rpc
      .mockResolvedValueOnce(history)
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ ...history, workbenchRevision: 4 });
    try {
      await clickButton("管理分组");
      await clickButton("展示快照");
      await clickButton("预览：原配置");
      expect(container.textContent).toContain("离线");
      await clickButton("取消恢复");
      await clickButton("预览：原配置");
      await clickButton("确认恢复");
      expect(client.rpc.mock.calls.every(([rpc]: any) => rpc.name === "project-tree.history")).toBe(
        true,
      );
      expect(container.textContent).toContain("刷新");
    } finally {
      await dispose();
    }
  });

  it("与标签栏一致：展示已结束（closed）的会话与工作区独立终端", async () => {
    const terminal = { kind: "terminal", key: "terminal:d:t1", hostId: "d", id: "t1" };
    const untitled = { kind: "terminal", key: "terminal:d:t2", hostId: "d", id: "t2" };
    mocks.terminalGroups = [{ key: JSON.stringify(["d", "w1"]), items: [terminal, untitled] }];
    mocks.terminalTitles = new Map([[terminal.key, "/grill-me"]]);
    const { container, button, clickButton, navigation, search, dispose } = await renderView();
    try {
      expect(button("已关闭 · 空闲")).not.toBeNull();
      expect(container.textContent).toMatch(/staging[\s\S]*检查路由[\s\S]*已关闭[\s\S]*\/grill-me/);
      await clickButton("终端：/grill-me");
      await clickButton("终端：终端");
      expect(navigation.openTerminal.mock.calls).toEqual([[terminal], [untitled]]);
      // 终端不是 Agent：没有归档与更多操作。
      expect(button("归档会话：/grill-me")).toBeNull();
      // 按会话标题搜索只展示命中的会话，不混入终端。
      await search("检查路由");
      expect(button("检查路由 · 运行中")).not.toBeNull();
      expect(button("终端：/grill-me")).toBeNull();
    } finally {
      mocks.terminalGroups = [];
      mocks.terminalTitles = new Map();
      await dispose();
    }
  });

  it("目录晚到且下一页仍在等待时可打开首批会话，重复展开不重读", async () => {
    mocks.slowHost = "b";
    mocks.list.mockClear();
    const { clickButton, navigation, dispose } = await renderView([], {}, true);
    try {
      await clickButton("接口文档 · 空闲");
      await clickButton("展开/折叠：release");
      await clickButton("展开/折叠：release");
      await clickButton("验证发布包 · 运行中");
      expect(navigation.openAgent.mock.calls).toEqual([[localAgentRef], [miniAgentRef]]);
      expect(mocks.list.mock.calls.filter(([host]) => host === "b")).toEqual([
        ["b", undefined],
        ["b", "more"],
      ]);
    } finally {
      mocks.slowHost = "";
      await dispose();
    }
  });

  it("折叠时更新会话不排序，悬停预排一次，重复展开命中缓存", async () => {
    const { clickButton, button, hover, dispose } = await renderView();
    const sort = vi.spyOn(sorting, "sortSessions");
    const calls = () => sort.mock.calls.filter(([rows]) => (rows[0] as any)?.hostId === "b");
    try {
      await clickButton("展开/折叠：release");
      const agent = sample.agents.find((entry) => entry.hostId === "b")!;
      await act(async () =>
        mocks.observers.get("b").update({
          type: "agent_update",
          payload: { kind: "upsert", agent: { ...agent, title: "新版发布包" } },
        }),
      );
      expect(calls()).toHaveLength(0);
      await hover("展开/折叠：release");
      expect(calls()).toHaveLength(1);
      for (let i = 0; i < 3; i++) await clickButton("展开/折叠：release");
      expect(calls()).toHaveLength(1);
      expect(button("新版发布包 · 运行中")).not.toBeNull();
      expect(button("验证发布包 · 运行中")).toBeNull();
    } finally {
      sort.mockRestore();
      await dispose();
    }
  });

  it("从标题栏原地新建分组，无需打开工作台页面", async () => {
    const { button, clickButton, client, model, dispose } = await renderView();
    expect(button("管理分组")?.nextElementSibling).toBe(button("定位当前"));
    await clickButton("管理分组");
    expect(button("新建分组…")).not.toBeNull();
    expect(button("排序分组…")).not.toBeNull();
    expect(client.openScreen).not.toHaveBeenCalled();
    await clickButton("排序分组…");
    expect(button("完成")).not.toBeNull();
    await clickButton("取消");
    expect(model.savePreferences).not.toHaveBeenCalled();
    await dispose();
  });

  it("分组排序先更新草稿，再于完成时保存", async () => {
    const tabs = [
      { id: "first", name: "第一组", kind: "manual", projectIds: [] },
      { id: "second", name: "第二组", kind: "manual", projectIds: [] },
    ];
    const { clickButton, model, dispose } = await renderView([], { tabs });
    await clickButton("管理分组");
    await clickButton("排序分组…");
    await clickButton("上移 · 第二组");
    expect(model.savePreferences).not.toHaveBeenCalled();
    await clickButton("完成");
    expect(model.savePreferences).toHaveBeenCalledWith({ tabs: [tabs[1], tabs[0]] });
    await dispose();
  });

  it("从排序菜单保存项目顺序，并保留暂不可见的项目记录", async () => {
    const blank = JSON.stringify(["project", "single", '["b","empty"]']);
    const missing = JSON.stringify(["project", "single", '["gone","old"]']);
    const { clickButton, model, dispose } = await renderView([], {
      projectOrder: [projectKey, blank, missing],
    });
    await clickButton("排序与视图");
    await clickButton("排序项目");
    await clickButton("上移 · blank");
    expect(model.savePreferences).not.toHaveBeenCalled();
    await clickButton("完成");
    const order = model.savePreferences.mock.lastCall[0].projectOrder;
    expect(order.slice(0, 2)).toEqual([blank, projectKey]);
    expect(order.at(-1)).toBe(missing);
    await dispose();
  });

  it("从 Host 视图调整 Host 顺序，继续保留离线和暂不可见的 Host", async () => {
    const { clickButton, selectMode, model, dispose } = await renderView([], {
      hostOrder: ["a", "b", "c", "d", "e", "gone"],
    });
    await selectMode("Host");
    await clickButton("排序与视图");
    await clickButton("排序 Host");
    await clickButton("上移 · mini");
    await clickButton("完成");
    expect(model.savePreferences).toHaveBeenCalledWith({
      hostOrder: ["b", "a", "c", "d", "e", "gone"],
    });
    await dispose();
  });

  it("默认展开项目 → 工作区 → 会话三级树，会话行显示 Provider 图标与状态点", async () => {
    const { container, button, dispose } = await renderView();
    const branch = byTestId(container, "nav-branch-" + projectKey)!;
    // 项目行：项目图标 + 名称 + 多 Host 胶囊，未置顶且未悬停时不显示置顶按钮；项目引用不可用时回退为首字母。
    expect(branch.querySelector("[data-project-icon]")).toBeNull();
    expect(branch.querySelector('button[aria-label="tom-product"]')?.textContent).toBe(
      "Ttom-product",
    );
    expect(container.querySelector('[data-project-icon="blank"]')).not.toBeNull();
    expect(branch.textContent).toContain("2 台");
    // 工作区行：分支移入悬停摘要卡片，行上不再显示；不显示 diffStat 行数；会话默认展开。
    // 项目跨多台 Host 时，工作区行尾标注所在 Host。
    const hostLabels = [...branch.querySelectorAll('[data-testid="workspace-host-label"]')].map(
      (el) => el.textContent,
    );
    expect(hostLabels.length).toBeGreaterThan(0);
    expect(
      hostLabels.every((label) => ["170", "mini", "pro", "dev-02", "lab"].includes(label!)),
    ).toBe(true);
    expect(branch.textContent).toContain("release");
    expect(branch.textContent).not.toContain("release/2.1");
    expect(branch.textContent).not.toContain("+12");
    expect(branch.textContent).not.toContain("-3");
    expect(branch.textContent).toMatch(/api\/main[\s\S]*申请迁移[\s\S]*接口文档/);
    // 会话行首为官方 Provider 图标，未知 Provider 回退为通用图标。
    expect(
      button("验证发布包 · 运行中")?.querySelector('[data-provider-icon="codex"]'),
    ).not.toBeNull();
    expect(
      button("申请迁移 · 待确认")?.querySelector('[data-provider-icon="claude"]'),
    ).not.toBeNull();
    expect(button("接口文档 · 空闲")?.querySelector("[data-provider-icon]")).toBeNull();
    // 运行中的会话用蓝色转圈动画（位于行尾、会话按钮之外），且不拦截点击。
    const spinners = [
      ...container.querySelectorAll<SVGSVGElement>("svg[data-toolkit-running-dot]"),
    ].filter((svg) => !svg.closest('[data-testid="nav-live-strip"]'));
    expect(spinners).toHaveLength(3);
    for (const spinner of spinners) {
      expect(spinner.closest("button")).toBeNull();
      let row = spinner.parentElement;
      while (row && !row.querySelector("button[aria-label]")) row = row.parentElement;
      expect(row?.querySelector("button[aria-label]")?.getAttribute("aria-label")).toMatch(
        /^(构建前端|验证发布包|检查路由) · 运行中$/,
      );
      expect(spinner.getAttribute("aria-hidden")).toBe("true");
      expect(spinner.style.pointerEvents).toBe("none");
    }
    expect(container.querySelector("svg[data-toolkit-running-border]")).toBeNull();
    expect(container.textContent).not.toContain("置顶项目");
    await dispose();
  });

  it("项目行可以通过悬停按钮或右键菜单置顶", async () => {
    const { container, button, clickButton, hover, rightClick, model, dispose } =
      await renderView();
    await hover("tom-product");
    await clickButton("置顶项目");
    expect(model.savePreferences).toHaveBeenLastCalledWith({ pinnedWorkspaces: [projectKey] });
    await hover("tom-product", false);
    expect(button("置顶项目")).toBeNull();
    await rightClick("tom-product");
    const modal = container.querySelector("[data-modal]")!;
    expect(modal.textContent).toContain("置顶");
    expect(modal.textContent).toContain("重命名…");
    expect(modal.textContent).toContain("设置所属分组…");
    expect(modal.textContent).toContain("移除项目…");
    expect(modal.textContent).not.toContain("归档");
    await dispose();
  });

  it("工作区可独立折叠并按设备保存，折叠后显示会话数与最高优先级状态", async () => {
    mocks.writeDevicePreference.mockClear();
    const { container, button, clickButton, dispose } = await renderView();
    expect(button("展开/折叠：release")?.getAttribute("aria-expanded")).toBe("true");
    await clickButton("展开/折叠：release");
    expect(button("验证发布包 · 运行中")).toBeNull();
    expect(button("展开/折叠：release")?.getAttribute("aria-expanded")).toBe("false");
    const row = button("release (release/2.1) · mini") ?? button("release · mini");
    expect(row).not.toBeNull();
    expect(container.querySelector('[aria-label="运行中"]')).not.toBeNull();
    expect(mocks.writeDevicePreference).toHaveBeenCalledWith(
      JSON.stringify(["a", "sidebar-v2", "collapsed", "collapsed-workspaces"]),
      JSON.stringify([JSON.stringify(["b", "w1"])]),
    );
    // 没有会话的工作区不显示折叠箭头。
    expect(button("展开/折叠：backup")).toBeNull();
    await clickButton("展开/折叠：release");
    expect(button("验证发布包 · 运行中")).not.toBeNull();
    // 点击工作区条目本身同样折叠 / 展开会话。
    await clickButton("release · mini");
    expect(button("验证发布包 · 运行中")).toBeNull();
    expect(button("release · mini")?.getAttribute("aria-expanded")).toBe("false");
    await clickButton("release · mini");
    expect(button("验证发布包 · 运行中")).not.toBeNull();
    await dispose();
  });

  it("Host 与分组视图的项目行可独立折叠并按设备保存，折叠后显示工作区数与最高优先级状态", async () => {
    mocks.writeDevicePreference.mockClear();
    const { container, button, clickButton, selectMode, search, dispose } = await renderView();
    await selectMode("Host");
    expect(button("展开/折叠：toolkit")?.getAttribute("aria-expanded")).toBe("true");
    expect(button("侧栏回归 · 异常")).not.toBeNull();
    await clickButton("展开/折叠：toolkit");
    expect(button("侧栏回归 · 异常")).toBeNull();
    expect(button("展开/折叠：toolkit")?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('[aria-label="异常"]')).not.toBeNull();
    expect(container.textContent).toContain("1");
    expect(mocks.writeDevicePreference).toHaveBeenCalledWith(
      JSON.stringify(["a", "sidebar-v2", "collapsed", "collapsed-projects"]),
      JSON.stringify([JSON.stringify(["project-row", '["a","t"]'])]),
    );
    // 搜索期间仍展示命中内容，清空搜索后恢复此前的折叠状态。
    await search("侧栏回归");
    expect(button("侧栏回归 · 异常")).not.toBeNull();
    await search("");
    expect(button("侧栏回归 · 异常")).toBeNull();
    // 分组视图的项目行同样可折叠。
    await selectMode("分组");
    await clickButton("展开/折叠：toolkit");
    expect(button("侧栏回归 · 异常")).not.toBeNull();
    await clickButton("展开/折叠：toolkit");
    expect(button("侧栏回归 · 异常")).toBeNull();
    await dispose();
  });

  it("点击项目条目本身折叠 / 展开，快捷菜单由悬停出现的更多按钮打开", async () => {
    const { button, clickButton, hover, selectMode, dispose } = await renderView();
    await selectMode("Host");
    expect(button("更多操作：toolkit")).toBeNull();
    await clickButton("toolkit");
    expect(button("重命名…")).toBeNull();
    expect(button("侧栏回归 · 异常")).toBeNull();
    expect(button("toolkit")?.getAttribute("aria-expanded")).toBe("false");
    await clickButton("toolkit");
    expect(button("侧栏回归 · 异常")).not.toBeNull();
    expect(button("toolkit")?.getAttribute("aria-expanded")).toBe("true");
    await hover("toolkit");
    await clickButton("更多操作：toolkit");
    expect(button("重命名…")).not.toBeNull();
    expect(button("置顶项目")).not.toBeNull();
    await dispose();
  });

  it("鼠标点击项目行后移开指针会隐藏置顶与更多操作图标，键盘聚焦仍会显示", async () => {
    const { button, hover, selectMode, dispose } = await renderView();
    await selectMode("Host");
    await hover("toolkit");
    expect(button("置顶项目")).not.toBeNull();
    expect(button("更多操作：toolkit")).not.toBeNull();
    // 指针按下带来的焦点不会让操作按钮在鼠标移开后残留。
    await act(async () => {
      button("toolkit")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });
    await act(async () => button("toolkit")!.focus());
    await hover("toolkit", false);
    expect(button("置顶项目")).toBeNull();
    expect(button("更多操作：toolkit")).toBeNull();
    // 键盘聚焦项目行仍显示操作按钮，失焦后隐藏。
    await act(async () => button("toolkit")!.blur());
    await act(async () => button("toolkit")!.focus());
    expect(button("置顶项目")).not.toBeNull();
    expect(button("更多操作：toolkit")).not.toBeNull();
    await act(async () => button("toolkit")!.blur());
    expect(button("置顶项目")).toBeNull();
    expect(button("更多操作：toolkit")).toBeNull();
    await dispose();
  });

  it("全部折叠 / 全部展开同时作用于 Host 视图的项目行", async () => {
    const { button, clickButton, selectMode, dispose } = await renderView();
    await selectMode("Host");
    await clickButton("全部折叠");
    await clickButton("170");
    expect(button("展开/折叠：toolkit")?.getAttribute("aria-expanded")).toBe("false");
    expect(button("侧栏回归 · 异常")).toBeNull();
    await clickButton("170");
    await clickButton("全部展开");
    expect(button("展开/折叠：toolkit")?.getAttribute("aria-expanded")).toBe("true");
    expect(button("侧栏回归 · 异常")).not.toBeNull();
    await dispose();
  });

  it("定位当前工作区与实时状态条会展开被折叠的项目行", async () => {
    const { button, clickButton, selectMode, dispose } = await renderView();
    await selectMode("Host");
    await clickButton("展开/折叠：tom-product");
    expect(button("接口文档 · 空闲")).toBeNull();
    await clickButton("定位当前");
    expect(button("展开/折叠：tom-product")?.getAttribute("aria-expanded")).toBe("true");
    expect(button("接口文档 · 空闲")).not.toBeNull();
    await clickButton("展开/折叠：toolkit");
    expect(button("侧栏回归 · 异常")).toBeNull();
    await clickButton("显示实时状态");
    await clickButton("侧栏回归 · 异常 · sidebar");
    expect(button("展开/折叠：toolkit")?.getAttribute("aria-expanded")).toBe("true");
    expect(button("侧栏回归 · 异常")).not.toBeNull();
    await dispose();
  });

  it("置顶项目包含其全部工作区：单独置顶的工作区不重复成行，原位置不再显示", async () => {
    const ws = '["b","w1"]';
    const { container, button, clickButton, selectMode, model, dispose } = await renderView([
      projectKey,
      ws,
    ]);
    const rows = () => container.querySelectorAll('[data-testid^="pin-row-"]');
    const count = (label: string) =>
      container.querySelectorAll(`button[aria-label="${label}"]`).length;
    expect(rows()).toHaveLength(1);
    expect(rows()[0].getAttribute("data-testid")).toBe("pin-row-" + projectKey);
    const row = rows()[0];
    expect(row.textContent).toContain("tom-product");
    expect(row.textContent).toMatch(/release[\s\S]*验证发布包/);
    expect(row.textContent).toContain("api/main");
    expect(row.textContent).toContain("web/main");
    // 单独置顶的工作区在项目节点内保留置顶标记。
    expect(row.querySelector('button[aria-label="取消置顶工作区"]')).not.toBeNull();
    expect(row.querySelector('button[aria-label="取消置顶项目"]')).not.toBeNull();
    const section = container.querySelector('[data-testid="nav-branch-pinned"]')!;
    expect(section.textContent).toMatch(/已置顶\s*1/);
    for (const mode of ["项目", "Host", "名称", "分组"]) {
      await selectMode(mode);
      expect(byTestId(container, "nav-branch-" + projectKey)).toBeUndefined();
      expect(count("release · mini")).toBe(1);
      expect(count("main (api/main) · 170")).toBe(1);
    }
    // 不同项目键的同名项目不受影响。
    expect(container.textContent).toContain("docs");
    expect(button("取消置顶项目")).not.toBeNull();
    await clickButton("取消置顶项目");
    // 取消项目置顶保留工作区自己的置顶记录。
    expect(model.savePreferences).toHaveBeenLastCalledWith({ pinnedWorkspaces: [ws] });
    await dispose();
  });

  it("四种视图共享置顶顺序，置顶工作区只出现一次", async () => {
    const { container, button, clickButton, selectMode, search, dispose, navigation } =
      await renderView(['["b","w1"]', '["a","w1"]', '["a","w2"]']);
    const section = () => container.querySelector('[data-testid="nav-branch-pinned"]');
    for (const mode of ["项目", "Host", "名称", "分组"]) {
      await selectMode(mode);
      const text = section()!.textContent!;
      expect(text).toMatch(/release[\s\S]*api\/main[\s\S]*web\/main/);
      expect(container.querySelectorAll('button[aria-label="main (api/main) · 170"]').length).toBe(
        1,
      );
    }
    await clickButton("main (api/main) · 170");
    expect(navigation.openWorkspace).not.toHaveBeenCalled();
    expect(button("接口文档 · 空闲")).toBeNull();
    expect(button("main (api/main) · 170")?.getAttribute("aria-expanded")).toBe("false");
    await clickButton("main (api/main) · 170");
    expect(button("接口文档 · 空闲")).not.toBeNull();
    await clickButton("已置顶");
    expect(section()?.textContent).not.toContain("release");
    await search("web/main");
    expect(section()?.textContent).toContain("web/main");
    expect(section()?.textContent).not.toContain("api/main");
    expect(container.textContent).toContain("1 项结果");
    await search("blank");
    expect(section()).toBeNull();
    await dispose();
  });

  it("拖拽混合排序置顶项目与工作区，保留离线未解析记录", async () => {
    const gone = JSON.stringify(["project", "single", '["gone","old"]']);
    const pins = ['["a","w3"]', '["offline","missing"]', gone, projectKey];
    const { container, model, dispose } = await renderView(pins);
    const rows = container.querySelectorAll('[data-testid^="pin-row-"]');
    expect(rows).toHaveLength(2);
    expect(rows[1].getAttribute("data-testid")).toBe("pin-row-" + projectKey);
    expect(rows[0].getAttribute("draggable")).toBe("true");
    await act(async () => {
      rows[1].dispatchEvent(new Event("dragstart", { bubbles: true }));
      rows[0].dispatchEvent(new MouseEvent("drop", { bubbles: true, clientY: -1 }));
    });
    expect(model.savePreferences).toHaveBeenCalledWith({
      pinnedWorkspaces: [pins[3], pins[0], pins[1], pins[2]],
    });
    await dispose();
  });

  it("keeps matching ancestors in every mode and restores collapsed branches after search", async () => {
    const { container, clickButton, selectMode, search, dispose } = await renderView();
    const tree = () => byTestId(container, "nav-branch-" + projectKey)?.textContent ?? "";
    const branch = (name: string) =>
      container
        .querySelector(`button[aria-label="${name}"]`)
        ?.closest('[data-testid^="nav-branch-"]');
    await clickButton("tom-product");
    expect(tree()).not.toContain("release");
    await search("验证发布包");
    expect(branch("tom-product")?.textContent).toContain("release");
    expect(branch("tom-product")?.textContent).toContain("验证发布包");
    expect(container.textContent).not.toContain("构建前端");
    await search("");
    expect(tree()).not.toContain("release");
    await search("web/main");
    expect(branch("tom-product")?.textContent).toContain("web/main");
    expect(container.textContent).not.toContain("api/main");
    await selectMode("Host");
    expect(branch("170")?.textContent).toContain("tom-product");
    expect(branch("170")?.textContent).toContain("web/main");
    expect(branch("mini")).toBeUndefined();
    await selectMode("名称");
    expect(branch("tom-product")?.textContent).toContain("web/main");
    await selectMode("分组");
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

  it("only shows the matched agent under its workspace and restores the full tree", async () => {
    const { container, clickButton, search, dispose } = await renderView();
    await search("申请迁移");
    expect(container.textContent).toContain("api/main");
    expect(container.textContent).toContain("申请迁移");
    expect(container.textContent).not.toContain("接口文档");
    expect(container.textContent).not.toContain("web/main");
    expect(container.textContent).not.toContain("暂无工作区");
    await clickButton("清除");
    expect(container.textContent).toContain("接口文档");
    expect(container.textContent).toContain("web/main");
    await dispose();
  });

  it("opens the exact host-scoped agent ref and disables offline workspaces", async () => {
    const { button, clickButton, navigation, dispose } = await renderView();
    await clickButton("验证发布包 · 运行中");
    expect(navigation.openAgent).toHaveBeenCalledTimes(1);
    expect(navigation.openAgent.mock.calls[0]![0]).toBe(miniAgentRef);
    expect(button("backup · lab")?.disabled).toBe(true);
    await dispose();
  });

  it("right-clicks a session on the configuration host to rename it through the session-title RPC", async () => {
    const { container, button, client, dispose } = await renderView();
    const session = button("接口文档 · 空闲");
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
      button("重命名…")!.click();
    });
    const input = container.querySelector(
      'input[aria-label="会话标题"]',
    ) as HTMLInputElement | null;
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "接口文档 v2",
      );
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      button("保存")!.click();
      await Promise.resolve();
    });

    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(client.rpc.mock.calls[0]![0]).toMatchObject({ name: "session-title.rename" });
    expect(client.rpc.mock.calls[0]![1]).toEqual({
      agentId: "2",
      workspaceId: "w1",
      previousTitle: "接口文档",
      title: "接口文档 v2",
    });
    expect(button("重命名…")).toBeNull();
    await dispose();
  });

  it("blocks plugin-only session actions on non-configuration hosts", async () => {
    const { container, button, client, dispose } = await renderView();
    const remoteSession = button("验证发布包 · 运行中");
    expect(remoteSession).not.toBeNull();
    await act(async () => {
      remoteSession!.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 80,
          clientY: 80,
        }),
      );
    });
    expect(button("重命名…")?.disabled).toBe(true);
    expect(button("生成标题")?.disabled).toBe(true);
    expect(button("删除会话…")?.disabled).toBe(true);
    expect(button("归档会话")?.disabled).toBe(false);
    expect(button("复制 Agent ID")?.disabled).toBe(false);
    expect(container.textContent).toContain("仅配置 Host 支持此会话操作");
    expect(client.rpc).not.toHaveBeenCalled();
    await dispose();
  });

  it("同时展示失效记录和可解析旧键，单独清除失效记录", async () => {
    const staleId = JSON.stringify(["gone-host", "gone-project"]);
    const legacyKey = JSON.stringify(["project", "single", '["a","p"]']);
    const { container, clickButton, model, dispose } = await renderView([], {
      hiddenProjects: [staleId, legacyKey],
    });
    await clickButton("已隐藏的项目（2）");
    const clearBtn = [...container.querySelectorAll("button")].find(
      (el) => el.getAttribute("aria-label") === `清除失效记录：${staleId}`,
    );
    expect(clearBtn).toBeDefined();
    await act(async () => {
      clearBtn!.click();
    });
    expect(model.savePreferences).toHaveBeenCalledWith({
      hiddenProjects: [legacyKey],
    });
    await dispose();
  });

  it("会话悬停同时显示归档图标与「…」，菜单中可复制 Agent ID", async () => {
    mocks.copyText.mockClear();
    mocks.toast.show.mockClear();
    const { button, hover, clickButton, dispose } = await renderView();
    expect(button("归档会话：验证发布包")).toBeNull();
    expect(button("更多：验证发布包")).toBeNull();
    expect(button("复制 Agent ID")).toBeNull();
    await hover("验证发布包 · 运行中");
    expect(button("归档会话：验证发布包")).not.toBeNull();
    expect(button("更多：验证发布包")?.previousElementSibling?.getAttribute("aria-label")).toBe(
      "归档会话：验证发布包",
    );
    expect(button("复制 Agent ID")).toBeNull();
    await clickButton("更多：验证发布包");
    expect(button("重命名…")).not.toBeNull();
    expect(button("生成标题")).not.toBeNull();
    expect(button("归档会话")).not.toBeNull();
    expect(button("删除会话…")).not.toBeNull();
    // 运行中的会话也可复制 Agent ID。
    expect(button("复制 Agent ID")?.disabled).toBe(false);
    await clickButton("复制 Agent ID");
    expect(mocks.copyText).toHaveBeenCalledWith("1");
    expect(mocks.toast.show).toHaveBeenCalledWith("已复制 Agent ID", { variant: "success" });
    expect(button("复制 Agent ID")).toBeNull();
    await hover("验证发布包 · 运行中", false);
    expect(button("归档会话：验证发布包")).toBeNull();
    expect(button("更多：验证发布包")).toBeNull();
    await dispose();
  });

  it("键盘聚焦会话行时显示归档图标与「…」", async () => {
    const { button, dispose } = await renderView();
    const session = button("验证发布包 · 运行中")!;
    expect(button("归档会话：验证发布包")).toBeNull();
    await act(async () => session.focus());
    expect(button("归档会话：验证发布包")).not.toBeNull();
    expect(button("更多：验证发布包")).not.toBeNull();
    await act(async () => session.blur());
    expect(button("归档会话：验证发布包")).toBeNull();
    expect(button("更多：验证发布包")).toBeNull();
    await dispose();
  });

  it("点击会话归档图标直接归档会话，不确认也不打开会话，并展示撤销提示", async () => {
    mocks.openPanel.mockClear();
    const { container, button, model, hover, clickButton, client, navigation, dispose } =
      await renderView();
    await hover("接口文档 · 空闲");
    await clickButton("归档会话：接口文档");
    expect(container.textContent).not.toContain("归档会话？");
    expect(container.textContent).not.toContain("可在归档会话列表中恢复");
    expect(client.rpc).toHaveBeenCalledWith(
      expect.objectContaining({ name: "session-title.archive" }),
      { agentId: "2" },
    );
    expect(client.rpc).toHaveBeenCalledTimes(1);
    expect(navigation.openAgent).not.toHaveBeenCalled();
    expect(model.refresh).toHaveBeenCalledTimes(1);
    expect(button("归档会话")).toBeNull();
    expect(readSessionArchiveUndo().undo).toMatchObject({
      hostId: "a",
      workspaceId: "w1",
      agentId: "2",
      title: "接口文档",
      pending: false,
      error: null,
    });
    expect(mocks.openPanel).toHaveBeenCalledWith(
      "w1",
      { panelId: "session-title" },
      { placement: { type: "explorer" }, intent: "reveal" },
    );
    await dispose();
  });

  it("旧版单 Host 键只隐藏原 Host 实例，保留手动恢复入口", async () => {
    const single = JSON.stringify(["project", "single", '["a","p"]']);
    const { container, button, model, dispose } = await renderView([], {
      hiddenProjects: [single],
    });
    expect(byTestId(container, "nav-branch-" + projectKey)).toBeDefined();
    expect(button("已隐藏的项目（1）")).not.toBeNull();
    expect(button("接口文档 · 空闲")).toBeNull();
    expect(model.savePreferences).not.toHaveBeenCalled();
    await dispose();
  });

  it("键盘焦点进入工作区行时显示行内操作按钮", async () => {
    const { button, dispose } = await renderView();
    const target = button("main (api/main) · 170")!;
    expect(button("置顶工作区")).toBeNull();
    await act(async () => target.focus());
    expect(button("置顶工作区")).not.toBeNull();
    expect(button("更多：main")).not.toBeNull();
    await act(async () => target.blur());
    expect(button("置顶工作区")).toBeNull();
    await dispose();
  });

  it("shows workspace actions on hover without opening the workspace; + stays visible", async () => {
    mocks.copyText.mockClear();
    const { container, button, hover, clickButton, model, navigation, dispose } =
      await renderView();
    // 工作区行「+」仅悬停时显示，位于置顶与归档按钮之间。
    expect(button("新建 Agent 会话：release")).toBeNull();
    expect(button("置顶工作区")).toBeNull();
    expect(button("更多：main")).toBeNull();
    await hover("release · mini");
    expect(button("更多：release")).not.toBeNull();
    const create = button("新建 Agent 会话：release")!;
    expect(create.previousElementSibling?.getAttribute("aria-label")).toBe("置顶工作区");
    expect(create.nextElementSibling?.getAttribute("aria-label")).toBe("归档 workspace");
    await clickButton("新建 Agent 会话：release");
    // 目标工作区未激活时先打开它，再触发原生新建 Agent。
    expect(navigation.openWorkspace).toHaveBeenCalledWith(bWsRef);
    navigation.openWorkspace.mockClear();
    await hover("release · mini", false);
    expect(button("新建 Agent 会话：release")).toBeNull();
    await hover("main (api/main) · 170");
    await clickButton("置顶工作区");
    expect(model.savePreferences).toHaveBeenCalledWith({
      pinnedWorkspaces: [JSON.stringify(["a", "w1"])],
    });
    await clickButton("归档 workspace");
    expect(container.textContent).toContain("可在归档列表中恢复");
    expect(navigation.openWorkspace).not.toHaveBeenCalled();
    await clickButton("取消");
    await clickButton("更多：main");
    expect(button("重命名…")).not.toBeNull();
    await clickButton("复制路径");
    expect(mocks.copyText).toHaveBeenCalledWith("/a/tom/api/main");
    expect(navigation.openWorkspace).not.toHaveBeenCalled();
    await hover("main (api/main) · 170", false);
    expect(button("归档 workspace")).toBeNull();
    expect(button("更多：main")).toBeNull();
    await dispose();
  });

  it("工作区「…」菜单顶部可新建 Agent 会话与终端", async () => {
    mocks.createTerminal.mockClear();
    mocks.workspaceRef.mockClear();
    const { button, clickButton, hover, navigation, dispose } = await renderView();
    const openMore = async () => {
      await hover("release · mini");
      await clickButton("更多：release");
    };
    await openMore();
    expect(button("新建 Agent 会话")).not.toBeNull();
    expect(button("新建终端")).not.toBeNull();
    await clickButton("新建 Agent 会话");
    // 目标工作区未激活时先打开它，激活后再触发原生新建 Agent 快捷键。
    expect(navigation.openWorkspace).toHaveBeenCalledWith(bWsRef);
    expect(button("新建 Agent 会话")).toBeNull();
    await openMore();
    await act(async () => {
      button("新建终端")!.click();
      await Promise.resolve();
    });
    expect(mocks.workspaceRef).toHaveBeenCalledWith("b", "w1");
    expect(mocks.createTerminal).toHaveBeenCalledTimes(1);
    await dispose();
  });

  it("项目行「+」通过原生项目入口新建工作区，不可用时禁用", async () => {
    const { button, clickButton, hover, navigation, dispose } = await renderView();
    await hover("tom-product");
    expect(button("新建工作区：tom-product")?.disabled).toBe(true);
    await hover("tom-product", false);
    await hover("blank");
    await clickButton("新建工作区：blank");
    expect(navigation.openProject).toHaveBeenCalledWith(bEmptyProjectRef);
    await dispose();
  });

  it("Host 视图项目行悬停时在置顶按钮旁显示「+」，并打开新建工作区入口", async () => {
    const { button, clickButton, hover, selectMode, navigation, dispose } = await renderView();
    await selectMode("Host");
    expect(button("新建工作区：toolkit")).toBeNull();
    await hover("toolkit");
    const pin = button("置顶项目");
    const plus = button("新建工作区：toolkit");
    expect(pin).not.toBeNull();
    expect(plus).not.toBeNull();
    expect(pin?.nextElementSibling).toBe(plus);
    await clickButton("新建工作区：toolkit");
    expect(navigation.openProject).toHaveBeenCalledWith({ hostId: "a", id: "t" });
    await hover("toolkit", false);
    expect(button("新建工作区：toolkit")).toBeNull();
    await dispose();
  });

  it("悬停工作区行 400ms 后显示摘要卡片，移开或打开菜单后隐藏", async () => {
    vi.useFakeTimers();
    try {
      const { hover, rightClick, clickButton, dispose } = await renderView();
      const cardEl = () => document.querySelector('[data-testid="toolkit-hover-card"]');
      await hover("release · mini");
      expect(cardEl()).toBeNull();
      await act(async () => vi.advanceTimersByTime(400));
      expect(cardEl()?.getAttribute("role")).toBe("tooltip");
      const text = cardEl()!.textContent!;
      expect(text).toContain("release");
      expect(text).toContain("tom-product · mini");
      expect(text).toMatch(/分支release\/2\.1/);
      expect(text).toMatch(/\+12.*−3/);
      expect(text).toContain("/b/tom/release");
      expect(text).toMatch(/会话1 个/);
      // 路径前的复制按钮复制完整路径，并短暂显示「已复制」。
      mocks.copyText.mockClear();
      const copy = cardEl()!.querySelector<HTMLButtonElement>('button[aria-label="复制路径"]')!;
      expect(copy.nextElementSibling?.textContent).toContain("/b/tom/release");
      await act(async () => {
        copy.click();
        await Promise.resolve();
      });
      expect(mocks.copyText).toHaveBeenCalledWith("/b/tom/release");
      expect(copy.getAttribute("title")).toBe("已复制");
      await hover("release · mini", false);
      expect(cardEl()).not.toBeNull();
      await act(async () => vi.advanceTimersByTime(100));
      expect(cardEl()).toBeNull();
      // 刚隐藏后移到相邻行立即显示，便于连续浏览。
      await hover("main (api/main) · 170");
      expect(cardEl()?.textContent).toContain("api/main");
      // 打开右键菜单时隐藏卡片，菜单打开期间悬停不再弹出。
      await rightClick("main (api/main) · 170");
      expect(cardEl()).toBeNull();
      await hover("release · mini");
      await act(async () => vi.advanceTimersByTime(400));
      expect(cardEl()).toBeNull();
      await clickButton("关闭导航操作菜单");
      // 会话行同样显示摘要卡片：完整标题、状态与可复制的 ID。
      await act(async () => vi.advanceTimersByTime(400));
      await hover("申请迁移 · 待确认");
      await act(async () => vi.advanceTimersByTime(400));
      const session = cardEl()!.textContent!;
      expect(session).toContain("申请迁移");
      expect(session).toContain("待确认");
      expect(session).toMatch(/Claude/);
      expect(cardEl()!.querySelector('button[aria-label="复制 agentId"]')).not.toBeNull();
      await hover("申请迁移 · 待确认", false);
      await act(async () => vi.advanceTimersByTime(100));
      expect(cardEl()).toBeNull();
      await dispose();
      expect(cardEl()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("项目行「+」与「…」仅在悬停时显示，移开后恢复隐藏", async () => {
    const { button, hover, dispose } = await renderView();
    expect(button("新建工作区：tom-product")).toBeNull();
    expect(button("更多操作：tom-product")).toBeNull();
    expect(button("更多操作：blank · mini")).toBeNull();
    await hover("tom-product");
    expect(button("新建工作区：tom-product")).not.toBeNull();
    expect(button("更多操作：tom-product")).not.toBeNull();
    // 只影响被悬停的行。
    expect(button("新建工作区：blank")).toBeNull();
    await hover("tom-product", false);
    expect(button("新建工作区：tom-product")).toBeNull();
    expect(button("更多操作：tom-product")).toBeNull();
    await hover("blank · mini · 暂无工作区");
    expect(button("更多操作：blank · mini")).not.toBeNull();
    await hover("blank · mini · 暂无工作区", false);
    expect(button("更多操作：blank · mini")).toBeNull();
    await dispose();
  });

  it("工作区与会话行尾显示最后交互的相对时间（项目行不显示），悬停时让位给操作按钮", async () => {
    const agent = sample.agents.find((a) => a.hostId === "a" && a.id === "2") as any;
    agent.updatedAt = new Date(Date.now() - 3 * 3_600_000 - 60_000).toISOString();
    const running = sample.agents.find((a) => a.hostId === "b" && a.id === "1") as any;
    running.updatedAt = agent.updatedAt;
    try {
      const { container, button, hover, dispose } = await renderView();
      const rowOf = (label: string) => button(label)!.parentElement!;
      const session = rowOf("接口文档 · 空闲");
      expect(session.textContent).toMatch(/接口文档.*3h$/);
      // 非已读状态（如运行中）行尾只显示状态点，不显示时间。
      expect(rowOf("验证发布包 · 运行中").textContent).not.toContain("3h");
      expect(rowOf("main (api/main) · 170").textContent).toMatch(/3h$/);
      const branch = byTestId(container, "nav-branch-" + projectKey)!;
      // 项目行不显示最后交互时间。
      expect(branch.firstElementChild!.textContent).toMatch(/2 台$/);
      await hover("接口文档 · 空闲");
      expect(session.textContent).not.toContain("3h");
      expect(button("更多：接口文档")).not.toBeNull();
      await hover("接口文档 · 空闲", false);
      expect(session.textContent).toMatch(/3h$/);
      await dispose();
    } finally {
      delete agent.updatedAt;
      delete running.updatedAt;
    }
  });

  it("offers group and workspace actions from right-click", async () => {
    const { button, clickButton, selectMode, rightClick, dispose } = await renderView();
    await selectMode("分组");
    await rightClick("产品开发");
    expect(button("重命名…")).not.toBeNull();
    expect(button("删除分组…")).not.toBeNull();
    expect(button("复制坐标")).toBeNull();
    await clickButton("关闭导航操作菜单");

    await selectMode("项目");
    await rightClick("main (api/main) · 170");
    expect(button("置顶")).not.toBeNull();
    expect(button("重命名…")).not.toBeNull();
    expect(button("归档工作区…")).not.toBeNull();
    await dispose();
  });

  it("从项目、工作区和会话的右键菜单复制对应层级的坐标", async () => {
    mocks.copyText.mockClear();
    const { clickButton, rightClick, dispose } = await renderView();
    for (const [row, coordinate] of [
      ["tom-product", "[host:170、mini].[project:tom-product]"],
      ["release · mini", "[host:mini].[project:tom-product].[workspace:release]"],
      [
        "验证发布包 · 运行中",
        "[host:mini].[project:tom-product].[workspace:release].[session-agent-id:1]",
      ],
      ["backup · lab", "[host:lab].[project:archive].[workspace:backup]"],
    ]) {
      await rightClick(row);
      await clickButton("复制坐标");
      expect(mocks.copyText).toHaveBeenLastCalledWith(coordinate);
    }
    expect(mocks.copyText).toHaveBeenCalledTimes(4);
    await dispose();
  });

  it("从项目右键菜单复制项目根目录的绝对路径", async () => {
    mocks.copyText.mockClear();
    const { clickButton, rightClick, dispose } = await renderView();
    for (const [row, path] of [
      ["tom-product", "/a/tom"],
      ["toolkit", "/a/tools"],
      ["blank · mini · 暂无工作区", "/b/blank"],
    ]) {
      await rightClick(row);
      await clickButton("复制路径");
      expect(mocks.copyText).toHaveBeenLastCalledWith(path);
    }
    expect(mocks.copyText).toHaveBeenCalledTimes(3);
    await dispose();
  });

  it("在分组菜单中选择已有项目并保存", async () => {
    const { container, clickButton, hover, selectMode, model, dispose } = await renderView();
    await selectMode("分组");
    await hover("产品开发");
    await clickButton("更多操作：产品开发");
    await clickButton("添加项目…");
    await clickButton("选择项目 blank");
    const save = [...container.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(
      (button) => button.textContent === "保存",
    )!;
    await act(async () => save.click());
    const { tabs } = model.savePreferences.mock.lastCall[0];
    expect(tabs.find((tab: { id: string }) => tab.id === "dev").projectIds).toEqual([
      '["a","p"]',
      '["b","p"]',
      '["b","empty"]',
    ]);
    await dispose();
  });

  it("从仅显示工作区的分组移出对应 Host 的项目", async () => {
    const { container, clickButton, selectMode, model, dispose } = await renderView();
    await selectMode("分组");
    const group = byTestId(container, "nav-branch-" + JSON.stringify(["group", "dev"]))!;
    const workspace = group.querySelector('button[aria-label="main (api/main) · 170"]')!;
    await act(async () => {
      workspace.dispatchEvent(
        new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }),
      );
    });
    await clickButton("将项目移出当前分组");
    const { tabs } = model.savePreferences.mock.lastCall[0];
    expect(tabs.find((tab: { id: string }) => tab.id === "dev").projectIds).toEqual(['["b","p"]']);
    expect(tabs.find((tab: { id: string }) => tab.id === "fav").projectIds).toEqual(['["a","p"]']);
    await dispose();
  });

  it("快捷菜单打开期间，被操作的行保持悬停高亮与行内按钮，关闭后恢复", async () => {
    const { button, clickButton, rightClick, dispose } = await renderView();
    expect(button("更多：main")).toBeNull();
    await rightClick("main (api/main) · 170");
    expect(button("重命名…")).not.toBeNull();
    // 未悬停也显示「更多」与归档按钮，表明菜单作用于这一行；其他工作区行不受影响。
    expect(button("更多：main")).not.toBeNull();
    expect(button("归档 workspace")).not.toBeNull();
    expect(button("更多：release")).toBeNull();
    await clickButton("关闭导航操作菜单");
    expect(button("更多：main")).toBeNull();

    await rightClick("申请迁移 · 待确认");
    expect(button("更多：申请迁移")).not.toBeNull();
    expect(button("更多：接口文档")).toBeNull();
    await clickButton("关闭导航操作菜单");
    expect(button("更多：申请迁移")).toBeNull();
    await dispose();
  });

  it("空项目可以从占位行移除", async () => {
    const { button, clickButton, hover, selectMode, model, dispose } = await renderView();
    mocks.removeProject.mockClear();
    const emptyLabel = "blank · mini · 暂无工作区";
    await hover(emptyLabel);
    await clickButton("更多操作：blank · mini");
    expect(button("置顶")).not.toBeNull();
    expect(button("重命名…")).not.toBeNull();
    expect(button("设置所属分组…")).not.toBeNull();
    await clickButton("移除项目…");
    expect(model.savePreferences).not.toHaveBeenCalled();
    await clickButton("移除项目");
    expect(mocks.removeProject).toHaveBeenCalledWith("b", "empty", undefined);
    expect(model.savePreferences).not.toHaveBeenCalled();
    expect(model.refresh).toHaveBeenCalled();
    await selectMode("Host");
    expect(button(emptyLabel)).not.toBeNull();
    await dispose();
  });
  it("从项目标题移除跨 Host 项目及其工作区", async () => {
    const { container, clickButton, hover, model, dispose } = await renderView();
    mocks.removeProject.mockClear();
    const branch = byTestId(container, "nav-branch-" + projectKey)!;
    await hover("tom-product");
    const more = branch.querySelector<HTMLButtonElement>(
      'button[aria-label="更多操作：tom-product"]',
    )!;
    await act(async () => more.click());
    await clickButton("移除项目…");
    await clickButton("移除项目");
    expect(mocks.removeProject).toHaveBeenCalledWith("a", "p", undefined);
    expect(mocks.removeProject).toHaveBeenCalledWith("b", "p", undefined);
    expect(model.savePreferences).not.toHaveBeenCalled();
    await dispose();
  });

  it("已移除的项目在各视图中隐藏，并能按 Host 恢复", async () => {
    const { container, button, clickButton, selectMode, model, dispose } = await renderView(
      ['["b","w1"]'],
      { hiddenProjects: ['["b","p"]', '["b","empty"]'] },
    );
    for (const mode of ["项目", "Host", "名称", "分组"]) {
      await selectMode(mode);
      expect(button("blank · mini · 暂无工作区")).toBeNull();
      expect(container.textContent).not.toContain("验证发布包");
      expect(container.textContent).toContain("构建前端");
    }
    await clickButton("已隐藏的项目（2）");
    await clickButton("恢复显示：tom-product · mini");
    expect(model.savePreferences).toHaveBeenCalledWith({ hiddenProjects: ['["b","empty"]'] });
    await dispose();
  });

  it("实时状态条默认隐藏，顶部开关可显示 / 隐藏并保存状态；显示后列出需要关注的会话并可定位", async () => {
    mocks.writeDevicePreference.mockClear();
    const { container, button, clickButton, search, navigation, dispose } = await renderView();
    const strip = () => byTestId(container, "nav-live-strip");
    const navigationRoot = byTestId(container, "toolkit-navigation");
    // 默认隐藏，既不占用树区域，也不随已读操作增减条目。
    expect(strip()).toBeUndefined();
    expect(button("显示实时状态")?.getAttribute("aria-expanded")).toBe("false");
    await clickButton("显示实时状态");
    expect(button("隐藏实时状态")?.getAttribute("aria-expanded")).toBe("true");
    expect(mocks.writeDevicePreference).toHaveBeenCalledWith(
      JSON.stringify(["a", "sidebar-v2", "live-strip"]),
      "true",
    );
    expect(navigationRoot?.contains(strip()!)).toBe(true);
    expect(navigationRoot?.contains(button("验证发布包 · 运行中"))).toBe(true);
    expect(strip()?.textContent).toContain("构建前端");
    expect(strip()?.textContent).toContain("侧栏回归");
    expect(strip()?.textContent).not.toContain("接口文档");
    await clickButton("展开/折叠：release");
    expect(button("验证发布包 · 运行中")).toBeNull();
    await clickButton("验证发布包 · 运行中 · release");
    expect(navigation.openAgent).toHaveBeenCalledWith(miniAgentRef);
    expect(button("验证发布包 · 运行中")).not.toBeNull();
    // 搜索或筛选时让位给结果列表，清空搜索后恢复。
    await search("release");
    expect(strip()).toBeUndefined();
    await search("");
    expect(strip()).not.toBeUndefined();
    await clickButton("隐藏实时状态");
    expect(strip()).toBeUndefined();
    expect(button("显示实时状态")?.getAttribute("aria-expanded")).toBe("false");
    expect(mocks.writeDevicePreference).toHaveBeenLastCalledWith(
      JSON.stringify(["a", "sidebar-v2", "live-strip"]),
      "false",
    );
    await dispose();
  });

  it("全部折叠 / 全部展开作用于所有分区与已置顶区域", async () => {
    const { button, clickButton, dispose } = await renderView(['["b","w1"]']);
    await clickButton("全部折叠");
    expect(button("tom-product")?.getAttribute("aria-expanded")).toBe("false");
    expect(button("已置顶")?.getAttribute("aria-expanded")).toBe("false");
    expect(button("验证发布包 · 运行中")).toBeNull();
    await clickButton("全部展开");
    expect(button("tom-product")?.getAttribute("aria-expanded")).toBe("true");
    expect(button("已置顶")?.getAttribute("aria-expanded")).toBe("true");
    expect(button("全部折叠")).not.toBeNull();
    await dispose();
  });

  it("筛选菜单按状态多选，排序菜单可按名称排序工作区", async () => {
    mocks.writeDevicePreference.mockClear();
    const { container, clickButton, dispose } = await renderView();
    const tree = () => byTestId(container, "nav-branch-" + projectKey)?.textContent ?? "";
    await clickButton("筛选");
    await clickButton("异常");
    await clickButton("关闭菜单");
    expect(container.textContent).toContain("侧栏回归");
    expect(container.textContent).not.toContain("构建前端");
    await clickButton("清除");
    await clickButton("排序与视图");
    await clickButton("名称 Z→A");
    expect(tree()).toMatch(/release[\s\S]*api\/main/);
    await clickButton("名称 A→Z");
    expect(tree()).toMatch(/api\/main[\s\S]*release/);
    expect(mocks.writeDevicePreference).toHaveBeenCalledWith(
      JSON.stringify(["a", "sidebar-v2", "options"]),
      expect.stringContaining('"workspaceSort":"name-asc"'),
    );
    await dispose();
  });

  it("未读筛选只显示未读会话，关闭后恢复全部会话", async () => {
    const { container, clickButton, dispose } = await renderView();
    const session = (title: string) =>
      container.querySelector(`button[aria-label^="${title} ·"]`) as HTMLButtonElement | null;
    await act(async () => {
      mocks.observers.get("a")?.update({
        type: "agent_update",
        payload: {
          kind: "upsert",
          agent: {
            hostId: "a",
            workspaceId: "w1",
            id: "2",
            title: "接口文档",
            status: "idle",
            requiresAttention: true,
            attentionReason: "finished",
          },
        },
      });
    });
    expect(session("接口文档")?.getAttribute("aria-label")).toBe("接口文档 · 已完成");
    expect(session("申请迁移")).not.toBeNull();
    expect(session("构建前端")).not.toBeNull();

    await clickButton("仅显示未读会话");
    expect(session("接口文档")?.getAttribute("aria-label")).toBe("接口文档 · 已完成");
    expect(session("申请迁移")).toBeNull();
    expect(session("构建前端")).toBeNull();
    expect(session("侧栏回归")).toBeNull();
    expect(session("更新说明")).toBeNull();
    expect(container.textContent).toContain("仅未读");

    await clickButton("显示全部会话");
    expect(session("接口文档")).not.toBeNull();
    expect(session("申请迁移")).not.toBeNull();
    expect(session("构建前端")).not.toBeNull();
    expect(session("侧栏回归")).not.toBeNull();
    expect(session("更新说明")).not.toBeNull();
    await dispose();
  });

  it("快捷键动作「聚焦侧栏搜索」把焦点移到搜索框", async () => {
    const { container, dispose } = await renderView();
    await act(async () => mocks.actionHandlers.get("focus-search")?.());
    expect(document.activeElement).toBe(container.querySelector("input"));
    await dispose();
  });
  it("底部显示默认折叠的「已归档」区域，普通搜索时隐藏", async () => {
    const { button, search, dispose } = await renderView();
    expect(button("已归档")?.getAttribute("aria-expanded")).toBe("false");
    await search("release");
    expect(button("已归档")).toBeNull();
    await dispose();
  });

  it("按项目、工作区、会话键为导航树行绘制颜色边框", async () => {
    configureEntryMarks(undefined);
    await setEntryMark(projectEntryMarkKeys(projectKey), "blue");
    await setEntryMark([workspaceEntryMarkKey("a", "w1")], "green");
    await setEntryMark([sessionEntryMarkKey("a", "1")], "coral");
    const { container, selectMode, dispose } = await renderView();
    try {
      await selectMode("项目");
      const borders = [...container.querySelectorAll('[data-testid="entry-color-border"]')];
      expect(borders).toHaveLength(3);
      const rowTexts = borders.map((border) => border.parentElement?.textContent ?? "");
      expect(rowTexts.some((text) => text.includes("tom-product"))).toBe(true);
      expect(rowTexts.some((text) => text.includes("main"))).toBe(true);
      expect(rowTexts.some((text) => text.includes("申请迁移"))).toBe(true);

      // 修改无关条目（如其他主机上的 bot）颜色标记时，顶层 NavigationView 不应全树重渲染。
      const sortSpy = vi.spyOn(sorting, "sortWorkspaces");
      await act(async () => {
        await setEntryMark(["bot:other:b-1"], "teal");
      });
      expect(sortSpy).not.toHaveBeenCalled();
      expect(container.querySelectorAll('[data-testid="entry-color-border"]')).toHaveLength(3);

      // 修改当前树内另一条会话的颜色标记时，顶层树依然不重渲染，仅该行自身绘制边框。
      await act(async () => {
        await setEntryMark([sessionEntryMarkKey("a", "2")], "pink");
      });
      expect(sortSpy).not.toHaveBeenCalled();
      const updated = [...container.querySelectorAll('[data-testid="entry-color-border"]')];
      expect(updated).toHaveLength(4);
      expect(
        updated.some((border) => border.parentElement?.textContent?.includes("接口文档")),
      ).toBe(true);
    } finally {
      await dispose();
      resetEntryMarks();
    }
  });
});
