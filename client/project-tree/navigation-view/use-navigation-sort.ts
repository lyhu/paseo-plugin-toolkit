import { useMemo, useState, type RefObject } from "react";
import type { ScrollView } from "react-native";
import type { CatalogSnapshot } from "../../workbench/catalog";
import type { WorkbenchModel, WorkbenchProject } from "../../workbench/types";
import type { Branch } from "../navigation";
import {
  groupLabel,
  nonAllGroups,
  projectsInGroup,
  reorderGroupProjectsTabs,
  reorderGroupTabs,
  reorderIds,
} from "../../workbench/groups";
import { orderedHosts } from "../../workbench/host-order";
import { tr } from "../../platform/i18n";
import type { SortTarget } from "./rows";

interface UseNavigationSortParams {
  model: WorkbenchModel;
  snapshot: CatalogSnapshot;
  directory: { branches: Branch[]; projects: WorkbenchProject[] };
  projectLookup: Map<string, WorkbenchProject>;
  hostMap: Map<string, CatalogSnapshot["hosts"][number]>;
  listRef: RefObject<ScrollView | null>;
}

/** 管理分组选择器、项目/Host/分组排序面板状态以及对应的上移/下移与保存动作。 */
export function useNavigationSort({
  model,
  snapshot,
  directory,
  projectLookup,
  hostMap,
  listRef,
}: UseNavigationSortParams) {
  const [pickerGroup, setPickerGroup] = useState<string | null>(null);
  const [sortTarget, setSortTarget] = useState<SortTarget | null>(null);

  const groupScopes = useMemo(
    () =>
      new Map(
        model.preferences.tabs.map((tab) => [JSON.stringify(["group", tab.id]), tab] as const),
      ),
    [model.preferences.tabs],
  );
  const groupBranches = useMemo(
    () => new Map(directory.branches.map((branch) => [branch.key, branch.ids] as const)),
    [directory.branches],
  );
  const groupInScope = (scope: string) => groupScopes.get(scope);
  const groups = nonAllGroups(model.preferences.tabs);
  const pickerTab = groups.find((tab) => tab.id === pickerGroup && tab.kind === "manual");
  const sortedTab =
    sortTarget?.kind === "group-projects"
      ? groupInScope(JSON.stringify(["group", sortTarget.id]))
      : undefined;

  const sortTitle =
    sortTarget?.kind === "project"
      ? "排序项目"
      : sortTarget?.kind === "host"
        ? "排序 Host"
        : sortTarget?.kind === "group-projects"
          ? "排序组内项目"
          : "排序分组";

  const sortItems = (() => {
    switch (sortTarget?.kind) {
      case "project": {
        const labelCounts = new Map<string, number>();
        for (const branch of directory.branches) {
          labelCounts.set(branch.label, (labelCounts.get(branch.label) ?? 0) + 1);
        }
        return directory.branches.map((branch) => {
          const firstId = branch.ids[0];
          const instance = firstId ? projectLookup.get(firstId)?.instances[0] : undefined;
          const name =
            instance && (labelCounts.get(branch.label) ?? 0) > 1
              ? [
                  branch.label,
                  hostMap.get(instance.serverId)?.label || instance.serverId,
                  instance.path,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : branch.label;
          return { id: branch.key, name };
        });
      }
      case "host":
        return orderedHosts(
          snapshot.hosts.map((host) => ({ id: host.serverId, name: host.label || host.serverId })),
          model.preferences.hostOrder,
        );
      case "group-projects":
        return sortedTab
          ? projectsInGroup(directory.projects, sortedTab).map((project) => ({
              id: project.id,
              name: project.name,
            }))
          : [];
      case "groups":
        return groups.map((tab) => ({ id: tab.id, name: groupLabel(tab) }));
      default:
        return [];
    }
  })();

  const startSort = (target: SortTarget) => {
    setSortTarget(target);
    listRef.current?.scrollTo({ y: 0, animated: false });
  };

  const sortGroupsItem = {
    label: "排序分组…",
    icon: "ArrowUpDown",
    run: () => startSort({ kind: "groups" }),
  };

  function saveProjectOrder(tab: WorkbenchModel["preferences"]["tabs"][number], ids: string[]) {
    return model.savePreferences({
      tabs: reorderGroupProjectsTabs(model.preferences.tabs, tab.id, ids),
    });
  }

  function saveGroupOrder(ids: string[]) {
    return model.savePreferences({
      tabs: reorderGroupTabs(model.preferences.tabs, ids),
    });
  }

  async function saveSortOrder(ids: string[]) {
    switch (sortTarget?.kind) {
      case "groups":
        return saveGroupOrder(ids);
      case "group-projects":
        if (!sortedTab) throw new Error(tr("分组已变化，请关闭后重试。"));
        return saveProjectOrder(sortedTab, ids);
      case "host": {
        const visible = new Set(ids);
        return model.savePreferences({
          hostOrder: [
            ...ids,
            ...(model.preferences.hostOrder ?? []).filter((id) => !visible.has(id)),
          ].slice(0, 5000),
        });
      }
      case "project": {
        const visible = new Set(ids);
        for (const branch of directory.branches) {
          if (visible.has(branch.key)) {
            for (const alias of branch.aliases ?? []) visible.add(alias);
          }
        }
        return model.savePreferences({
          projectOrder: [
            ...ids,
            ...(model.preferences.projectOrder ?? []).filter((id) => !visible.has(id)),
          ].slice(0, 5000),
        });
      }
    }
  }

  /** 上移 / 下移菜单项；`labels` 用于跨范围场景（如工作区菜单里移动所属项目）写明对象。 */
  const shiftItems = (
    ids: string[],
    id: string,
    save: (order: string[]) => Promise<void>,
    labels: readonly [string, string] = ["上移", "下移"],
  ) => {
    const index = ids.indexOf(id);
    if (index === -1) return [];
    return ([-1, 1] as const).flatMap((direction) => {
      const neighbor = ids[index + direction];
      if (!neighbor) return [];
      return [
        {
          label: direction === -1 ? labels[0] : labels[1],
          icon: direction === -1 ? "ArrowUp" : "ArrowDown",
          run: () => save(reorderIds(ids, id, neighbor, direction === 1)),
        },
      ];
    });
  };

  const shiftProjectItems = (scope: string, id: string, labels?: readonly [string, string]) => {
    const tab = groupInScope(scope);
    return tab
      ? shiftItems(groupBranches.get(scope) ?? [], id, (ids) => saveProjectOrder(tab, ids), labels)
      : [];
  };

  return {
    pickerGroup,
    setPickerGroup,
    sortTarget,
    setSortTarget,
    groupInScope,
    groups,
    pickerTab,
    sortedTab,
    sortTitle,
    sortItems,
    startSort,
    sortGroupsItem,
    saveSortOrder,
    saveGroupOrder,
    shiftItems,
    shiftProjectItems,
  };
}
