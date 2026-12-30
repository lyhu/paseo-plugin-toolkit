import type { CatalogWorkspace } from "../workbench/catalog";
import type { LiveAgent } from "../ui/sidebar/agent-state";
import type { Mode } from "./navigation";

/** 排序方式：最近活动（新→旧 / 旧→新）或名称（A→Z / Z→A）。 */
export type SortKey = "recent-desc" | "recent-asc" | "name-asc" | "name-desc";

export const SORT_KEYS: readonly SortKey[] = ["recent-desc", "recent-asc", "name-asc", "name-desc"];

/** 侧栏排序与视图选项，按设备保存。 */
export interface NavigationOptions {
  mode: Mode;
  workspaceSort: SortKey;
  sessionSort: SortKey;
  /** 搜索时同时匹配底部「已归档」区域中的会话标题。 */
  includeArchived: boolean;
}

export const defaultNavigationOptions = (): NavigationOptions => ({
  mode: "project",
  workspaceSort: "recent-desc",
  sessionSort: "recent-desc",
  includeArchived: false,
});

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function time(value: string | null | undefined) {
  return value ? Date.parse(value) || 0 : 0;
}

/**
 * 稳定排序：比较结果相同（含时间缺失）时保留输入顺序，避免列表在刷新时跳动。
 * 名称排序按本地化自然顺序（数字按数值比较）。
 */
function stableSort<T>(items: readonly T[], compare: (a: T, b: T) => number): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => compare(a.item, b.item) || a.index - b.index)
    .map(({ item }) => item);
}

function comparer<T>(key: SortKey, at: (item: T) => number, name: (item: T) => string) {
  return (a: T, b: T) => {
    switch (key) {
      case "recent-asc":
        return at(a) - at(b);
      case "name-asc":
        return collator.compare(name(a), name(b));
      case "name-desc":
        return collator.compare(name(b), name(a));
      default:
        return at(b) - at(a);
    }
  };
}

/** 工作区按最近活动时间或名称排序。 */
export function sortWorkspaces(
  workspaces: readonly CatalogWorkspace[],
  key: SortKey = "recent-desc",
): CatalogWorkspace[] {
  return stableSort(
    workspaces,
    comparer(
      key,
      (ws) => time(ws.lastActivityAt),
      (ws) => ws.name,
    ),
  );
}

/**
 * 会话默认按最近一次用户输入时间倒序排列；时间相同或缺失时按 id 保持稳定，
 * 避免运行中的会话因输出刷新而上下跳动。
 */
export function sortSessions<T extends Pick<LiveAgent, "id" | "activityAt" | "title">>(
  agents: readonly T[],
  key: SortKey = "recent-desc",
): T[] {
  const byId = [...agents].sort((a, b) => a.id.localeCompare(b.id));
  return stableSort(
    byId,
    comparer(
      key,
      (agent) => time(agent.activityAt),
      (agent) => agent.title || agent.id,
    ),
  );
}
