import type {
  PluginLayoutTab,
  PluginPane,
  PluginWorkspaceLayoutState,
} from "@getpaseo/plugin/client";

/**
 * 右侧活动栏的纯逻辑：入口登记、由工作区布局推导图标状态、点击意图。
 * 不触碰 DOM 与宿主接口，便于单测；DOM 渲染见 `dom.ts`，接线见 `register.ts`。
 */

export type RailEntryId = "files" | "changes" | "sessions" | "gitflux";

/** GitFlux 主面板（第三方插件，`locations: ["workspace", "explorer"]`）。 */
export const GITFLUX_PANEL_ID = "gitflux/gitflux";

export interface RailEntry {
  id: RailEntryId;
  /** 传给 `workspaceLayout().open()` 的面板 ID；Toolkit 自己的面板用裸 ID。 */
  open: string;
  /** 中文字面量，经 `tr()` 翻译。 */
  label: string;
  /** 24 栅格、描边 2 的 SVG 内容。 */
  icon: string;
  /** 布局里的限定面板 ID 是否属于此入口。 */
  matches(panelId: string): boolean;
}

export const RAIL_ICONS = {
  files:
    '<path d="M20 7h-3a2 2 0 0 1-2-2V2"/><path d="M9 18a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7l4 4v10a2 2 0 0 1-2 2Z"/><path d="M3 7.6v12.8A1.6 1.6 0 0 0 4.6 22h9.8"/>',
  changes:
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M9 10h6"/><path d="M12 7v6"/><path d="M9 17h6"/>',
  sessions:
    '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
  gitflux:
    '<circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="10" r="2.5"/><path d="M6 7.5v9"/><path d="M7.8 17.2C9.2 12.6 11.2 10 15.5 10"/>',
  panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/>',
} as const;

export const RAIL_ENTRIES: readonly RailEntry[] = [
  {
    id: "files",
    open: "paseo/files",
    label: "文件",
    icon: RAIL_ICONS.files,
    matches: (panelId) => panelId === "paseo/files",
  },
  {
    id: "changes",
    open: "paseo/changes",
    label: "更改",
    icon: RAIL_ICONS.changes,
    matches: (panelId) => panelId === "paseo/changes",
  },
  {
    id: "sessions",
    open: "session-title",
    label: "会话",
    icon: RAIL_ICONS.sessions,
    // 开发安装时插件 ID 可能不是 `toolkit`，只认面板段。
    matches: (panelId) => panelId.endsWith("/session-title"),
  },
  {
    id: "gitflux",
    open: GITFLUX_PANEL_ID,
    label: "GitFlux",
    icon: RAIL_ICONS.gitflux,
    matches: (panelId) => panelId === GITFLUX_PANEL_ID,
  },
];

/** 活动栏所需的工作区事实；未知时取不隐藏入口的保守值。 */
export interface RailContext {
  isGit: boolean;
  /** 宿主推送的 `gitRuntime.isDirty`。 */
  dirty: boolean;
  sessionList: boolean;
  /** 最近一次打开 GitFlux 时宿主报告面板未注册。 */
  gitfluxMissing: boolean;
}

export type RailItem =
  | {
      kind: "entry";
      key: string;
      entry: RailEntry;
      active: boolean;
      dot: boolean;
      unavailable: boolean;
    }
  /** 落在 Explorer 里、不属于固定入口的其他页签：给一个通用图标，避免页签条隐藏后无法到达。 */
  | { kind: "tab"; key: string; tab: PluginLayoutTab; active: boolean };

export interface RailView {
  /** Explorer 当前是否展开。 */
  expanded: boolean;
  items: RailItem[];
  /** 标题条显示的当前视图名（中文字面量或宿主页签标题）；收起时为 null。 */
  title: string | null;
  /** `title` 来自固定入口时为中文字面量，需要 `tr()`。 */
  titleIsLabel: boolean;
}

export function explorerPane(state: PluginWorkspaceLayoutState): PluginPane | null {
  return state.panes.find((pane) => pane.kind === "explorer") ?? null;
}

function entryFor(panelId: string): RailEntry | undefined {
  return RAIL_ENTRIES.find((entry) => entry.matches(panelId));
}

function entryShown(entry: RailEntry, context: RailContext): boolean {
  if (entry.id === "changes" || entry.id === "gitflux") return context.isGit;
  if (entry.id === "sessions") return context.sessionList;
  return true;
}

/** 由布局快照推导活动栏：高亮跟随 Explorer 的当前页签，收起时不高亮。 */
export function deriveRail(state: PluginWorkspaceLayoutState, context: RailContext): RailView {
  const pane = explorerPane(state);
  const expanded = !!pane && state.explorer.visible;
  const tabs = new Map(state.tabs.map((tab) => [tab.id, tab]));
  const activeTab = expanded && pane?.activeTabId ? tabs.get(pane.activeTabId) : undefined;
  const activeEntry = activeTab ? entryFor(activeTab.panelId) : undefined;
  const items: RailItem[] = [];
  for (const entry of RAIL_ENTRIES) {
    if (!entryShown(entry, context)) continue;
    const missing = entry.id === "gitflux" && context.gitfluxMissing;
    const dotOwner = context.gitfluxMissing ? "changes" : "gitflux";
    items.push({
      kind: "entry",
      key: entry.id,
      entry,
      active: activeEntry === entry,
      dot: context.dirty && entry.id === dotOwner,
      unavailable: missing,
    });
  }
  if (expanded && pane) {
    for (const tabId of pane.tabIds) {
      const tab = tabs.get(tabId);
      if (!tab || entryFor(tab.panelId)) continue;
      items.push({ kind: "tab", key: `tab:${tab.id}`, tab, active: activeTab === tab });
    }
  }
  if (!activeTab) return { expanded, items, title: null, titleIsLabel: false };
  if (activeEntry) return { expanded, items, title: activeEntry.label, titleIsLabel: true };
  return { expanded, items, title: activeTab.title, titleIsLabel: false };
}

export type RailIntent =
  | { type: "hide" }
  /** 展开（如需要）并把固定入口的面板打开到 Explorer。 */
  | { type: "reveal"; show: boolean }
  /** 展开（如需要）并切到 Explorer 里已有的其他页签。 */
  | { type: "focus"; show: boolean; tabId: string };

/** 点击图标：收起时展开并切换；展开时点其他图标切换；再点当前图标收起。 */
export function clickIntent(view: RailView, item: RailItem): RailIntent {
  if (view.expanded && item.active) return { type: "hide" };
  if (item.kind === "tab") return { type: "focus", show: !view.expanded, tabId: item.tab.id };
  return { type: "reveal", show: !view.expanded };
}

/** `reveal` 复用了正文区里已开的同面板页签时返回该页签（仅限允许放入 Explorer 的面板）。 */
export function tabOutsideExplorer(
  state: PluginWorkspaceLayoutState,
  tabId: string,
): PluginLayoutTab | null {
  const pane = explorerPane(state);
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  if (!tab || !pane || tab.paneId === pane.id) return null;
  return tab.locations.includes("explorer") ? tab : null;
}

/** 渲染签名：状态未变时跳过 DOM 写入，避免 MutationObserver 回环。 */
export function railSignature(view: RailView, extra: string): string {
  return JSON.stringify([
    extra,
    view.expanded,
    view.title,
    view.items.map((item) =>
      item.kind === "entry"
        ? [item.key, item.active, item.dot, item.unavailable]
        : [item.key, item.active, item.tab.title],
    ),
  ]);
}
