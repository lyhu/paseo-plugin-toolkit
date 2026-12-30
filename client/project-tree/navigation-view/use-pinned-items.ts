import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, type View } from "react-native";
import type { CatalogWorkspace } from "../../workbench/catalog";
import type { WorkbenchModel } from "../../workbench/types";
import type { Branch, Mode } from "../navigation";
import { writeNavigationCollapsed } from "../navigation-device";
import { workspaceKey } from "../../ui/sidebar/agent-state";
import { reorderIds } from "../../workbench/groups";
import { mountDragReorder } from "../../workbench/reorder";

interface UsePinnedItemsParams {
  model: WorkbenchModel;
  configurationHost: string;
  mode: Mode;
  collapsed: Set<string>;
  setCollapsed: (next: Set<string>) => void;
  folded: Set<string>;
  filtering: boolean;
  projectDirectory: { branches: Branch[] };
  workspaceLookup: Map<string, CatalogWorkspace>;
  workspacesByProject: Map<string, CatalogWorkspace[]>;
  matchedProjectIds: Set<string>;
  accentColor: string;
}

/**
 * 管理项目与工作区的混合置顶列表、历史别名折叠键迁移、
 * 原树去重视图（`treeWorkspaces` / `allPinned`）以及 Web 端拖拽排序。
 */
export function usePinnedItems({
  model,
  configurationHost,
  mode,
  collapsed,
  setCollapsed,
  folded,
  filtering,
  projectDirectory,
  workspaceLookup,
  workspacesByProject,
  matchedProjectIds,
  accentColor,
}: UsePinnedItemsParams) {
  const pins = model.preferences.pinnedWorkspaces;
  const pinSet = useMemo(() => new Set(pins), [pins]);
  const isPinned = (key: string) => pinSet.has(key);
  const [pinError, setPinError] = useState(false);

  const projectBranches = useMemo(() => {
    const branches = projectDirectory.branches;
    return {
      byKey: new Map(branches.map((branch) => [branch.key, branch])),
      byId: new Map(branches.flatMap((branch) => branch.ids.map((id) => [id, branch] as const))),
      byAlias: new Map(
        branches.flatMap((branch) =>
          (branch.aliases ?? [branch.key]).map((alias) => [alias, branch] as const),
        ),
      ),
    };
  }, [projectDirectory]);

  // 项目分支键变化后（如旧版单 Host 键），把本设备保存的折叠状态迁移到当前键。
  useEffect(() => {
    if (mode !== "project") return;
    let changed = false;
    const next = new Set<string>();
    for (const key of collapsed) {
      const branch = projectBranches.byAlias.get(key);
      const canonical = branch && branch.key !== key ? branch.key : key;
      if (canonical !== key) changed = true;
      next.add(canonical);
    }
    if (!changed) return;
    setCollapsed(next);
    writeNavigationCollapsed(configurationHost, mode, next);
  }, [mode, collapsed, projectBranches, configurationHost, setCollapsed]);

  const updatePinned = (transform: (list: string[]) => string[]) => {
    setPinError(false);
    const run =
      model.updatePinned ??
      ((next: (list: string[]) => string[]) =>
        model.savePreferences({ pinnedWorkspaces: next(model.preferences.pinnedWorkspaces) }));
    try {
      void Promise.resolve(run(transform)).catch(() => setPinError(true));
    } catch {
      setPinError(true);
    }
  };

  const setPinned = (key: string, pinned: boolean, aliases: readonly string[] = [key]) => {
    const drop = new Set([key, ...aliases]);
    if (!model.editable || pinned === [...drop].some((alias) => pinSet.has(alias))) return;
    updatePinned((list) =>
      pinned
        ? [key, ...list.filter((entry) => !drop.has(entry))]
        : list.filter((entry) => !drop.has(entry)),
    );
  };

  const projectPinned = (branch: Branch) =>
    (branch.aliases ?? [branch.key]).some((alias) => pinSet.has(alias));

  // 置顶项目按项目分支键（含历史别名）匹配，跨 Host 关联的实例一起置顶。
  const pinnedProjectIds = useMemo(() => {
    const ids = new Set<string>();
    for (const key of pins) {
      for (const id of projectBranches.byAlias.get(key)?.ids ?? []) ids.add(id);
    }
    return ids;
  }, [pins, projectBranches]);

  // 置顶行：项目与工作区混合排序。所属项目已置顶的工作区只在项目节点内显示，不单独成行；
  // 离线或已不存在的项目和工作区不显示，记录保留。
  const pinnedRows = useMemo(() => {
    const matching = new Set([...workspacesByProject.values()].flat());
    const rows: string[] = [];
    const seen = new Set<string>();
    for (const key of pins) {
      const project = projectBranches.byAlias.get(key);
      const rowKey = project ? project.key : key;
      if (seen.has(rowKey)) continue;
      seen.add(rowKey);
      if (project) {
        if (!filtering || project.ids.some((id) => matchedProjectIds.has(id))) rows.push(rowKey);
        continue;
      }
      const ws = workspaceLookup.get(key);
      if (
        ws &&
        matching.has(ws) &&
        !pinnedProjectIds.has(JSON.stringify([ws.serverId, ws.projectId]))
      )
        rows.push(key);
    }
    return rows;
  }, [
    pins,
    workspaceLookup,
    workspacesByProject,
    projectBranches,
    pinnedProjectIds,
    filtering,
    matchedProjectIds,
  ]);

  // 已在「已置顶」区域显示的工作区不再在原 Host / 项目 / 分组下重复出现。
  const pinnedRowSet = useMemo(() => new Set(pinnedRows), [pinnedRows]);

  /** 工作区在「已置顶」区域中的位置：单独置顶，或位于已置顶项目内。 */
  const inPinnedArea = (ws: CatalogWorkspace) =>
    pinSet.has(workspaceKey(ws.serverId, ws.id)) ||
    pinnedProjectIds.has(JSON.stringify([ws.serverId, ws.projectId]));

  const treeWorkspaces = useMemo(() => {
    const cache = new Map<string, CatalogWorkspace[]>();
    return (id: string) => {
      let rows = cache.get(id);
      if (!rows) {
        rows = (workspacesByProject.get(id) ?? []).filter(
          (ws) => !pinnedRowSet.has(workspaceKey(ws.serverId, ws.id)),
        );
        cache.set(id, rows);
      }
      return rows;
    };
  }, [workspacesByProject, pinnedRowSet]);

  /** 项目有工作区但已全部置顶：原位置不显示该项目，也不显示「暂无工作区」占位。 */
  const allPinned = (id: string) =>
    (workspacesByProject.get(id) ?? []).length > 0 && treeWorkspaces(id).length === 0;

  const pinRoot = useRef<View>(null);
  const pinsCollapsed = folded.has("pinned");
  const dragOrder = JSON.stringify(pinnedRows);
  const movePin = useRef<(source: string, target: string, after: boolean) => void>(() => {});
  movePin.current = (source, target, after) => {
    // 把项目的历史别名统一为当前分支键，避免同一项目在置顶列表中重复出现。
    updatePinned((list) =>
      reorderIds(
        [...new Set(list.map((key) => projectBranches.byAlias.get(key)?.key ?? key))],
        source,
        target,
        after,
      ),
    );
  };

  useEffect(() => {
    if (Platform.OS !== "web" || !model.editable || pinsCollapsed || pinnedRows.length < 2) return;
    return mountDragReorder(pinRoot.current, {
      itemPrefix: "pin-row-",
      horizontal: false,
      color: accentColor,
      onMove: (source, target, after) => {
        movePin.current(source, target, after);
      },
    });
  }, [model.editable, pinsCollapsed, pinnedRows.length, dragOrder, accentColor]);

  return {
    isPinned,
    pinError,
    projectBranches,
    setPinned,
    projectPinned,
    pinnedProjectIds,
    pinnedRows,
    inPinnedArea,
    treeWorkspaces,
    allPinned,
    pinRoot,
    pinsCollapsed,
  };
}
