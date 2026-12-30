// @vitest-environment jsdom

import { lazy, Suspense, useEffect, type ComponentProps } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { BOT_LABEL } from "../../shared/bots/bot";
import type { Listener } from "../platform/paseo/agent-directory";
import { registerActivityTab } from "../activity-tabs/sdk";
import { ActivityRail } from "./activity-rail";
import { ActivitySidebar, type ActivityContribution } from "./activity-sidebar";
const state = vi.hoisted(() => ({
  enabled: true,
  saved: "",
  layout: "",
  bots: [{ id: "bot", archived: false }],
  workspaces: [
    {
      hostId: "local",
      id: "workspace",
      projectId: "project",
      background: false,
      archivingAt: null,
    },
    {
      hostId: "local",
      id: "background-workspace",
      projectId: "project",
      background: true,
      archivingAt: null,
    },
  ] as Array<{
    hostId: string;
    id: string;
    projectId: string | null;
    background: boolean;
    archivingAt: string | null;
  }>,
}));
const localApi = {};
let directory: Listener;
vi.mock("../platform/paseo/agent-directory", () => ({
  observeAgents: (_api: unknown, listener: Listener) => {
    directory = listener;
    return () => {};
  },
}));
vi.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Platform: { OS: "web" },
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useHosts: () => [],
  usePaseo: () => localApi,
  useWorkspaces: (query?: { where?: (workspace: (typeof state.workspaces)[number]) => boolean }) =>
    state.workspaces.filter(query?.where ?? (() => true)),
  useSettings: () => ({
    status: "ready",
    values: { botsEnabled: state.enabled, bots: state.bots },
  }),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon",
  useToast: () => ({ show: () => {} }),
}));
vi.mock("../bots/BotsSurface", () => ({ BotsSurface: () => "Bots 列表" }));
vi.mock("../ui/tooltip", () => ({ tooltip: () => ({}) }));
vi.mock("./device", () => ({
  readDevicePreference: (key: string) =>
    key.includes("activity-layout") ? state.layout : state.saved,
  writeDevicePreference: (key: string, value: string) => {
    if (key.includes("activity-layout")) state.layout = value;
    else state.saved = value;
  },
  loadDevicePreferences: async () => {},
}));
it("活动栏切换保留两侧视图，恢复上次选择，禁用后回到项目", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const open = vi.fn();
  const collect = vi.fn();
  window.addEventListener("paseo-activities:collect", collect);
  const render = () => (
    <ActivitySidebar
      local={{ id: "local", label: "本机" }}
      theme={{ colors: {} } as never}
      layout={{ compact: false, platform: "web" }}
      open={open}
    >
      全部项目
    </ActivitySidebar>
  );
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = create(render());
    });
    const tab = (id: string) => tree.root.findByProps({ testID: "activity-" + id });
    const selected = (id: string) => tab(id).props.accessibilityState.selected;
    expect(tree.root.findByProps({ accessibilityRole: "tablist" }).children).toEqual([
      tab("bots"),
      tab("projects"),
    ]);
    expect(collect).not.toHaveBeenCalled();
    const badge = (id: string) =>
      tree.root.findByType(ActivityRail).props.items.find((item: { id: string }) => item.id === id)
        .badge;
    expect(badge("bots")).toBeUndefined();
    const chat = {
      id: "chat",
      workspaceId: "workspace",
      labels: { [BOT_LABEL]: "bot" },
      status: "idle",
      requiresAttention: true,
      attentionReason: "finished",
    };
    await act(async () => {
      directory.upsert({ ...chat, id: "project", labels: {} } as never);
      directory.upsert({ ...chat, id: "hidden", labels: {}, background: true } as never);
      directory.upsert({
        ...chat,
        id: "background",
        labels: {},
        workspaceId: "background-workspace",
      } as never);
      directory.upsert(chat as never);
      directory.upsert(chat as never);
      directory.upsert({ ...chat, id: "second" } as never);
      directory.upsert({
        ...chat,
        id: "orphan",
        labels: { [BOT_LABEL]: "removed-bot" },
      } as never);
    });
    expect(badge("projects")).toEqual({ count: 1 });
    expect(badge("bots")).toEqual({ count: 2 });
    await act(async () => directory.remove("second"));
    expect(badge("bots")).toEqual({ count: 1 });
    await act(async () => directory.upsert({ ...chat, requiresAttention: false } as never));
    expect(badge("bots")).toBeUndefined();
    expect(badge("projects")).toEqual({ count: 1 });
    await act(async () => directory.remove("project"));
    expect(badge("projects")).toBeUndefined();
    expect(selected("projects")).toBe(true);
    await act(async () => tab("bots").props.onPress());
    expect(selected("bots")).toBe(true);
    expect(state.saved).toBe("bots");
    const panel = tree.root.findByProps({ testID: "view-bots" });
    await act(async () => tab("projects").props.onPress());
    expect(panel.props.style.display).toBe("none");
    await act(async () => tab("bots").props.onPress());
    expect(open).not.toHaveBeenCalled();
    await act(async () => tree.unmount());
    await act(async () => {
      tree = create(render());
    });
    expect(selected("bots")).toBe(true);
    state.enabled = false;
    await act(async () => tree.update(render()));
    expect(tree.root.findAllByProps({ testID: "activity-bots" })).toHaveLength(0);
    expect(selected("projects")).toBe(true);
    expect(tree.root.findAllByProps({ testID: "view-bots" })).toHaveLength(0);
  } finally {
    await act(async () => tree?.unmount());
    window.removeEventListener("paseo-activities:collect", collect);
    vi.unstubAllGlobals();
  }
});

it("收集扩展活动，切换时保留面板，注销时卸载，重新注册后恢复选择", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.enabled = true;
  state.saved = "projects";
  const theme = { colors: {} } as ComponentProps<typeof ActivitySidebar>["theme"];
  const layout = { compact: true, platform: "web" } as const;
  const dismiss = vi.fn();
  const mounted = vi.fn();
  const unmounted = vi.fn();
  const Component = vi.fn<(props: ComponentProps<ActivityContribution["Component"]>) => string>(
    function ExampleActivity() {
      useEffect(() => {
        mounted();
        return unmounted;
      }, []);
      return "扩展面板";
    },
  );
  let disposeOnCollect = false;
  const collect = vi.fn((event: Event) => {
    const { add } = (event as CustomEvent<{ add(activity: ActivityContribution): void }>).detail;
    add({ id: "example-activity", label: "缺少组件" } as ActivityContribution);
    add({ id: "example-activity", label: "扩展", icon: "LayoutList", Component });
    if (disposeOnCollect) {
      window.removeEventListener("paseo-activities:collect", collect);
      window.dispatchEvent(new Event("paseo-activities:changed"));
    }
  });
  const change = () =>
    act(async () => {
      window.dispatchEvent(new Event("paseo-activities:changed"));
    });
  let tree!: ReactTestRenderer;
  try {
    window.addEventListener("paseo-activities:collect", collect);
    await act(async () => {
      tree = create(
        <ActivitySidebar
          dismiss={dismiss}
          local={{ id: "local", label: "本机" }}
          theme={theme}
          layout={layout}
          open={vi.fn()}
        >
          全部项目
        </ActivitySidebar>,
      );
    });
    const tab = (id: string) => tree.root.findByProps({ testID: "activity-" + id });
    const selected = (id: string) => tab(id).props.accessibilityState.selected;
    const activity = () => tab("example-activity");
    expect(collect).toHaveBeenCalledTimes(1);
    expect(tree.root.findByProps({ accessibilityRole: "tablist" }).children).toEqual([
      activity(),
      tab("bots"),
      tab("projects"),
    ]);
    expect(activity().props.accessibilityLabel).toBe("扩展");
    expect(Component).not.toHaveBeenCalled();

    await act(async () => activity().props.onPress());
    expect(selected("example-activity")).toBe(true);
    expect(state.saved).toBe("example-activity");
    expect(Component.mock.lastCall?.[0]).toEqual({ theme, layout, dismiss });
    expect(mounted).toHaveBeenCalledTimes(1);

    await act(async () => tab("bots").props.onPress());
    expect(tree.root.findByProps({ testID: "view-example-activity" }).props.style.display).toBe(
      "none",
    );
    await act(async () => activity().props.onPress());
    await change();
    expect(selected("example-activity")).toBe(true);
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();

    window.removeEventListener("paseo-activities:collect", collect);
    await change();
    expect(tree.root.findAllByProps({ testID: "activity-example-activity" })).toHaveLength(0);
    expect(unmounted).toHaveBeenCalledTimes(1);
    expect(selected("projects")).toBe(true);
    expect(state.saved).toBe("example-activity");

    window.addEventListener("paseo-activities:collect", collect);
    await change();
    expect(selected("example-activity")).toBe(true);
    expect(mounted).toHaveBeenCalledTimes(2);

    disposeOnCollect = true;
    await change();
    expect(tree.root.findAllByProps({ testID: "activity-example-activity" })).toHaveLength(0);
    expect(unmounted).toHaveBeenCalledTimes(2);
    await act(async () => tab("projects").props.onPress());
    expect(state.saved).toBe("projects");

    disposeOnCollect = false;
    window.addEventListener("paseo-activities:collect", collect);
    await change();
    expect(selected("projects")).toBe(true);
    expect(mounted).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => tree?.unmount());
    await change();
    window.removeEventListener("paseo-activities:collect", collect);
    vi.unstubAllGlobals();
  }
  expect(unmounted).toHaveBeenCalledTimes(2);
  expect(collect).toHaveBeenCalledTimes(5);
});

function sidebar() {
  return (
    <ActivitySidebar
      dismiss={vi.fn()}
      local={{ id: "local", label: "本机" }}
      theme={{ colors: {} } as never}
      layout={{ compact: false, platform: "web" }}
      open={vi.fn()}
    >
      全部项目
    </ActivitySidebar>
  );
}

it("v1 迁移选择和顺序，隐藏阻止激活，卸载重装恢复偏好，重置后可以重新激活", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.enabled = true;
  state.saved = "old-logs";
  state.layout = JSON.stringify({ order: ["projects", "old-logs", "bots"], hidden: [] });
  const mounted = vi.fn();
  function Panel() {
    useEffect(() => {
      mounted();
    }, []);
    return "监控";
  }
  const register = () =>
    registerActivityTab("monitor", {
      id: "logs",
      legacyId: "old-logs",
      title: "日志",
      icon: "Book",
      Component: Panel,
    });
  let tab = register();
  let tree!: ReactTestRenderer;
  const rail = () => tree.root.findByType(ActivityRail).props;
  try {
    await act(async () => {
      tree = create(sidebar());
    });
    expect(rail().visibleIds).toEqual(["projects", "monitor.logs", "bots"]);
    expect(rail().selectedId).toBe("monitor.logs");
    // 发现仍在进行，不能提前覆盖可能被其他插件使用的旧标识。
    expect(state.saved).toBe("old-logs");
    let other!: ReturnType<typeof registerActivityTab>;
    await act(async () => {
      other = registerActivityTab("other", {
        id: "logs",
        legacyId: "old-logs",
        title: "另一份日志",
        icon: "Book",
        Component: () => null,
      });
    });
    try {
      expect(rail().selectedId).toBe("projects");
    } finally {
      await act(async () => other.dispose());
    }
    await act(async () => rail().onSelect("monitor.logs"));
    expect(state.saved).toBe("monitor.logs");
    expect(JSON.parse(state.layout).order).toEqual(rail().visibleIds);
    await act(async () => tab.update({ title: "日志详情", badge: { count: 121 } }));
    expect(
      tree.root.findByProps({ testID: "activity-monitor.logs" }).props.accessibilityLabel,
    ).toBe("日志详情");
    expect(tree.root.findAllByType("Text" as never).some((x) => x.children.includes("99+"))).toBe(
      true,
    );
    expect(mounted).toHaveBeenCalledTimes(1);
    // 同批次重新加载使用相同组件的插件也必须释放上一个实例。
    await act(async () => {
      tab.dispose();
      tab = register();
    });
    expect(mounted).toHaveBeenCalledTimes(2);
    await act(async () => rail().onMove("bots", "projects"));
    expect(rail().visibleIds).toEqual(["bots", "projects", "monitor.logs"]);
    await act(async () => rail().onToggle("monitor.logs"));
    expect(rail().selectedId).toBe("projects");
    expect(tab.activate()).toBe(false);
    await act(async () => tab.dispose());
    await act(async () => {
      tab = register();
    });
    expect(rail().visibleIds).toEqual(["bots", "projects"]);
    await act(async () => tree.unmount());
    await act(async () => {
      tree = create(sidebar());
    });
    expect(rail().visibleIds).toEqual(["bots", "projects"]);
    await act(async () => rail().onReset());
    expect(rail().visibleIds).toEqual(["monitor.logs", "bots", "projects"]);
    await act(async () => {
      expect(tab.activate()).toBe(true);
    });
    expect(rail().selectedId).toBe("monitor.logs");
    await act(async () => tab.dispose());
    expect(rail().selectedId).toBe("projects");
    await act(async () => {
      tab = register();
      expect(tab.activate()).toBe(true);
    });
    expect(rail().selectedId).toBe("monitor.logs");
  } finally {
    await act(async () => tree?.unmount());
    tab.dispose();
    state.layout = "";
    vi.unstubAllGlobals();
  }
});

it("扩展渲染失败只影响该页签，内置页签可用，重试无需重新注册", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.enabled = true;
  state.saved = "sample.errors";
  let broken = true;
  const tab = registerActivityTab("sample", {
    id: "errors",
    title: "示例",
    icon: "Book",
    Component: () => {
      if (broken) throw new Error("模拟扩展异常");
      return "已恢复";
    },
  });
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = create(sidebar());
    });
    const panel = () => tree.root.findByProps({ testID: "view-sample.errors" });
    const retry = () => panel().findByProps({ accessibilityRole: "button" });
    expect(retry()).toBeDefined();
    await act(async () => tree.root.findByProps({ testID: "activity-projects" }).props.onPress());
    expect(panel().props.style.display).toBe("none");
    await act(async () => {
      expect(tab.activate()).toBe(true);
    });
    broken = false;
    await act(async () => retry().props.onPress());
    expect(panel().findAllByProps({ accessibilityRole: "button" })).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).toContain("已恢复");
    await act(async () => tree.unmount());
    expect(tab.activate()).toBe(false);
  } finally {
    await act(async () => tree?.unmount());
    tab.dispose();
    vi.unstubAllGlobals();
  }
});

it("同批次连续激活后，重开时恢复最后选中的页签", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.saved = "sample.a";
  const register = (id: string) =>
    registerActivityTab("sample", { id, title: id, icon: "Book", Component: () => null });
  const a = register("a");
  const b = register("b");
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = create(sidebar());
    });
    await act(async () => {
      expect(b.activate()).toBe(true);
      expect(a.activate()).toBe(true);
    });
    expect(tree.root.findByType(ActivityRail).props.selectedId).toBe(a.id);
    await act(async () => tree.unmount());
    await act(async () => {
      tree = create(sidebar());
    });
    expect(tree.root.findByType(ActivityRail).props.selectedId).toBe(a.id);
  } finally {
    await act(async () => tree?.unmount());
    a.dispose();
    b.dispose();
    vi.unstubAllGlobals();
  }
});

it("扩展异步加载期间仍可切换到项目", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.saved = "sample.pending";
  const tab = registerActivityTab("sample", {
    id: "pending",
    title: "异步",
    icon: "Book",
    Component: lazy(() => new Promise<never>(() => {})),
  });
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = create(<Suspense fallback="宿主等待">{sidebar()}</Suspense>);
    });
    expect(JSON.stringify(tree.toJSON())).not.toContain("宿主等待");
    await act(async () => tree.root.findByProps({ testID: "activity-projects" }).props.onPress());
    expect(tree.root.findByType(ActivityRail).props.selectedId).toBe("projects");
  } finally {
    await act(async () => tree?.unmount());
    tab.dispose();
    vi.unstubAllGlobals();
  }
});
