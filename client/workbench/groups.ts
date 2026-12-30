import { LEGACY_FAVORITES_GROUP_NAME } from "../../shared/workbench/state";
import { tr } from "../platform/i18n";
import type { WorkbenchPreferences, WorkbenchProject, WorkbenchTab } from "./types";

/** 排除保留 ID "all" 的真实分组列表（历史数据中可能仍存在 "all" 占位项）。 */
export function nonAllGroups(tabs: readonly WorkbenchTab[]): WorkbenchTab[] {
  return tabs.filter((tab) => tab.id !== "all");
}

/** 仅允许用户编辑成员的手动分组（排除 "all" 与 host 分组）。 */
export function isManualGroup(tab: WorkbenchTab): boolean {
  return tab.id !== "all" && tab.kind === "manual";
}

export function manualGroupsOf(tabs: readonly WorkbenchTab[]): WorkbenchTab[] {
  return tabs.filter(isManualGroup);
}

/** 分组显示名：迁移生成的「原收藏」按当前语言显示，用户改名后原样显示。 */
export function groupLabel(group: Pick<WorkbenchTab, "name">) {
  return group.name === LEGACY_FAVORITES_GROUP_NAME ? tr(LEGACY_FAVORITES_GROUP_NAME) : group.name;
}

export function projectsInGroup(projects: WorkbenchProject[], group?: WorkbenchTab) {
  const entries = projects.filter(
    (p) =>
      !p.system &&
      (!group ||
        (group.kind === "host"
          ? p.instances.some((i) => i.serverId === group.hostId)
          : group.projectIds?.includes(p.id))),
  );
  const order =
    group?.projectOrder ?? (group?.kind === "manual" ? group.projectIds : undefined) ?? [];
  const ranks = new Map(order.map((id, index) => [id, index]));
  return entries.sort(
    (a, b) => (ranks.get(a.id) ?? order.length) - (ranks.get(b.id) ?? order.length),
  );
}

/** 创建手动分组，返回更新后的 tabs 列表；达到数量上限时抛出异常。 */
export function createGroupTabs(
  tabs: readonly WorkbenchTab[],
  name: string,
  projectIds: readonly string[],
): WorkbenchTab[] {
  if (tabs.length >= 101) throw new Error(tr("已达到分组数量上限。"));
  return [
    ...tabs,
    {
      id: `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name,
      kind: "manual",
      projectIds: [...new Set(projectIds)],
    },
  ];
}

export function renameGroupTabs(
  tabs: readonly WorkbenchTab[],
  groupId: string,
  name: string,
): WorkbenchTab[] {
  if (!tabs.some((tab) => tab.id === groupId)) throw new Error(tr("分组已变化，请关闭后重试。"));
  return tabs.map((tab) => (tab.id === groupId ? { ...tab, name } : tab));
}

export function deleteGroupTabs(tabs: readonly WorkbenchTab[], groupId: string): WorkbenchTab[] {
  if (!tabs.some((tab) => tab.id === groupId)) throw new Error(tr("分组已变化，请关闭后重试。"));
  return tabs.filter((tab) => tab.id !== groupId);
}

export function toggleGroupWorkspacesOnlyTabs(
  tabs: readonly WorkbenchTab[],
  groupId: string,
): WorkbenchTab[] | null {
  const target = tabs.find((tab) => tab.id === groupId);
  if (!target) return null;
  return tabs.map((tab) =>
    tab.id === groupId ? { ...tab, workspacesOnly: !target.workspacesOnly } : tab,
  );
}

/** 对非 "all" 分组应用新的排列顺序，未出现在 ids 中的分组保留在末尾。 */
export function reorderGroupTabs(
  tabs: readonly WorkbenchTab[],
  ids: readonly string[],
): WorkbenchTab[] {
  const groups = nonAllGroups(tabs);
  const byId = new Map(groups.map((tab) => [tab.id, tab]));
  const reordered = ids.flatMap((id) => byId.get(id) ?? []);
  const ordered = [...reordered, ...groups.filter((tab) => !ids.includes(tab.id))];
  let index = 0;
  return tabs.map((tab) => (tab.id === "all" ? tab : (ordered[index++] ?? tab)));
}

/** 更新单个分组的组内项目顺序，保留当前未显示的项目在末尾。 */
export function reorderGroupProjectsTabs(
  tabs: readonly WorkbenchTab[],
  groupId: string,
  ids: readonly string[],
): WorkbenchTab[] {
  return tabs.map((tab) =>
    tab.id === groupId
      ? {
          ...tab,
          projectOrder: [...ids, ...(tab.projectOrder ?? []).filter((id) => !ids.includes(id))],
        }
      : tab,
  );
}

/** 批量更新指定项目在多个手动分组中的归属，并同步清理移出项目的排序记录。 */
export function updateGroupMembershipTabs(
  tabs: readonly WorkbenchTab[],
  projectIds: readonly string[],
  changes: Record<string, boolean>,
): WorkbenchTab[] {
  if (!projectIds.length) return [...tabs];
  const dropped = new Set(projectIds);
  return tabs.map((tab) => {
    const add = Object.hasOwn(changes, tab.id) ? changes[tab.id] : undefined;
    if (!isManualGroup(tab) || add === undefined) return tab;
    return {
      ...tab,
      projectIds: add
        ? [...new Set([...(tab.projectIds ?? []), ...projectIds])]
        : (tab.projectIds ?? []).filter((id) => !dropped.has(id)),
      projectOrder: add ? tab.projectOrder : tab.projectOrder?.filter((id) => !dropped.has(id)),
    };
  });
}

/** 修改单个手动分组的项目成员集合（新增与移除），同步清理移出项目的排序记录。 */
export function editGroupMembersTabs(
  tabs: readonly WorkbenchTab[],
  groupId: string,
  added: readonly string[],
  removed: readonly string[],
): WorkbenchTab[] {
  const dropped = new Set(removed);
  return tabs.map((tab) =>
    tab.id === groupId
      ? {
          ...tab,
          projectIds: [...new Set([...(tab.projectIds ?? []), ...added])].filter(
            (id) => !dropped.has(id),
          ),
          projectOrder: tab.projectOrder?.filter((id) => !dropped.has(id)),
        }
      : tab,
  );
}

/**
 * 构造移除（隐藏）项目时的偏好增量：
 * 写入 hiddenProjects，并按 ADR-0001 同步取消该项目下工作区的置顶（及旧版项目键/别名置顶）。
 */
export function hideProjectPreferenceUpdate(
  preferences: Pick<WorkbenchPreferences, "hiddenProjects" | "pinnedWorkspaces">,
  projectIds: readonly string[],
  pinnedKeysToRemove: readonly string[] = [],
): Partial<WorkbenchPreferences> {
  const hiddenProjects = [...new Set([...(preferences.hiddenProjects ?? []), ...projectIds])];
  if (!pinnedKeysToRemove.length) return { hiddenProjects };
  const drop = new Set(pinnedKeysToRemove);
  const nextPins = preferences.pinnedWorkspaces.filter((entry) => !drop.has(entry));
  if (nextPins.length === preferences.pinnedWorkspaces.length) return { hiddenProjects };
  return { hiddenProjects, pinnedWorkspaces: nextPins };
}

export { reorderIds } from "./reorder";
