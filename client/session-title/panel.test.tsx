// @vitest-environment jsdom
import { createElement, act, useSyncExternalStore, type ReactNode } from "react";
import { createRequire } from "node:module";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import type { PaseoAgent } from "@getpaseo/client";
const { createRoot } = createRequire(import.meta.url)("react-dom/client") as {
  createRoot(node: Element): { render(node: ReactNode): void; unmount(): void };
};
const api = vi.hoisted(() => ({
  call: vi.fn(),
  list: vi.fn(),
  statuses: [] as Array<{
    agentId: string;
    at: string;
    phase: string;
    jobId?: string;
    error?: string | null;
    failureId?: string;
  }>,
  copy: vi.fn(async (_text: string) => {}),
  layout: {
    state: { tabs: [], focusedTabId: null } as {
      tabs: Array<{ id: string; panelId: string; params: Record<string, string> }>;
      focusedTabId: string | null;
    },
    listeners: new Set<() => void>(),
  },
  pins: {
    snapshot: { ids: [] as string[], revision: "0" },
    saves: [] as string[][],
    listeners: new Set<() => void>(),
  },
}));
function focusTab(focusedTabId: string | null) {
  api.layout.state = {
    focusedTabId,
    tabs: [
      { id: "tab-old", panelId: "paseo/agent", params: { agentId: "old" } },
      { id: "tab-new", panelId: "paseo/agent", params: { agentId: "new" } },
      { id: "tab-file", panelId: "paseo/file", params: { path: "a.ts" } },
    ],
  };
  for (const listener of api.layout.listeners) listener();
}
vi.mock("react-native", () => ({
  ActivityIndicator: () => createElement("span", { role: "progressbar" }),
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Modal: ({ visible, children }: { visible: boolean; children: ReactNode }) =>
    visible ? createElement("div", null, children) : null,
  View: ({
    children,
    style,
    onPointerEnter,
    onPointerLeave,
    accessibilityRole,
    role,
    testID,
  }: {
    children: ReactNode;
    style?: object;
    onPointerEnter?(): void;
    onPointerLeave?(): void;
    accessibilityRole?: string;
    role?: string;
    testID?: string;
  }) =>
    createElement(
      "div",
      {
        style,
        onPointerEnter,
        onPointerLeave,
        role: role ?? accessibilityRole,
        "data-testid": testID,
      },
      children,
    ),
  Text: ({
    children,
    style,
    onPress,
    accessibilityLabel,
    testID,
  }: {
    children: ReactNode;
    style?: object;
    onPress?(): void;
    accessibilityLabel?: string;
    testID?: string;
  }) =>
    onPress
      ? createElement("a", { style, onClick: onPress, "aria-label": accessibilityLabel }, children)
      : createElement("span", { style, "data-testid": testID }, children),
  Platform: { select: (options: { default?: unknown }) => options.default },
  ScrollView: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  Pressable: ({
    children,
    disabled,
    onPress,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    testID,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onPress(): void;
    accessibilityLabel?: string;
    accessibilityRole?: string;
    accessibilityState?: { selected?: boolean; disabled?: boolean };
    testID?: string;
  }) =>
    createElement(
      "button",
      {
        disabled,
        onClick: onPress,
        "aria-label": accessibilityLabel,
        "aria-selected": accessibilityState?.selected,
        role: accessibilityRole,
        "data-testid": testID,
      },
      children,
    ),
  TextInput: ({
    value,
    placeholder,
    onChangeText,
  }: {
    value: string;
    placeholder: string;
    onChangeText(value: string): void;
  }) =>
    createElement("input", {
      value,
      placeholder,
      onInput: (event: { currentTarget: { value: string } }) =>
        onChangeText(event.currentTarget.value),
    }),
  FlatList: ({
    data,
    renderItem,
    ListEmptyComponent,
  }: {
    data: PaseoAgent[];
    renderItem(input: { item: PaseoAgent; index: number }): ReactNode;
    ListEmptyComponent: ReactNode;
  }) =>
    createElement(
      "section",
      null,
      data.length ? data.map((item, index) => renderItem({ item, index })) : ListEmptyComponent,
    ),
}));
vi.mock("@getpaseo/plugin/client/react-native", () => ({
  Icon: ({ name }: { name: string }) => createElement("span", { "data-icon": name }),
  copyText: api.copy,
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: ({ name }: { name: string }) => createElement("span", { "data-icon": name }),
  useToast: () => ({ show: vi.fn(), error: vi.fn() }),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  usePaseo: () => ({ agents: { list: api.list } }),
  useSettings: () => {
    const snapshot = useSyncExternalStore(
      (listener) => {
        api.pins.listeners.add(listener);
        return () => api.pins.listeners.delete(listener);
      },
      () => api.pins.snapshot,
    );
    return {
      status: "ready",
      values: { agentIds: snapshot.ids },
      revision: snapshot.revision,
      saving: false,
      saveError: null,
      save: async (values: { agentIds: string[] }, revision: string) => {
        if (revision !== api.pins.snapshot.revision) return false;
        api.pins.saves.push(values.agentIds);
        api.pins.snapshot = {
          ids: values.agentIds,
          revision: String(Number(revision) + 1),
        };
        for (const listener of api.pins.listeners) listener();
        return true;
      },
      reset: async () => true,
      reload: async () => {},
    };
  },
  useRpc: (contract: { name: string }) => (input: unknown) => api.call(contract.name, input),
  useWorkspaceLayout: (_workspaceId: string, selector: (state: unknown) => unknown) =>
    selector(
      useSyncExternalStore(
        (listener) => {
          api.layout.listeners.add(listener);
          return () => api.layout.listeners.delete(listener);
        },
        () => api.layout.state,
      ),
    ),
}));
vi.mock("../platform/i18n", () => ({
  useLocale: () => "zh-CN",
  tr: (text: string, values?: Record<string, string | number>) =>
    text.replace(/\{(\d+)\}/g, (_, key) => String(values?.[key] ?? "")),
}));
import { SessionTitlePanel } from "./panel";
import {
  dismissSessionArchiveUndo,
  readSessionArchiveUndo,
  showSessionArchiveUndo,
} from "./archive-undo";
import { getEntryMarkColor, resetEntryMarks } from "../entry-color/store";
import { sessionEntryMarkKey } from "../../shared/entry-marks/contracts";
let root: ReturnType<typeof createRoot> | undefined;
let cache: QueryClient;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  resetEntryMarks();
  dismissSessionArchiveUndo();
  cache?.clear();
  document.body.innerHTML = "";
  vi.clearAllMocks();
  api.statuses = [];
  api.layout.state = { tabs: [], focusedTabId: null };
  api.layout.listeners.clear();
  api.pins.snapshot = { ids: [], revision: "0" };
  api.pins.saves = [];
  api.pins.listeners.clear();
});
const entries = [
  {
    id: "old",
    workspaceId: "w",
    title: "会员续费",
    createdAt: "2026-10-24T10:00:00Z",
    lastUserMessageAt: "2026-10-24T12:00:00Z",
    updatedAt: "2026-10-26T12:00:00Z",
    archivedAt: "2026-10-25",
    status: "closed",
  },
  {
    id: "new",
    workspaceId: "w",
    title: "订单退款",
    createdAt: "2026-10-26T10:00:00Z",
    lastUserMessageAt: "2026-10-26T11:00:00Z",
    updatedAt: "2026-10-26T11:00:00Z",
    archivedAt: null,
    status: "idle",
  },
  {
    id: "foreign",
    workspaceId: "other",
    title: "其他空间",
    createdAt: "2026-10-26T13:00:00Z",
    lastUserMessageAt: null,
    updatedAt: "2026-10-26T13:00:00Z",
    status: "idle",
  },
] as PaseoAgent[];
async function mount(compact = false, dark = false, platform = "web") {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  api.list.mockResolvedValue({
    entries: entries.map((agent) => ({ agent })),
    pageInfo: { nextCursor: null },
  });
  api.call.mockImplementation(async (name: string, input: { agentId: string }) => {
    if (name === "session-title.turns") return { count: input.agentId === "new" ? 12 : null };
    if (name === "session-title.list") return api.statuses;
    if (name === "session-title.start") {
      const at = new Date().toISOString();
      api.statuses = [{ agentId: input.agentId, at, phase: "reading" }];
      return { id: "job", phase: "reading", at };
    }
    throw new Error("unexpected RPC");
  });
  cache = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
  const openAgent = vi.fn();
  const props = {
    workspaceId: "w",
    params: {},
    host: { id: "host" },
    layout: { compact, platform },
    navigation: { openAgent },
    theme: {
      colors: {
        foreground: dark ? "#eeeeee" : "#111111",
        foregroundMuted: "#888888",
        surface0: dark ? "#222222" : "#ffffff",
        surface1: "#333333",
        accent: "#0055cc",
        accentForeground: "#ffffff",
        border: "#777777",
        statusDanger: "#cc0000",
      },
    },
  } as unknown as PluginWorkspacePanelProps;
  await act(async () => {
    root!.render(
      <QueryClientProvider client={cache}>
        <SessionTitlePanel {...props} />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return { node, openAgent };
}
it.each([
  [false, false],
  [true, true],
])(
  "renders all workspace sessions sorted by activity in compact=%s dark=%s",
  async (compact, dark) => {
    const { node } = await mount(compact, dark);
    expect(node.querySelector('[data-testid="toolkit-session-list-count"]')?.textContent).toBe("2");
    expect(node.textContent).not.toContain("其他空间");
    expect(node.textContent).toContain("12 轮");
    expect(node.textContent).toContain("— 轮");
    expect(node.textContent!.indexOf("订单退款")).toBeLessThan(
      node.textContent!.indexOf("会员续费"),
    );
    expect(node.textContent).not.toContain("命名记录");
    expect(node.textContent).not.toContain("会话摘要");
    expect(node.innerHTML).toContain(dark ? "rgb(238, 238, 238)" : "rgb(17, 17, 17)");
    expect(
      node.querySelector('[data-testid="toolkit-session-list-undo-dock"]')?.getAttribute("style"),
    ).toContain("height: 0");
    expect(
      api.call.mock.calls.every(
        ([method]) => method === "session-title.turns" || method === "session-title.list",
      ),
    ).toBe(true);
  },
);
it("归档提示停靠到会话列表，提示结束后立即重读列表", async () => {
  const { node } = await mount();
  const dock = node.querySelector('[data-testid="toolkit-session-list-undo-dock"]')!;
  const rect = (element: Element, top: number, left: number, width: number, height: number) => {
    Object.defineProperty(element, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        top,
        left,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON() {},
      }),
    });
  };
  rect(dock, 220, 480, 420, 0);

  const toast = document.createElement("div");
  const outer = document.createElement("div");
  outer.style.position = "absolute";
  outer.append(toast);
  toast.setAttribute("data-testid", "agent-archived-toast");
  document.body.append(outer);
  rect(outer, 80, 16, 900, 44);
  rect(toast, 80, 300, 300, 44);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });

  expect(outer.hasAttribute("data-toolkit-session-undo-host")).toBe(true);
  expect(dock.hasAttribute("data-toolkit-session-undo-active")).toBe(true);
  const before = api.list.mock.calls.length;
  outer.remove();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
  expect(api.list.mock.calls.length).toBeGreaterThan(before);
});
it("opens only on double press or the explicit open action, on the selected host", async () => {
  const { node, openAgent } = await mount();
  const row = node.querySelector<HTMLButtonElement>('button[aria-label="订单退款"]')!;
  await act(async () => row.click());
  expect(openAgent).not.toHaveBeenCalled();
  await act(async () => row.click());
  expect(openAgent).toHaveBeenCalledExactlyOnceWith({ agentId: "new", serverId: "host" });
  await hoverRow(node, "会员续费");
  await act(async () =>
    node.querySelector<HTMLButtonElement>('button[aria-label="打开会话：会员续费"]')!.click(),
  );
  expect(openAgent).toHaveBeenLastCalledWith({ agentId: "old", serverId: "host" });
});
it("filters archived sessions without opening a tab or requesting naming", async () => {
  const { node, openAgent } = await mount();
  await act(async () =>
    [...node.querySelectorAll("button")].find((button) => button.textContent === "已归档")!.click(),
  );
  expect(node.textContent).toContain("会员续费");
  expect(node.textContent).not.toContain("订单退款");
  await act(async () =>
    [...node.querySelectorAll("button")].find((button) => button.textContent === "进行中")!.click(),
  );
  expect(node.textContent).toContain("订单退款");
  expect(node.textContent).not.toContain("会员续费");
  expect(openAgent).not.toHaveBeenCalled();
  expect(
    api.call.mock.calls.every(
      ([method]) => method === "session-title.turns" || method === "session-title.list",
    ),
  ).toBe(true);
});
it("starts silent naming from the trailing icon without opening a conversation or diagnostics", async () => {
  const { node, openAgent } = await mount();
  await openActions(node);
  await act(async () => textButton(node, "生成标题").click());
  expect(api.call).toHaveBeenCalledWith("session-title.start", {
    agentId: "old",
    expectedTitle: "会员续费",
    workspaceId: "w",
  });
  expect(node.querySelector('[role="menu"]')).toBeNull();
  expect(openAgent).not.toHaveBeenCalled();
  expect(node.textContent).not.toContain("会话摘要");
});
it("searches session titles", async () => {
  const { node } = await mount();
  await act(async () => {
    const input = node.querySelector("input")!;
    input.value = "退款";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(node.textContent).toContain("订单退款");
  expect(node.textContent).not.toContain("会员续费");
});
it("uses a compact toolbar: filter tabs with the count on the active tab, then an icon refresh", async () => {
  const { node } = await mount();
  const toolbar = node.querySelector<HTMLElement>('[data-testid="toolkit-session-list-toolbar"]')!;
  expect(toolbar.style.flexDirection).toBe("row");
  expect(toolbar.style.height).toBe("36px");
  expect(
    [...toolbar.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
  ).toEqual(["全部", "进行中", "已归档", "刷新"]);
  const refresh = toolbar.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')!;
  expect(refresh.querySelector('[data-icon="RefreshCw"]')).not.toBeNull();
  expect(toolbar.querySelector('button[aria-label="全部"]')!.textContent).toBe("全部2");
  expect(node.textContent).not.toContain("会话列表（");
  expect(node.textContent).not.toContain("双击打开会话 · 轮次按用户提问统计");
  const before = api.list.mock.calls.length;
  await act(async () => refresh.click());
  expect(api.list.mock.calls.length).toBeGreaterThan(before);
});
it("clears the search from the inline clear button", async () => {
  const { node } = await mount();
  await act(async () => {
    const input = node.querySelector("input")!;
    input.value = "退款";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(node.textContent).not.toContain("会员续费");
  await act(async () =>
    node.querySelector<HTMLButtonElement>('button[aria-label="清除搜索"]')!.click(),
  );
  expect(node.textContent).toContain("会员续费");
  expect(node.querySelector('button[aria-label="清除搜索"]')).toBeNull();
});
async function updatePhase(phase: string) {
  api.statuses = api.statuses.map((entry) => ({ ...entry, phase }));
  await act(async () => {
    await cache.invalidateQueries({ queryKey: ["toolkit", "session-naming-status"] });
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}
it("keeps the spinner and disables repeat naming until the actual background task finishes", async () => {
  const { node } = await mount();
  await openActions(node);
  const button = () => node.querySelector<HTMLButtonElement>('[role="menu"] button')!;
  await act(async () => button().click());
  expect(node.querySelector('[role="menu"]')).toBeNull();
  await openActions(node);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(button().disabled).toBe(true);
  expect(button().textContent).toContain("总结对话");
  expect(button().querySelector('[role="progressbar"]')).not.toBeNull();
  await updatePhase("summarizing");
  expect(button().textContent).toContain("生成标题");
  expect(button().disabled).toBe(true);
  await act(async () => button().click());
  expect(api.call.mock.calls.filter(([name]) => name === "session-title.start")).toHaveLength(1);
  await updatePhase("done");
  expect(button().disabled).toBe(false);
  expect(button().querySelector('[role="progressbar"]')).toBeNull();
  expect(button().textContent).toBe("生成标题");
});
it("shows background failures and permits retry", async () => {
  const { node } = await mount();
  await openActions(node);
  const button = () => node.querySelector<HTMLButtonElement>('[role="menu"] button')!;
  await act(async () => button().click());
  await updatePhase("error");
  expect(node.textContent).toContain("命名失败，请重试。");
  await openActions(node);
  expect(button().disabled).toBe(false);
  await act(async () => button().click());
  expect(api.call.mock.calls.filter(([name]) => name === "session-title.start")).toHaveLength(2);
});
it("shows the failure message with an error icon that opens the failure details dialog", async () => {
  api.statuses = [
    {
      agentId: "new",
      at: new Date().toISOString(),
      phase: "error",
      jobId: "job-failed",
      error: "会话不可用，请刷新后重试。",
      failureId: "failure-a",
    },
  ];
  const { node } = await mount();
  const base = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (name: string, input: { agentId: string }) => {
    if (name === "session-title.failure")
      return {
        agentId: "new",
        jobId: "job-failed",
        failureId: "failure-a",
        at: "2026-12-29T10:14:21.621Z",
        source: "command",
        stage: "reading",
        reason: "session.unavailable",
        message: "会话不可用，请刷新后重试。",
        causes: [
          { name: "TitleFailureError", message: "会话不可用，请刷新后重试。" },
          { name: "DaemonConnectionError", message: "Caller-scoped context.paseo closed" },
        ],
        advice: "请重载 Toolkit 插件或重启 Paseo 后重试。",
        durationMs: 3,
        model: "deepseek-chat",
        endpoint: null,
        plugin: "0.8.1",
        platform: "darwin",
        logFile: "/home/.paseo/toolkit/session-title/failures.jsonl",
        logged: true,
        diagnostic: '{"id":"failure-a"}',
      };
    return base(name, input);
  });
  const failure = node.querySelector('[data-testid="toolkit-session-title-failure"]')!;
  expect(failure.textContent).toBe("命名失败：会话不可用，请刷新后重试。");
  const link = node.querySelector<HTMLButtonElement>(
    'button[aria-label="查看命名失败原因：订单退款"]',
  )!;
  expect(link.querySelector('[data-icon="CircleAlert"]')).not.toBeNull();
  await act(async () => link.click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(api.call).toHaveBeenCalledWith("session-title.failure", {
    agentId: "new",
    jobId: "job-failed",
  });
  const dialog = node.querySelector('[data-testid="toolkit-session-title-failure-dialog"]')!;
  expect(dialog.textContent).toContain("命名失败详情");
  expect(dialog.textContent).toContain("session.unavailable");
  expect(dialog.textContent).toContain(
    "└ DaemonConnectionError: Caller-scoped context.paseo closed",
  );
  expect(dialog.textContent).toContain("请重载 Toolkit 插件或重启 Paseo 后重试。");
  expect(dialog.textContent).toContain("手动命名 · 阶段：读取会话历史");
  expect(dialog.textContent).toContain("（耗时 3ms）");
  const button = (label: string) =>
    [...dialog.querySelectorAll("button")].find((entry) => entry.textContent === label)!;
  await act(async () => button("复制诊断信息").click());
  expect(api.copy).toHaveBeenCalledWith('{"id":"failure-a"}');
  await act(async () => button("重试").click());
  expect(node.querySelector('[data-testid="toolkit-session-title-failure-dialog"]')).toBeNull();
  expect(api.call.mock.calls.filter(([name]) => name === "session-title.start")).toHaveLength(1);
});
it("shows a copy error message when copying diagnostic info fails", async () => {
  api.statuses = [
    {
      agentId: "new",
      at: new Date().toISOString(),
      phase: "error",
      jobId: "job-failed",
      error: "会话不可用，请刷新后重试。",
      failureId: "failure-b",
    },
  ];
  const { node } = await mount();
  const base = api.call.getMockImplementation()!;
  api.call.mockImplementation(async (name: string, input: { agentId: string }) => {
    if (name === "session-title.failure")
      return {
        agentId: "new",
        jobId: "job-failed",
        failureId: "failure-b",
        at: "2026-12-29T10:14:21.621Z",
        source: "command",
        stage: "reading",
        reason: "session.unavailable",
        message: "会话不可用，请刷新后重试。",
        causes: [],
        advice: "请重试。",
        durationMs: 3,
        model: null,
        endpoint: null,
        plugin: "0.8.1",
        platform: "darwin",
        logFile: null,
        logged: false,
        diagnostic: '{"id":"failure-b"}',
      };
    return base(name, input);
  });
  api.copy.mockRejectedValueOnce(new Error("clipboard denied"));
  await act(async () =>
    node
      .querySelector<HTMLButtonElement>('button[aria-label="查看命名失败原因：订单退款"]')!
      .click(),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  const dialog = node.querySelector('[data-testid="toolkit-session-title-failure-dialog"]')!;
  const copyButton = [...dialog.querySelectorAll("button")].find(
    (entry) => entry.textContent === "复制诊断信息",
  )!;
  await act(async () => copyButton.click());
  await act(async () => {
    await Promise.resolve();
  });
  expect(api.copy).toHaveBeenCalledWith('{"id":"failure-b"}');
  expect(dialog.textContent).toContain("复制失败，请重试。");
  expect(dialog.textContent).not.toContain("已复制");
});
it("restores an already running naming status when the session list is reopened", async () => {
  api.statuses = [{ agentId: "old", at: new Date().toISOString(), phase: "summarizing" }];
  const { node } = await mount();
  const row = node.querySelector('button[aria-label="会员续费"]')!;
  expect(row.textContent).toContain("已归档");
  expect(row.lastElementChild!.textContent).toBe("正在生成标题...");
  expect(row.lastElementChild!.firstElementChild!.getAttribute("role")).toBe("progressbar");
  expect(row.lastElementChild!.previousElementSibling!.textContent).toContain("已归档");
  await openActions(node);
  const button = node.querySelector<HTMLButtonElement>('[role="menu"] button')!;
  expect(button.disabled).toBe(true);
  expect(button.textContent).toContain("生成标题");
  expect(api.call.mock.calls.some(([name]) => name === "session-title.start")).toBe(false);
  await updatePhase("done");
  expect(row.textContent).not.toContain("正在生成标题...");
  expect(row.querySelector('[role="progressbar"]')).toBeNull();
});
const textButton = (node: Element, text: string) =>
  [...node.querySelectorAll("button")].find((button) => button.textContent === text)!;
const rowOf = (node: Element, title: string) =>
  node.querySelector(`button[aria-label="${title}"]`)!.parentElement!.parentElement!;
async function hoverRow(node: Element, title: string) {
  await act(async () =>
    rowOf(node, title).dispatchEvent(new MouseEvent("pointerover", { bubbles: true })),
  );
}
async function leaveRow(node: Element, title: string) {
  await act(async () =>
    rowOf(node, title).dispatchEvent(
      new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
    ),
  );
}
const rowActions = (node: Element, title: string) =>
  [...rowOf(node, title).querySelectorAll("button")]
    .map((button) => button.getAttribute("aria-label"))
    .filter((label) => label !== title);
async function openActions(node: Element, title = "会员续费") {
  await hoverRow(node, title);
  await act(async () =>
    node.querySelector<HTMLButtonElement>(`button[aria-label="更多：${title}"]`)!.click(),
  );
}
it("puts all title actions in a dropdown and dismisses it by clicking outside", async () => {
  const { node } = await mount();
  expect(node.querySelector('[role="menu"]')).toBeNull();
  expect(node.textContent).not.toContain("生成标题");
  expect(node.textContent).not.toContain("复制标题");
  await openActions(node);
  const menu = node.querySelector('[role="menu"]')!;
  const paletteOf = (element: Element) =>
    element.closest('[data-testid="entry-color-palette"]') !== null;
  expect(
    [...menu.querySelectorAll("button")]
      .filter((button) => !paletteOf(button))
      .map((button) => button.textContent),
  ).toEqual(["生成标题", "复制标题", "重新命名", "永久删除"]);
  expect(menu.parentElement!.parentElement!.parentElement!.textContent).toContain("会员续费");
  // 菜单需容纳底部颜色标记色板（201px + 面板内边距），宽度由 160 调整为 220。
  expect((menu as HTMLElement).style.width).toBe("220px");
  expect(
    [...menu.querySelectorAll("[data-icon]")]
      .filter((icon) => !paletteOf(icon))
      .map((icon) => icon.getAttribute("data-icon")),
  ).toEqual(["Sparkles", "Copy", "Pencil", "Trash2"]);
  await act(async () =>
    node.querySelector<HTMLButtonElement>('button[aria-label="关闭更多菜单"]')!.click(),
  );
  expect(node.querySelector('[role="menu"]')).toBeNull();
});
it("copies the exact session title without opening a session", async () => {
  const { node, openAgent } = await mount();
  await openActions(node);
  await act(async () => textButton(node, "复制标题").click());
  expect(api.copy).toHaveBeenCalledExactlyOnceWith("会员续费");
  expect(node.textContent).toContain("标题已复制");
  expect(openAgent).not.toHaveBeenCalled();
});
it("renames manually with the original title and workspace, without invoking a model", async () => {
  const { node, openAgent } = await mount();
  await openActions(node);
  await act(async () => textButton(node, "重新命名").click());
  const dialog = node.querySelector('[role="dialog"]')!;
  expect((dialog as HTMLElement).style.position).toBe("absolute");
  expect((dialog as HTMLElement).style.width).toBe("576px");
  expect(node.querySelector('[role="menu"]')).toBeNull();
  expect(textButton(dialog, "保存").parentElement!.style.justifyContent).toBe("flex-end");
  expect(dialog.querySelector("input")!.value).toBe("会员续费");
  await act(async () => {
    const input = dialog.querySelector("input")!;
    input.value = "会员续费方案";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  api.call.mockImplementation(async (name: string) =>
    name === "session-title.rename" ? { renamed: true } : [],
  );
  await act(async () => textButton(dialog, "保存").click());
  expect(api.call).toHaveBeenCalledWith("session-title.rename", {
    agentId: "old",
    workspaceId: "w",
    previousTitle: "会员续费",
    title: "会员续费方案",
  });
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  expect(openAgent).not.toHaveBeenCalled();
  expect(api.call.mock.calls.some(([name]) => name === "session-title.start")).toBe(false);
});
it("requires explicit confirmation for deletion and keeps failed deletion available for retry", async () => {
  const { node } = await mount();
  await openActions(node);
  await act(async () => textButton(node, "永久删除").click());
  const dialog = node.querySelector('[role="alert"]')!;
  expect(dialog.textContent).toContain("Provider 原始历史");
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  expect(dialog.querySelectorAll("button")).toHaveLength(2);
  expect((dialog as HTMLElement).style.width).toBe("220px");
  expect(api.call.mock.calls.some(([name]) => name === "session-title.delete")).toBe(false);
  api.call.mockRejectedValue(
    new Error(
      "Request failed: 原始历史仍存在，请重试。 requestType=plugin.rpc.invoke.request code=handler_error",
    ),
  );
  await act(async () =>
    dialog.querySelector<HTMLButtonElement>('button[aria-label="确认永久删除"]')!.click(),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(api.call).toHaveBeenCalledWith("session-title.delete", {
    agentId: "old",
    workspaceId: "w",
    previousTitle: "会员续费",
    confirmed: true,
  });
  expect(dialog.textContent).toContain("原始历史仍存在，请重试。");
  expect(dialog.textContent).not.toContain("requestType=");
  expect(dialog.textContent).not.toContain("Request failed:");
  expect(
    dialog.querySelector<HTMLButtonElement>('button[aria-label="确认永久删除"]')!.disabled,
  ).toBe(false);
  await act(async () => textButton(dialog, "取消").click());
  expect(node.querySelector('[role="alert"]')).toBeNull();
});
it("emphasizes a hovered row and restores its background when the pointer leaves", async () => {
  const { node } = await mount();
  const row = node.querySelector('button[aria-label="订单退款"]')!.parentElement!.parentElement!;
  const original = row.style.backgroundColor;
  await act(async () => row.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
  expect(row.style.backgroundColor).not.toBe(original);
  expect(row.style.borderColor).toBe("rgb(0, 85, 204)");
  await act(async () =>
    row.dispatchEvent(
      new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
    ),
  );
  expect(row.style.backgroundColor).toBe(original);
});
it("uses a known failure code instead of displaying provider details", async () => {
  const status = {
    agentId: "old",
    at: new Date().toISOString(),
    phase: "error",
    feedback: "timeout",
    error: "secret",
  };
  api.statuses = [status];
  const { node } = await mount();
  expect(node.textContent).toContain("生成标题超时，请重试。");
  expect(node.textContent).not.toContain("secret");
});

it("surfaces status query errors and avoids getting stuck when jobId matches a finished status", async () => {
  const { node } = await mount();
  const baseAt = "2026-11-09T10:00:05.000Z";
  api.call.mockImplementation(async (name: string) => {
    if (name === "session-title.start") {
      return { id: "job-same", phase: "reading", at: baseAt };
    }
    if (name === "session-title.list") {
      return [{ agentId: "old", at: "2026-11-09T10:00:04.000Z", phase: "done", jobId: "job-same" }];
    }
    if (name === "session-title.turns") return { count: 1 };
    return [];
  });
  await openActions(node);
  await act(async () => textButton(node, "生成标题").click());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(node.textContent).not.toContain("正在生成标题...");

  api.call.mockImplementation(async (name: string) => {
    if (name === "session-title.list") throw new Error("boom");
    if (name === "session-title.turns") return { count: 1 };
    return [];
  });
  await act(async () => {
    await cache.refetchQueries({ queryKey: ["toolkit", "session-naming-status"] });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(node.textContent).toContain("命名状态读取失败，请刷新重试。");
});

it.each([false, true])("异常会话的菜单按活动轮次判断操作资格，活动轮次 %s", async (active) => {
  const original = entries[1]!;
  entries[1] = {
    ...original,
    status: "error",
    activeTurn: active ? { turnId: "t", startedAt: null } : null,
  };
  try {
    const { node } = await mount();
    await openActions(node, "订单退款");
    expect(textButton(node, "重新命名").disabled).toBe(active);
    expect(textButton(node, "永久删除").disabled).toBe(active);
  } finally {
    entries[1] = original;
  }
});

it("高亮当前选中会话标签对应的条目，并随标签切换移动", async () => {
  focusTab("tab-new");
  const { node } = await mount();
  const row = (title: string) =>
    node.querySelector(`button[aria-label="${title}"]`)!.parentElement!.parentElement!;
  const highlighted = () =>
    [...node.querySelectorAll('[data-testid="toolkit-session-row-current"]')].map((element) =>
      element.querySelector("button")!.getAttribute("aria-label"),
    );
  expect(highlighted()).toEqual(["订单退款"]);
  expect(row("订单退款").style.borderColor).toBe("rgb(0, 85, 204)");
  expect(
    row("订单退款").querySelector('[data-testid="toolkit-session-row-current-bar"]'),
  ).not.toBeNull();
  expect(row("会员续费").style.borderColor).toBe("rgb(119, 119, 119)");

  await act(async () => focusTab("tab-old"));
  expect(highlighted()).toEqual(["会员续费"]);
  expect(row("订单退款").style.borderColor).toBe("rgb(119, 119, 119)");

  // 单击条目只用于双击打开，不会额外产生第二个高亮。
  await act(async () =>
    node.querySelector<HTMLButtonElement>('button[aria-label="订单退款"]')!.click(),
  );
  expect(highlighted()).toEqual(["会员续费"]);

  await act(async () => focusTab("tab-file"));
  expect(highlighted()).toEqual([]);
});

it("悬停会话行时依次显示置顶、打开与快捷菜单图标，移开后隐藏", async () => {
  const { node } = await mount();
  expect(rowActions(node, "订单退款")).toEqual([]);
  await hoverRow(node, "订单退款");
  expect(rowActions(node, "订单退款")).toEqual([
    "置顶会话：订单退款",
    "打开会话：订单退款",
    "更多：订单退款",
  ]);
  expect(
    [...rowOf(node, "订单退款").querySelectorAll("[data-icon]")].map((icon) =>
      icon.getAttribute("data-icon"),
    ),
  ).toEqual(["Pin", "ArrowUpRight", "Ellipsis"]);
  expect(rowActions(node, "会员续费")).toEqual([]);
  await leaveRow(node, "订单退款");
  expect(rowActions(node, "订单退款")).toEqual([]);
});

it("快捷菜单打开期间保留行内操作，关闭后随鼠标移开隐藏", async () => {
  const { node } = await mount();
  await openActions(node);
  await leaveRow(node, "会员续费");
  expect(rowActions(node, "会员续费")).toContain("更多：会员续费");
  await act(async () =>
    node.querySelector<HTMLButtonElement>('button[aria-label="关闭更多菜单"]')!.click(),
  );
  expect(rowActions(node, "会员续费")).toEqual([]);
});

it("置顶会话移到列表最前并常驻置顶图标，可取消置顶恢复原有顺序", async () => {
  const { node, openAgent } = await mount();
  const order = () =>
    [...node.querySelectorAll("section > div")].map((row) =>
      row.querySelectorAll("button")[0]!.getAttribute("aria-label"),
    );
  expect(order()).toEqual(["订单退款", "会员续费"]);
  await hoverRow(node, "会员续费");
  await act(async () =>
    node.querySelector<HTMLButtonElement>('button[aria-label="置顶会话：会员续费"]')!.click(),
  );
  expect(api.pins.saves).toEqual([["old"]]);
  expect(order()).toEqual(["会员续费", "订单退款"]);
  await leaveRow(node, "会员续费");
  // 已置顶的会话在鼠标移开后仍以强调色图钉标明状态，其余操作隐藏。
  expect(rowActions(node, "会员续费")).toEqual(["取消置顶会话：会员续费"]);
  expect(rowActions(node, "订单退款")).toEqual([]);

  await act(async () =>
    node.querySelector<HTMLButtonElement>('button[aria-label="取消置顶会话：会员续费"]')!.click(),
  );
  expect(api.pins.saves).toEqual([["old"], []]);
  expect(order()).toEqual(["订单退款", "会员续费"]);
  expect(rowActions(node, "会员续费")).toEqual([]);
  expect(openAgent).not.toHaveBeenCalled();
});

it("读取已保存的置顶会话，筛选后仍排在最前", async () => {
  api.pins.snapshot = { ids: ["old"], revision: "3" };
  const { node } = await mount();
  expect(node.textContent!.indexOf("会员续费")).toBeLessThan(node.textContent!.indexOf("订单退款"));
  expect(rowActions(node, "会员续费")).toEqual(["取消置顶会话：会员续费"]);
});

it("不可悬停的设备常驻显示行内操作，避免无法打开会话", async () => {
  const { node, openAgent } = await mount(true, false, "ios");
  expect(rowActions(node, "订单退款")).toEqual([
    "置顶会话：订单退款",
    "打开会话：订单退款",
    "更多：订单退款",
  ]);
  await act(async () =>
    node.querySelector<HTMLButtonElement>('button[aria-label="打开会话：订单退款"]')!.click(),
  );
  expect(openAgent).toHaveBeenCalledExactlyOnceWith({ agentId: "new", serverId: "host" });
});
it("归档后显示撤销条，点击撤销恢复会话并刷新列表与命名状态", async () => {
  const { node } = await mount();
  const beforeList = api.list.mock.calls.length;
  const statusCalls = () =>
    api.call.mock.calls.filter(([name]) => name === "session-title.list").length;
  const beforeStatus = statusCalls();
  const undo = vi.fn(async () => undefined);
  await act(async () => {
    showSessionArchiveUndo({
      hostId: "host",
      workspaceId: "w",
      agentId: "new",
      title: "订单退款",
      undo,
    });
  });
  expect(node.querySelector('[data-testid="toolkit-session-archive-undo"]')?.textContent).toContain(
    "已归档「订单退款」",
  );
  await act(async () => {
    node.querySelector<HTMLButtonElement>('button[aria-label="撤销归档"]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(undo).toHaveBeenCalledTimes(1);
  expect(readSessionArchiveUndo().undo).toBeNull();
  expect(node.querySelector('[data-testid="toolkit-session-archive-undo"]')).toBeNull();
  expect(api.list.mock.calls.length).toBeGreaterThan(beforeList);
  expect(statusCalls()).toBeGreaterThan(beforeStatus);
});
it("撤销进行中显示进度并禁用按钮，完成后移除提示", async () => {
  const { node } = await mount();
  let finish!: () => void;
  const undo = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () => {
    showSessionArchiveUndo({
      hostId: "host",
      workspaceId: "w",
      agentId: "new",
      title: "订单退款",
      undo,
    });
  });
  await act(async () => {
    node.querySelector<HTMLButtonElement>('button[aria-label="撤销归档"]')!.click();
    await Promise.resolve();
  });
  const bar = node.querySelector('[data-testid="toolkit-session-archive-undo"]');
  expect(bar?.textContent).toContain("正在撤销归档…");
  expect(bar?.querySelector('[role="progressbar"]')).not.toBeNull();
  expect(node.querySelector<HTMLButtonElement>('button[aria-label="撤销归档"]')?.disabled).toBe(
    true,
  );
  await act(async () => {
    finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(node.querySelector('[data-testid="toolkit-session-archive-undo"]')).toBeNull();
});
it("撤销归档失败时保留提示并显示原因，可重试或手动关闭", async () => {
  const { node } = await mount();
  const beforeList = api.list.mock.calls.length;
  const undo = vi.fn(async () => {
    throw new Error("Request failed: offline");
  });
  await act(async () => {
    showSessionArchiveUndo({
      hostId: "host",
      workspaceId: "w",
      agentId: "new",
      title: "订单退款",
      undo,
    });
  });
  await act(async () => {
    node.querySelector<HTMLButtonElement>('button[aria-label="撤销归档"]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(undo).toHaveBeenCalledTimes(1);
  const bar = node.querySelector('[data-testid="toolkit-session-archive-undo"]');
  expect(bar?.textContent).toContain("已归档「订单退款」");
  expect(bar?.textContent).toContain("撤销归档失败：offline");
  expect(node.querySelector<HTMLButtonElement>('button[aria-label="撤销归档"]')?.disabled).toBe(
    false,
  );
  expect(api.list.mock.calls.length).toBe(beforeList);
  await act(async () => {
    node.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!.click();
  });
  expect(node.querySelector('[data-testid="toolkit-session-archive-undo"]')).toBeNull();
  expect(readSessionArchiveUndo().undo).toBeNull();
});
it("只在归档会话所属 Host 与工作区的会话列表中显示撤销条", async () => {
  const { node } = await mount();
  const undo = vi.fn(async () => undefined);
  await act(async () => {
    showSessionArchiveUndo({
      hostId: "host",
      workspaceId: "other",
      agentId: "new",
      title: "订单退款",
      undo,
    });
  });
  expect(node.querySelector('[data-testid="toolkit-session-archive-undo"]')).toBeNull();
  await act(async () => {
    dismissSessionArchiveUndo();
    showSessionArchiveUndo({
      hostId: "other-host",
      workspaceId: "w",
      agentId: "new",
      title: null,
      undo,
    });
  });
  expect(node.querySelector('[data-testid="toolkit-session-archive-undo"]')).toBeNull();
  await act(async () => {
    dismissSessionArchiveUndo();
    showSessionArchiveUndo({
      hostId: "host",
      workspaceId: "w",
      agentId: "new",
      title: null,
      undo,
    });
  });
  expect(node.querySelector('[data-testid="toolkit-session-archive-undo"]')?.textContent).toContain(
    "已归档「未命名会话」",
  );
});

it("会话菜单底部提供颜色标记色板，选色后仅为该行显示颜色边框，可改色或清除", async () => {
  const { node } = await mount();
  expect(node.querySelector('[data-testid="entry-color-border"]')).toBeNull();

  await openActions(node, "会员续费");
  const palette = node.querySelector('[role="menu"] [data-testid="entry-color-palette"]')!;
  expect(palette).not.toBeNull();
  expect(palette.textContent).toContain("颜色标记");
  expect(
    [...palette.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
  ).toEqual([
    "标记为蓝色",
    "标记为紫色",
    "标记为粉色",
    "标记为珊瑚红",
    "标记为橙色",
    "标记为黄色",
    "标记为绿色",
    "标记为青色",
    "清除颜色标记",
  ]);

  await act(async () => {
    palette.querySelector<HTMLButtonElement>('button[aria-label="标记为蓝色"]')!.click();
  });
  // 选色后菜单关闭，共享存储与该行边框同步更新。
  expect(node.querySelector('[role="menu"]')).toBeNull();
  const key = sessionEntryMarkKey("host", "old");
  expect(getEntryMarkColor([key])).toBe("blue");
  const borderOf = (title: string) =>
    rowOf(node, title).querySelector<HTMLElement>('[data-testid="entry-color-border"]');
  const border = borderOf("会员续费")!;
  expect(border).not.toBeNull();
  expect(border.parentElement).toBe(rowOf(node, "会员续费"));
  expect(border.style.borderColor).toBe("rgb(110, 168, 254)");
  expect(border.style.borderWidth).toBe("1px");
  expect(border.style.position).toBe("absolute");
  expect(border.style.borderRadius).toBe("8px");
  // 有颜色标记时外层容器边框置为透明，避免与内层彩色边框叠加成 2px 双边框。
  expect(rowOf(node, "会员续费").style.borderColor).toBe("transparent");
  expect(borderOf("订单退款")).toBeNull();
  expect(rowOf(node, "订单退款").style.borderColor).toBe("rgb(119, 119, 119)");

  // 重新打开菜单时色板标出当前选中色，改色后边框跟随变化。
  await openActions(node, "会员续费");
  expect(
    node
      .querySelector<HTMLButtonElement>('button[aria-label="标记为蓝色"]')!
      .getAttribute("aria-selected"),
  ).toBe("true");
  await act(async () => {
    node.querySelector<HTMLButtonElement>('button[aria-label="标记为绿色"]')!.click();
  });
  expect(getEntryMarkColor([key])).toBe("green");
  expect(borderOf("会员续费")!.style.borderColor).toBe("rgb(140, 233, 154)");
  expect(rowOf(node, "会员续费").style.borderColor).toBe("transparent");

  // 清除标记后边框消失并恢复行自身边框（该行仍处于悬停态，恢复为 accent）；未标记的行清除按钮禁用。
  await openActions(node, "会员续费");
  const clear = node.querySelector<HTMLButtonElement>('button[aria-label="清除颜色标记"]')!;
  expect(clear.disabled).toBe(false);
  await act(async () => clear.click());
  expect(getEntryMarkColor([key])).toBeUndefined();
  expect(borderOf("会员续费")).toBeNull();
  expect(rowOf(node, "会员续费").style.borderColor).toBe("rgb(0, 85, 204)");

  await openActions(node, "订单退款");
  expect(node.querySelector<HTMLButtonElement>('button[aria-label="清除颜色标记"]')!.disabled).toBe(
    true,
  );
});
