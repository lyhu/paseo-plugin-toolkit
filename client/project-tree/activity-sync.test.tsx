// @vitest-environment jsdom

import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { claimActivityRoute, resetActivityRoutesForTest } from "../activity-tabs/routes";
import { registerActivityTab } from "../activity-tabs/sdk";
import { ActivityRail } from "./activity-rail";
import { ActivitySidebar } from "./activity-sidebar";
import { writeActivitySyncEnabled } from "./navigation-device";

const state = vi.hoisted(() => ({
  prefs: new Map<string, string>(),
  toast: vi.fn(),
  api: {},
  settings: {
    status: "ready",
    values: { botsEnabled: true, bots: [{ id: "bot", name: "助手", archived: false }] },
  },
  workspaces: [
    {
      hostId: "local",
      id: "older",
      projectId: "project",
      background: false,
      archivingAt: null,
      lastPromptAt: "2026-01-01T00:00:00Z",
    },
    {
      hostId: "local",
      id: "recent",
      projectId: "project",
      background: false,
      archivingAt: null,
      lastPromptAt: "2026-02-01T00:00:00Z",
    },
  ],
}));

vi.mock("../platform/paseo/agent-directory", () => ({ observeAgents: () => () => {} }));
vi.mock("react-native", () => ({
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Platform: { OS: "web" },
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useHosts: () => [],
  usePaseo: () => state.api,
  useWorkspaces: (query?: {
    where?: (workspace: (typeof state.workspaces)[number]) => boolean;
    orderBy?: (
      a: (typeof state.workspaces)[number],
      b: (typeof state.workspaces)[number],
    ) => number;
  }) => {
    const list = state.workspaces.filter(query?.where ?? (() => true));
    return query?.orderBy ? [...list].sort(query.orderBy) : list;
  },
  useSettings: () => state.settings,
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon",
  useToast: () => ({ show: state.toast }),
}));
vi.mock("../bots/BotsSurface", () => ({ BotsSurface: () => "Bots 列表" }));
vi.mock("../ui/tooltip", () => ({ tooltip: () => ({}) }));
vi.mock("./device", () => ({
  readDevicePreference: (key: string) => state.prefs.get(key) ?? null,
  writeDevicePreference: (key: string, value: string) => void state.prefs.set(key, value),
  loadDevicePreferences: async () => {},
}));

type Active = { workspace: { hostId: string; id: string } | null };
let tree: ReactTestRenderer | undefined;
let active: Active;
const open = vi.fn();
const openWorkspace = vi.fn();

function sidebar(compact = false) {
  return (
    <ActivitySidebar
      local={{ id: "local", label: "本机" }}
      theme={{ colors: {} } as never}
      layout={{ compact, platform: "web" }}
      open={open}
      dismiss={() => {}}
      active={active as never}
      sidebarNavigation={{ openWorkspace }}
    >
      全部项目
    </ActivitySidebar>
  );
}

async function mount(compact = false) {
  await act(async () => {
    tree = create(sidebar(compact));
  });
}

/** 模拟右侧工作区变化。 */
async function showWorkspace(workspace: Active["workspace"]) {
  active = { workspace };
  await act(async () => tree!.update(sidebar()));
}

const rail = () => tree!.root.findByType(ActivityRail).props;
const click = (id: string) => act(async () => rail().onSelect(id, { navigate: true }));
const altClick = (id: string) => act(async () => rail().onSelect(id, { navigate: false }));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.prefs.clear();
  state.toast.mockReset();
  open.mockReset();
  openWorkspace.mockReset();
  resetActivityRoutesForTest();
  active = { workspace: { hostId: "local", id: "older" } };
});

afterEach(async () => {
  await act(async () => tree?.unmount());
  tree = undefined;
  vi.unstubAllGlobals();
});

it("点击页签恢复其上次的右侧内容，并只提示一次", async () => {
  await mount();
  expect(rail().selectedId).toBe("projects");

  await click("bots");
  expect(rail().selectedId).toBe("bots");
  expect(open).toHaveBeenCalledExactlyOnceWith({ screenId: "bots" });
  expect(state.toast).toHaveBeenCalledTimes(1);

  // Bots 页面声明归属后，记住所在会话。
  let release = () => {};
  await act(async () => {
    release = claimActivityRoute("bots", {
      screenId: "bot-chat",
      params: { botId: "bot", chatId: "chat", prompt: "草稿" },
    });
  });
  await showWorkspace(null);

  await click("projects");
  expect(openWorkspace).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ hostId: "local", id: "older" }),
  );
  await act(async () => release());
  await showWorkspace({ hostId: "local", id: "older" });
  expect(rail().selectedId).toBe("projects");

  await click("bots");
  expect(open).toHaveBeenLastCalledWith({
    screenId: "bot-chat",
    params: { botId: "bot", chatId: "chat" },
  });
  expect(state.toast).toHaveBeenCalledTimes(1);
});

it("没有记忆时项目页签打开最近活跃的工作区；右侧已属于该页签时不导航", async () => {
  active = { workspace: null };
  await mount();
  await altClick("bots");
  await click("projects");
  expect(openWorkspace).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "recent" }));

  await showWorkspace({ hostId: "local", id: "recent" });
  openWorkspace.mockReset();
  await click("projects");
  expect(openWorkspace).not.toHaveBeenCalled();
});

it("Alt 点击只切换左侧；再次点击当前页签时恢复右侧", async () => {
  await mount();
  await altClick("bots");
  expect(rail().selectedId).toBe("bots");
  expect(open).not.toHaveBeenCalled();
  expect(state.toast).not.toHaveBeenCalled();

  await click("bots");
  expect(open).toHaveBeenCalledExactlyOnceWith({ screenId: "bots" });
});

it("右侧归属变化时左侧跟随，持续状态和恢复窗口内的中间归属不触发", async () => {
  await mount();
  let release = () => {};
  await act(async () => {
    release = claimActivityRoute("bots");
  });
  expect(rail().selectedId).toBe("bots");

  // 归属不变时（持续状态）不改动左侧。
  await altClick("projects");
  await showWorkspace({ hostId: "local", id: "recent" });
  expect(rail().selectedId).toBe("projects");

  // 恢复 Bots 期间，右侧短暂经过其他归属不翻转左侧。
  await act(async () => release());
  await click("bots");
  expect(open).toHaveBeenCalledTimes(1);
  await showWorkspace(null);
  await showWorkspace({ hostId: "local", id: "older" });
  expect(rail().selectedId).toBe("bots");

  // 预期归属到达后恢复正常跟随。
  await act(async () => {
    release = claimActivityRoute("bots");
  });
  await act(async () => release());
  expect(rail().selectedId).toBe("projects");
});

it("紧凑布局或关闭设置时只切换左侧", async () => {
  await mount(true);
  await click("bots");
  expect(rail().selectedId).toBe("bots");
  expect(open).not.toHaveBeenCalled();
  await act(async () => tree?.unmount());

  writeActivitySyncEnabled("local", false);
  await mount();
  await click("projects");
  await click("bots");
  expect(open).not.toHaveBeenCalled();
  expect(openWorkspace).not.toHaveBeenCalled();
  expect(rail().onSelectOnly).toBeUndefined();
});

it("扩展页签通过 onSelect 恢复，claim 声明右侧归属", async () => {
  const onSelect = vi.fn();
  const tab = registerActivityTab("monitor", {
    id: "logs",
    title: "日志",
    icon: "Book",
    Component: () => null,
    onSelect,
  });
  try {
    await mount();
    await click("monitor.logs");
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ reason: "click" });

    await altClick("projects");
    let release = () => {};
    await act(async () => {
      release = tab.claim();
    });
    // 扩展页面声明归属后，左侧跟随到扩展页签。
    expect(rail().selectedId).toBe("monitor.logs");
    await act(async () => release());
  } finally {
    await act(async () => tab.dispose());
  }
});
