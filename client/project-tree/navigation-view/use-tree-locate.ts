import { useEffect, useRef, useState, type RefObject } from "react";
import type { ScrollView, View } from "react-native";
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import type { CatalogWorkspace } from "../../workbench/catalog";
import type { WorkbenchProject } from "../../workbench/types";
import type { Branch, Mode } from "../navigation";
import { clearFilters, type Filters } from "../navigation-search";
import { writeNavigationCollapsed } from "../navigation-device";
import { type LiveAgent, workspaceKey } from "../../ui/sidebar/agent-state";
import { subscribeActivityLocate } from "../../activity-tabs/routes";
import { type LiveAgentTracker, pinnedFoldKey, toggleKey } from "./rows";

interface UseTreeLocateParams {
  configurationHost: string;
  mode: Mode;
  filters: Filters;
  filtering: boolean;
  active: PluginSidebarViewProps["active"];
  listRef: RefObject<ScrollView | null>;
  trackerRef: RefObject<LiveAgentTracker>;
  workspaceLookup: Map<string, CatalogWorkspace>;
  projectLookup: Map<string, WorkbenchProject>;
  projectBranches: { byId: Map<string, Branch> };
  directory: { branches: Branch[] };
  workspacesByProject: Map<string, CatalogWorkspace[]>;
  agentsByWorkspace: Map<string, LiveAgent[]>;
  revealAgents: Set<string>;
  collapsed: Set<string>;
  setCollapsed: (next: Set<string>) => void;
  folded: Set<string>;
  setFoldedResults: (updater: (prev: Set<string>) => Set<string>) => void;
  collapsedWorkspaces: Set<string>;
  saveCollapsedWorkspaces: (next: Set<string>) => void;
  resultToggles: Set<string>;
  setResultToggles: (updater: (prev: Set<string>) => Set<string>) => void;
  setFilters: (next: Filters) => void;
  inPinnedArea: (ws: CatalogWorkspace) => boolean;
  projectPinned: (branch: Branch) => boolean;
  toggleCollapsed: (key: string, temporary?: boolean) => void;
  revealProjectRow: (projectId: string, clear: boolean) => void;
  workspaceCollapsed: (wsKey: string) => boolean;
  toggleWorkspace: (wsKey: string) => void;
}

/**
 * 管理工作区/会话的行引用注册、滚动定位、定位提示条（被筛选隐藏/已失效），
 * 以及活动栏联动触发的静默定位。
 */
export function useTreeLocate(params: UseTreeLocateParams) {
  const {
    configurationHost,
    mode,
    filters,
    filtering,
    active,
    listRef,
    trackerRef,
    workspaceLookup,
    projectLookup,
    projectBranches,
    directory,
    workspacesByProject,
    agentsByWorkspace,
    revealAgents,
    collapsed,
    setCollapsed,
    folded,
    setFoldedResults,
    collapsedWorkspaces,
    saveCollapsedWorkspaces,
    resultToggles,
    setResultToggles,
    setFilters,
    inPinnedArea,
    projectPinned,
    toggleCollapsed,
    revealProjectRow,
    workspaceCollapsed,
    toggleWorkspace,
  } = params;

  const [locateNotice, setLocateNotice] = useState<"filtered" | "missing" | null>(null);
  const locationRows = useRef(new Map<string, View>());
  const rowRefCallbacks = useRef(new Map<string, (row: View | null) => void>());
  const [locateKey, setLocateKey] = useState<string | null>(null);

  const rowRef = (key: string) => {
    let cb = rowRefCallbacks.current.get(key);
    if (!cb) {
      cb = (row: View | null) => {
        if (row) locationRows.current.set(key, row);
        else locationRows.current.delete(key);
      };
      rowRefCallbacks.current.set(key, cb);
    }
    return cb;
  };

  useEffect(() => {
    if (!locateKey) return;
    const row = locationRows.current.get(locateKey);
    const list = listRef.current;
    if (row && list) {
      row.measureLayout(list.getInnerViewNode(), (_x, y) =>
        list.scrollTo({ y: Math.max(0, y - 42), animated: false }),
      );
    }
    setLocateKey(null);
  }, [locateKey, listRef]);

  /** 展开「已置顶」区域及工作区所在的置顶项目节点（一次写入，避免连续切换互相覆盖）。 */
  const revealPinned = (ws: CatalogWorkspace, clear = false) => {
    const owner = projectBranches.byId.get(JSON.stringify([ws.serverId, ws.projectId]));
    const keys = ["pinned", ...(owner && projectPinned(owner) ? [pinnedFoldKey(owner.key)] : [])];
    const hidden = keys.filter((key) => (clear ? collapsed : folded).has(key));
    if (!hidden.length) return;
    if (filtering && !clear) {
      setFoldedResults((prev) => {
        const next = new Set(prev);
        for (const key of hidden) next.delete(key);
        return next;
      });
      return;
    }
    const next = new Set(collapsed);
    for (const key of hidden) next.delete(key);
    setCollapsed(next);
    writeNavigationCollapsed(configurationHost, mode, next);
  };

  const handleLocateActive = (clear = false, silent = false) => {
    // 活动栏联动触发的自动定位不显示「未找到」「被筛选隐藏」提示。
    const notice = (value: "filtered" | "missing") => {
      if (!silent) setLocateNotice(value);
    };
    const activeAgent = active.agent;
    const agent =
      activeAgent &&
      trackerRef.current.agents.get(JSON.stringify([activeAgent.hostId, activeAgent.id]));
    const target =
      active.workspace ?? (agent ? { hostId: agent.hostId, id: agent.workspaceId } : null);
    const wsKeyCandidate = target ? workspaceKey(target.hostId, target.id) : null;
    const ws = wsKeyCandidate ? workspaceLookup.get(wsKeyCandidate) : undefined;
    if (!ws || !wsKeyCandidate) return notice("missing");
    const ownerKey = JSON.stringify([ws.serverId, ws.projectId]);
    setLocateNotice(null);
    const wsKey = wsKeyCandidate;
    if (!clear && filtering) {
      const wsMatched = Boolean(workspacesByProject.get(ownerKey)?.includes(ws));
      const agentHidden = Boolean(
        revealAgents.has(wsKey) &&
        activeAgent &&
        !agentsByWorkspace
          .get(wsKey)
          ?.some((a) => a.id === activeAgent.id && a.hostId === activeAgent.hostId),
      );
      if (!wsMatched || agentHidden) return notice("filtered");
    }
    if (clear) setFilters(clearFilters());
    if (inPinnedArea(ws) && projectLookup.has(ownerKey)) {
      revealPinned(ws, clear);
      if (activeAgent && clear && collapsedWorkspaces.has(wsKey))
        saveCollapsedWorkspaces(toggleKey(collapsedWorkspaces, wsKey));
      else if (activeAgent && !clear && workspaceCollapsed(wsKey)) toggleWorkspace(wsKey);
      setLocateKey(JSON.stringify(["pinned", wsKey]));
      return;
    }
    const targetGroupBranchKey =
      !clear && mode === "group" && filters.groupId
        ? JSON.stringify(["group", filters.groupId])
        : null;
    const branches = directory.branches.filter(
      (b) => b.ids.includes(ownerKey) && (!targetGroupBranchKey || b.key === targetGroupBranchKey),
    );
    const hidden = clear ? collapsed : folded;
    const branch = branches.find((b) => !hidden.has(b.key)) ?? branches[0];
    if (!branch) return notice("missing");
    if (hidden.has(branch.key)) toggleCollapsed(branch.key, filtering && !clear);
    // Host / 分组视图的项目行折叠时，先展开它所在的宿主 / 分组与项目行。
    if (mode !== "project" && mode !== "name" && !branch.workspacesOnly) {
      revealProjectRow(ownerKey, clear);
    }
    // 定位到会话时展开它所在的工作区。
    if (activeAgent && collapsedWorkspaces.has(wsKey) && (!filtering || clear)) {
      saveCollapsedWorkspaces(toggleKey(collapsedWorkspaces, wsKey));
    } else if (activeAgent && filtering && !clear && resultToggles.has(wsKey)) {
      setResultToggles((prev) => toggleKey(prev, wsKey));
    }
    setLocateKey(JSON.stringify([branch.key, wsKey]));
  };

  // 活动栏联动右侧后，等右侧工作区就绪再静默定位，超时则放弃。
  const [pendingLocate, setPendingLocate] = useState(0);
  useEffect(
    () => subscribeActivityLocate(configurationHost, () => setPendingLocate(Date.now())),
    [configurationHost],
  );
  const activeLocateKey = active.workspace
    ? workspaceKey(active.workspace.hostId, active.workspace.id)
    : null;
  useEffect(() => {
    if (!pendingLocate) return;
    if (Date.now() - pendingLocate > 3000) {
      setPendingLocate(0);
      return;
    }
    if (!activeLocateKey || !workspaceLookup.has(activeLocateKey)) return;
    setPendingLocate(0);
    handleLocateActive(false, true);
  }, [pendingLocate, activeLocateKey, workspaceLookup]);

  /** 实时状态条点按：在树中展开并滚动到该会话所在的工作区；被筛选隐藏时只打开不定位。 */
  const locateAgent = (agent: LiveAgent) => {
    const wsKey = workspaceKey(agent.hostId, agent.workspaceId);
    const ws = workspaceLookup.get(wsKey);
    if (!ws) return;
    const ownerKey = JSON.stringify([ws.serverId, ws.projectId]);
    if (filtering && !workspacesByProject.get(ownerKey)?.includes(ws)) return;
    if (inPinnedArea(ws)) {
      revealPinned(ws);
      if (workspaceCollapsed(wsKey)) toggleWorkspace(wsKey);
      setLocateKey(JSON.stringify(["pinned", wsKey]));
      return;
    }
    const branches = directory.branches.filter((b) => b.ids.includes(ownerKey));
    const branch = branches.find((b) => !folded.has(b.key)) ?? branches[0];
    if (!branch) return;
    if (folded.has(branch.key)) toggleCollapsed(branch.key);
    if (mode !== "project" && mode !== "name" && !branch.workspacesOnly) {
      revealProjectRow(ownerKey, false);
    }
    if (workspaceCollapsed(wsKey)) toggleWorkspace(wsKey);
    setLocateKey(JSON.stringify([branch.key, wsKey]));
  };

  return {
    locateNotice,
    setLocateNotice,
    rowRef,
    handleLocateActive,
    locateAgent,
  };
}
