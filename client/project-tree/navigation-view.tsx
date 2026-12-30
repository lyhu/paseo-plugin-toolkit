import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, ScrollView, Text, type TextInput, View } from "react-native";
import {
  useActionHandler,
  useAgents,
  useProjects,
  useWorkspaces,
  type PluginClientContext,
  type PluginSidebarViewProps,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { ProjectIcon, useToast } from "@getpaseo/plugin/client/ui";
import type { CatalogSnapshot, CatalogWorkspace } from "../workbench/catalog";
import type { WorkbenchModel, WorkbenchProject } from "../workbench/types";
import {
  browse,
  formatProjectCoordinate,
  type Branch,
  type Mode,
  workspaceHints,
} from "./navigation";
import { type LiveAgent, workspaceKey } from "../ui/sidebar/agent-state";
import {
  clearFilters,
  type Filters,
  normalizeFilters,
  searchNavigation,
} from "./navigation-search";
import {
  getNavigationMemoryContext,
  readHoverCardEnabled,
  readLiveStripEnabled,
  readNavigationCollapsed,
  readNavigationOptions,
  setNavigationMemoryContext,
  subscribeNavigationDevice,
  writeLiveStripEnabled,
  writeNavigationCollapsed,
  writeNavigationOptions,
} from "./navigation-device";
import { FOCUS_SEARCH_ACTION, hasActiveFilters, NavigationControls } from "./navigation-controls";
import { NavButton, navigationPalette, navMetrics, stateLabels } from "../ui/sidebar/style";
import { editGroupMembersTabs, groupLabel, nonAllGroups } from "../workbench/groups";
import { tr } from "../platform/i18n";
import { eventMenuAnchor } from "./menu-anchor";
import {
  NavigationActionMenu,
  WorkspacePin,
  type NavigationMenuTarget,
} from "./navigation-actions";
import { archiveSession, formatActionError, unavailableReason } from "./navigation-action-runner";
import { openSessionListPanel } from "../session-title/open-panel";
import { SessionStatusDot, topLiveState, type StatusColors } from "../ui/sidebar/tree-status";
import { sortSessions, type NavigationOptions } from "./navigation-sort";
import { LiveStrip, liveStripAgents } from "./live-strip";
import { ArchivedSection } from "./archived";
import { ProjectPickerDialog } from "../workbench/project-picker";
import { WorkbenchTheme } from "../workbench/components";
import { HistorySearch } from "./history-search";
import { SnapshotManager } from "./snapshot-manager";
import { GroupSort } from "./group-sort";
import { useWorkspaceCreate } from "./workspace-create";
import { useWorkspaceTerminals } from "./workspace-terminals";
import { latestTime } from "../ui/sidebar/relative-time";
import { createHoverCard, type HoverCard } from "./hover-card";
import {
  indexRefs,
  type MenuEventLike,
  pinnedFoldKey,
  projectFoldKey,
  rowActionStyle,
  toggleKey,
} from "./navigation-view/rows";
import { useLiveAgents } from "./navigation-view/use-live-agents";
import { useHiddenProjects } from "./navigation-view/use-hidden-projects";
import { usePinnedItems } from "./navigation-view/use-pinned-items";
import { useNavigationSort } from "./navigation-view/use-navigation-sort";
import { useTreeLocate } from "./navigation-view/use-tree-locate";
import {
  EmptySearchState,
  HiddenProjectsSection,
  LocateNotices,
  PinnedSection,
} from "./navigation-view/sections";
import { renderWorkspaceNode } from "./navigation-view/workspace-nodes";
import { renderBranchNode, type BranchRenderContext } from "./navigation-view/branch-nodes";

export interface NavigationViewProps extends PluginSidebarViewProps {
  configurationHost: string;
  model: WorkbenchModel;
  snapshot: CatalogSnapshot;
  client: PluginClientContext;
}

export function NavigationView({
  configurationHost,
  model,
  snapshot,
  client,
  theme,
  active,
  navigation,
  dismiss,
}: NavigationViewProps) {
  const colors = theme.colors;
  const palette = navigationPalette(colors.surface0);
  const statusColors: StatusColors = {
    running: palette.running,
    permission: palette.permission,
    error: palette.error,
    finished: colors.statusSuccess ?? "#3fb950",
    idle: colors.foregroundMuted,
  };
  const toast = useToast();
  const listRef = useRef<ScrollView>(null);
  const searchInputRef = useRef<TextInput | null>(null);
  const initialMemory = getNavigationMemoryContext(configurationHost);

  // 排序与视图选项按设备保存；浏览方式优先沿用本次会话内存中的选择。
  const [navOptions, setNavOptions] = useState<NavigationOptions>(() =>
    readNavigationOptions(configurationHost),
  );
  const [mode, setMode] = useState<Mode>(() => initialMemory?.mode ?? navOptions.mode);
  const [filters, updateFilters] = useState<Filters>(() =>
    initialMemory?.filters ? normalizeFilters(initialMemory.filters) : clearFilters(),
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(() =>
    readNavigationCollapsed(configurationHost, initialMemory?.mode ?? navOptions.mode),
  );
  useActionHandler(FOCUS_SEARCH_ACTION, () => {
    searchInputRef.current?.focus();
  });

  // 实时状态条默认隐藏，开启后按设备保存，避免已读后树内容反复跳动。
  const [liveStripVisible, setLiveStripVisible] = useState(() =>
    readLiveStripEnabled(configurationHost),
  );
  const toggleLiveStrip = () => {
    const next = !liveStripVisible;
    setLiveStripVisible(next);
    writeLiveStripEnabled(configurationHost, next);
  };

  // 项目行与工作区折叠状态按设备保存，默认全部展开；与浏览方式无关。
  const [collapsedProjects, setCollapsedProjects] = useState(() =>
    readNavigationCollapsed(configurationHost, "collapsed-projects"),
  );
  const [collapsedWorkspaces, setCollapsedWorkspaces] = useState(() =>
    readNavigationCollapsed(configurationHost, "collapsed-workspaces"),
  );
  const [panel, setPanel] = useState<"history" | "snapshots" | null>(null);
  const [actionMenu, setActionMenu] = useState<NavigationMenuTarget | null>(null);
  /** 打开操作菜单的那一行：同一工作区可能同时出现在「已置顶」与树中，只高亮被操作的那一行。 */
  const [menuRow, setMenuRow] = useState<string | null>(null);

  // 查询期间的手动折叠只影响当前结果，不覆盖浏览偏好。
  const [foldedResults, setFoldedResults] = useState(new Set<string>());
  const [resultToggles, setResultToggles] = useState(new Set<string>());
  const setFilters = (next: Filters) => {
    updateFilters(next);
    setFoldedResults(new Set());
    setResultToggles(new Set());
  };

  // 工作区悬停摘要卡片（仅 Web / 桌面端）。
  const cardRef = useRef<HoverCard | null>(null);
  const cardHostRef = useRef(configurationHost);
  cardHostRef.current = configurationHost;
  if (!cardRef.current)
    cardRef.current = createHoverCard({
      isEnabled: () => readHoverCardEnabled(cardHostRef.current),
    });
  const card = cardRef.current;
  card.setColors({
    surface: colors.surface1,
    border: colors.border,
    foreground: colors.foreground,
    muted: colors.foregroundMuted,
    success: colors.statusSuccess ?? "#3fb950",
    warning: palette.permission,
    danger: colors.statusDanger ?? palette.error,
  });
  useEffect(() => card.refresh());
  useEffect(() => () => card.hide(), [card]);

  const openMenu = (target: NavigationMenuTarget, row: string) => {
    cardRef.current?.hide();
    setActionMenu(target);
    setMenuRow(row);
  };

  // 设置页修改本设备侧栏偏好：悬停卡片开关立即生效，「恢复默认」重新读取视图、排序与折叠状态。
  useEffect(
    () =>
      subscribeNavigationDevice(configurationHost, (change) => {
        if (!readHoverCardEnabled(configurationHost)) card.hide();
        if (change !== "reset") return;
        const nextOptions = readNavigationOptions(configurationHost);
        setNavOptions(nextOptions);
        setMode(nextOptions.mode);
        updateFilters(clearFilters());
        setCollapsed(readNavigationCollapsed(configurationHost, nextOptions.mode));
        setLiveStripVisible(readLiveStripEnabled(configurationHost));
        setCollapsedProjects(readNavigationCollapsed(configurationHost, "collapsed-projects"));
        setCollapsedWorkspaces(readNavigationCollapsed(configurationHost, "collapsed-workspaces"));
      }),
    [card, configurationHost],
  );

  // 同步内存上下文
  useEffect(() => {
    setNavigationMemoryContext(configurationHost, {
      mode,
      filters,
      scrollAnchorByMode: getNavigationMemoryContext(configurationHost)?.scrollAnchorByMode ?? {},
    });
  }, [configurationHost, mode, filters]);

  // 切换 mode 时加载该 mode 独立的折叠偏好
  useEffect(() => {
    setCollapsed(readNavigationCollapsed(configurationHost, mode));
  }, [configurationHost, mode]);

  // 公开 SDK 原始引用
  const projectRefs = useProjects();
  const workspaceRefs = useWorkspaces();
  const agentRefs = useAgents();
  const projectById = useMemo(() => indexRefs(projectRefs), [projectRefs]);
  const workspaceById = useMemo(() => indexRefs(workspaceRefs), [workspaceRefs]);
  const agentById = useMemo(() => indexRefs(agentRefs), [agentRefs]);
  // 工作区内的独立终端：Paseo 会为每个终端打开标签页，侧栏与标签栏保持一致。
  const terminalsByWorkspace = useWorkspaceTerminals();

  const creator = useWorkspaceCreate({
    navigation,
    activeWorkspaceKey: active.workspace?.key ?? null,
    notify: (message) => toast.show(message),
    dismiss,
  });

  const { trackerRef, visibleAgents, onlineHostIds, onlineHostKey, readyHosts } = useLiveAgents(
    snapshot,
    model.projects,
  );

  const projectDirectory = useMemo(
    () => browse(snapshot, model.projects, model.preferences, "project"),
    [snapshot, model.projects, model.preferences],
  );
  const directory = useMemo(
    () =>
      mode === "project"
        ? projectDirectory
        : browse(snapshot, model.projects, model.preferences, mode),
    [mode, projectDirectory, snapshot, model.projects, model.preferences],
  );
  const hints = useMemo(() => workspaceHints(snapshot), [snapshot]);
  const searchResult = useMemo(
    () =>
      searchNavigation(
        {
          directory,
          snapshot,
          preferences: model.preferences,
          agents: visibleAgents,
          confirmedOnly: true,
          readyHosts,
        },
        filters,
      ),
    [directory, snapshot, model.preferences, visibleAgents, readyHosts, filters],
  );
  const hostMap = useMemo(
    () => new Map(snapshot.hosts.map((h) => [h.serverId, h] as const)),
    [snapshot.hosts],
  );
  const projectLookup = useMemo(
    () => new Map<string, WorkbenchProject>(directory.projects.map((p) => [p.id, p])),
    [directory.projects],
  );
  const workspaceLookup = useMemo(() => {
    const map = new Map<string, CatalogWorkspace>();
    for (const catalog of Object.values(snapshot.catalogs)) {
      for (const ws of catalog.workspaces) {
        map.set(JSON.stringify([ws.serverId, ws.id]), ws);
      }
    }
    return map;
  }, [snapshot.catalogs]);

  const { workspacesByProject, agentsByWorkspace, revealAgents } = searchResult;
  // 只缓存当前搜索结果和排序方式，折叠再展开时复用。
  const orderedSessions = useMemo(() => {
    const cache = new Map<string, LiveAgent[]>();
    return (key: string) => {
      let rows = cache.get(key);
      if (!rows) {
        rows = sortSessions(agentsByWorkspace.get(key) ?? [], navOptions.sessionSort);
        cache.set(key, rows);
      }
      return rows;
    };
  }, [agentsByWorkspace, navOptions.sessionSort]);
  const filtering = hasActiveFilters(filters);
  const folded = filtering ? foldedResults : collapsed;

  const hidden = useHiddenProjects(snapshot, model);
  const {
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
  } = usePinnedItems({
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
    matchedProjectIds: searchResult.matchedProjectIds,
    accentColor: palette.blue,
  });

  const syncing = useMemo(
    () => onlineHostIds.some((id) => snapshot.coverage[id] === "loading"),
    [snapshot.coverage, onlineHostKey],
  );

  const toggleCollapsed = (key: string, temporary = filtering) => {
    if (temporary) {
      setFoldedResults((prev) => toggleKey(prev, key));
      return;
    }
    const next = toggleKey(collapsed, key);
    setCollapsed(next);
    writeNavigationCollapsed(configurationHost, mode, next);
  };
  const saveCollapsedProjects = (next: Set<string>) => {
    setCollapsedProjects(next);
    writeNavigationCollapsed(configurationHost, "collapsed-projects", next);
  };
  const projectCollapsed = (projectId: string) => {
    const key = projectFoldKey(projectId);
    return filtering ? resultToggles.has(key) : collapsedProjects.has(key);
  };
  const toggleProject = (projectId: string) => {
    const key = projectFoldKey(projectId);
    if (filtering) {
      setResultToggles((prev) => toggleKey(prev, key));
      return;
    }
    saveCollapsedProjects(toggleKey(collapsedProjects, key));
  };
  /** 定位到工作区时展开所在的项目行（仅 Host / 分组视图存在可折叠项目行）。 */
  const revealProjectRow = (projectId: string, clear: boolean) => {
    const key = projectFoldKey(projectId);
    if (!clear && filtering) {
      if (resultToggles.has(key)) setResultToggles((prev) => toggleKey(prev, key));
      return;
    }
    if (collapsedProjects.has(key)) saveCollapsedProjects(toggleKey(collapsedProjects, key));
  };
  const saveCollapsedWorkspaces = (next: Set<string>) => {
    setCollapsedWorkspaces(next);
    writeNavigationCollapsed(configurationHost, "collapsed-workspaces", next);
  };
  const workspaceCollapsed = (wsKey: string) =>
    filtering ? resultToggles.has(wsKey) : collapsedWorkspaces.has(wsKey);
  const toggleWorkspace = (wsKey: string) => {
    if (filtering) {
      setResultToggles((prev) => toggleKey(prev, wsKey));
      return;
    }
    saveCollapsedWorkspaces(toggleKey(collapsedWorkspaces, wsKey));
  };

  const sort = useNavigationSort({
    model,
    snapshot,
    directory,
    projectLookup,
    hostMap,
    listRef,
  });

  const locate = useTreeLocate({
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
  });

  const mountedHostRef = useRef(configurationHost);
  useEffect(() => {
    setLiveStripVisible(readLiveStripEnabled(configurationHost));
    setCollapsedProjects(readNavigationCollapsed(configurationHost, "collapsed-projects"));
    setCollapsedWorkspaces(readNavigationCollapsed(configurationHost, "collapsed-workspaces"));
    if (mountedHostRef.current === configurationHost) return;
    mountedHostRef.current = configurationHost;
    const nextMemory = getNavigationMemoryContext(configurationHost);
    const nextOptions = readNavigationOptions(configurationHost);
    const nextMode = nextMemory?.mode ?? nextOptions.mode;
    setNavOptions(nextOptions);
    setMode(nextMode);
    updateFilters(nextMemory?.filters ? normalizeFilters(nextMemory.filters) : clearFilters());
    setCollapsed(readNavigationCollapsed(configurationHost, nextMode));
    sort.setSortTarget(null);
    setPanel(null);
    locate.setLocateNotice(null);
    setActionMenu(null);
    setMenuRow(null);
  }, [configurationHost]);

  /** 底部「已归档」区域：只读取在线且目录已就绪的 Host。 */
  const readyOnlineHosts = useMemo(
    () => onlineHostIds.filter((id) => snapshot.coverage[id] === "ready"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onlineHostKey, snapshot.coverage],
  );
  const archivedLookup = useMemo(
    () => (hostId: string, workspaceId: string) =>
      workspaceLookup.get(workspaceKey(hostId, workspaceId)),
    [workspaceLookup],
  );
  const isWorkspaceHidden = useMemo(
    () => (hostId: string, workspaceId: string) => {
      const ws = workspaceLookup.get(workspaceKey(hostId, workspaceId));
      return ws ? hidden.hiddenKeys.has(JSON.stringify([ws.serverId, ws.projectId])) : false;
    },
    [workspaceLookup, hidden.hiddenKeys],
  );
  const archivedProjectName = useMemo(
    () => (ws: CatalogWorkspace) =>
      projectLookup.get(JSON.stringify([ws.serverId, ws.projectId]))?.name ?? ws.name,
    [projectLookup],
  );

  /** 浏览方式页签与排序菜单：保存到本设备，浏览方式同时切换当前视图。 */
  const changeOptions = (next: NavigationOptions) => {
    setNavOptions(next);
    writeNavigationOptions(configurationHost, next);
    if (next.mode !== mode) {
      setMode(next.mode);
      sort.setSortTarget(null);
      locate.setLocateNotice(null);
    }
  };

  /** 筛选菜单中的 Provider 选项：来自当前在线 Host 上的会话。 */
  const providers = useMemo(() => {
    const set = new Set<string>();
    for (const agent of visibleAgents.values()) {
      if (agent.provider) set.add(agent.provider);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [visibleAgents]);

  /** 实时状态条：只取当前侧栏可见工作区中的会话。 */
  const stripAgents = useMemo(
    () =>
      liveStripAgents(
        [...visibleAgents.values()].filter((agent) => {
          const ws = workspaceLookup.get(workspaceKey(agent.hostId, agent.workspaceId));
          return ws && !isWorkspaceHidden(agent.hostId, agent.workspaceId);
        }),
      ),
    [visibleAgents, workspaceLookup, isWorkspaceHidden],
  );

  // 全部折叠 / 全部展开：作用于项目（或 Host、分组）分区、Host / 分组视图中的项目行与「已置顶」区域；
  // 展开时同时展开所有项目行与工作区。
  const foldableKeys = [
    ...(pinnedRows.length > 0 ? ["pinned"] : []),
    ...pinnedRows.filter((key) => projectBranches.byKey.has(key)).map(pinnedFoldKey),
    ...directory.branches.map((branch) => branch.key),
  ];
  const foldableProjectKeys =
    mode === "project" || mode === "name"
      ? []
      : [
          ...new Set(
            directory.branches
              .filter((branch) => !branch.workspacesOnly)
              .flatMap((branch) => branch.ids)
              .map(projectFoldKey),
          ),
        ];
  const projectFolded = (key: string) =>
    filtering ? resultToggles.has(key) : collapsedProjects.has(key);
  const allCollapsed =
    foldableKeys.length > 0 &&
    foldableKeys.every((key) => folded.has(key)) &&
    foldableProjectKeys.every(projectFolded);
  const toggleAll = () => {
    if (allCollapsed) {
      if (filtering) {
        setFoldedResults(new Set());
        setResultToggles(new Set());
      } else {
        setCollapsed(new Set());
        writeNavigationCollapsed(configurationHost, mode, new Set());
        saveCollapsedProjects(new Set());
        saveCollapsedWorkspaces(new Set());
      }
      return;
    }
    const next = new Set(foldableKeys);
    if (filtering) {
      setFoldedResults(next);
      setResultToggles(new Set(foldableProjectKeys));
      return;
    }
    setCollapsed(next);
    writeNavigationCollapsed(configurationHost, mode, next);
    saveCollapsedProjects(new Set(foldableProjectKeys));
  };

  const openWorkspaceRow = (ws: CatalogWorkspace) => {
    const host = hostMap.get(ws.serverId);
    const online = host?.status === "online";
    const fresh = snapshot.coverage[ws.serverId] === "ready";
    const destination = workspaceById.get(JSON.stringify([ws.serverId, ws.id]));
    if (online && fresh && destination) {
      navigation.openWorkspace(destination);
    }
  };
  const openAgentRow = (agent: LiveAgent) => {
    const host = hostMap.get(agent.hostId);
    const online = host?.status === "online";
    const destination = agentById.get(JSON.stringify([agent.hostId, agent.id]));
    if (online && visibleAgents.has(JSON.stringify([agent.hostId, agent.id])) && destination) {
      navigation.openAgent(destination);
    }
  };
  /** 项目在线实例的原生引用：用于项目图标、「+」新建工作区与空项目打开。 */
  const projectRefFor = (project: WorkbenchProject | undefined, requireOnline = true) => {
    const instance = project?.instances[0];
    if (!instance) return undefined;
    const online =
      hostMap.get(instance.serverId)?.status === "online" &&
      snapshot.coverage[instance.serverId] === "ready";
    if (requireOnline && !online) return undefined;
    return projectById.get(JSON.stringify([instance.serverId, instance.projectId]));
  };
  const openEmptyProject = (project: WorkbenchProject) => {
    const destination = projectRefFor(project);
    if (destination) navigation.openProject(destination);
  };
  /** 项目行「+」：交给 Paseo 原生项目入口新建 workspace，多 Host 项目取第一台在线实例。 */
  const newWorkspaceTarget = (ids: readonly string[]) => {
    for (const id of ids) {
      const ref = projectRefFor(projectLookup.get(id));
      if (ref) return ref;
    }
    return undefined;
  };
  const webContextMenu = (target: NavigationMenuTarget, row: string) =>
    Platform.OS === "web"
      ? {
          onContextMenu: (event: MenuEventLike) => {
            event.preventDefault?.();
            openMenu({ ...target, anchor: eventMenuAnchor(event) }, row);
          },
        }
      : {};
  const openLongPressMenu = (event: unknown, target: NavigationMenuTarget, row: string) => {
    const anchor = eventMenuAnchor(event);
    openMenu(
      {
        ...target,
        anchor: anchor.x || anchor.y ? anchor : { x: 24, y: 120 },
      },
      row,
    );
  };

  const nativeNames = useMemo(
    () => new Map(model.projects.map((project) => [project.id, project.name] as const)),
    [model.projects],
  );
  const projectWorkspaceKeys = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const catalog of Object.values(snapshot.catalogs)) {
      for (const ws of catalog.workspaces) {
        const projectId = JSON.stringify([ws.serverId, ws.projectId]);
        const list = map.get(projectId) ?? [];
        list.push(workspaceKey(ws.serverId, ws.id));
        map.set(projectId, list);
      }
    }
    return map;
  }, [snapshot.catalogs]);
  const hostName = (id: string) => hostMap.get(id)?.label || id;
  const projectTarget = (
    project: Branch,
    ids: readonly string[],
    displayName: string,
  ): Extract<NavigationMenuTarget, { kind: "project" }> => {
    const hostIds = new Set(
      ids.flatMap(
        (id) => projectLookup.get(id)?.instances.map((instance) => instance.serverId) ?? [],
      ),
    );
    const hosts = [...hostIds].map(hostName).join("、");
    const hostPaths = ids
      .flatMap((id) => projectLookup.get(id)?.instances ?? [])
      .filter((instance) => instance.path.length > 0)
      .map((instance) => ({ hostId: instance.serverId, path: instance.path }));
    const path = hostPaths[0]?.path;
    return {
      kind: "project",
      coordinate: formatProjectCoordinate(hosts, displayName),
      name: project.label,
      path,
      hostPaths,
      originalName: (project.ids[0] && nativeNames.get(project.ids[0])) || project.label,
      pinKey: project.key,
      aliases: project.aliases ?? [project.key],
      workspaceKeys: [...new Set(ids.flatMap((id) => projectWorkspaceKeys.get(id) ?? []))],
      projectIds: [...ids],
      enabled: model.editable,
      anchor: { x: 0, y: 0 },
    };
  };
  /** 项目图标：优先 Paseo 原生 ProjectIcon，项目引用不可用时回退为彩色首字母方块。 */
  const projectIcon = (project: WorkbenchProject | undefined, name: string) => {
    const ref = projectRefFor(project, false);
    if (ref) return <ProjectIcon project={ref} size={16} displayName={name} />;
    return (
      <View
        style={{
          width: 16,
          height: 16,
          borderRadius: 4,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: palette.blue + "33",
        }}
      >
        <Text style={{ color: palette.blue, fontSize: 10, fontWeight: "700" }}>
          {(name.trim()[0] ?? "?").toUpperCase()}
        </Text>
      </View>
    );
  };
  const hostPillLabel = (ids: readonly string[]) => {
    if (ids.length > 1) return tr("{0} 台", { "0": ids.length });
    const instance = projectLookup.get(ids[0] ?? "")?.instances[0];
    const host = instance && hostMap.get(instance.serverId);
    return host?.label || instance?.serverId || "";
  };
  /** 工作区最后交互时间：工作区自身活动时间与其下全部会话（不受搜索筛选影响）最后交互时间中的最晚者。 */
  const workspaceLastActive = (ws: CatalogWorkspace) =>
    latestTime([
      ws.lastActivityAt,
      ...trackerRef.current.forWorkspace(ws.serverId, ws.id).map((agent) => agent.lastActiveAt),
    ]);
  const branchAgents = (ids: readonly string[], includePinned = false) =>
    ids.flatMap((id) =>
      (includePinned ? (workspacesByProject.get(id) ?? []) : treeWorkspaces(id)).flatMap(
        (ws) => agentsByWorkspace.get(workspaceKey(ws.serverId, ws.id)) ?? [],
      ),
    );
  /** 折叠后的汇总：最高优先级状态点（空闲不显示）。 */
  const collapsedDot = (agents: readonly LiveAgent[]) => {
    const top = topLiveState(agents);
    if (!top || top === "idle") return null;
    return (
      <View
        accessibilityLabel={tr(stateLabels[top])}
        style={{ paddingHorizontal: 4, alignItems: "center", justifyContent: "center" }}
      >
        <SessionStatusDot state={top} colors={statusColors} />
      </View>
    );
  };
  /** 项目行置顶按钮：已置顶时常驻，未置顶时仅在悬停或聚焦且可编辑时显示。 */
  const projectPinButton = (branch: Branch | undefined, rowActive: boolean) => {
    if (!branch) return null;
    const pinned = projectPinned(branch);
    if (!pinned && !(rowActive && model.editable)) return null;
    return (
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={tr(pinned ? "取消置顶项目" : "置顶项目")}
        disabled={!model.editable}
        onPress={() => setPinned(branch.key, !pinned, branch.aliases ?? [branch.key])}
        style={rowActionStyle}
      >
        <WorkspacePin color={pinned ? palette.blue : colors.foregroundMuted} />
      </NavButton>
    );
  };

  /** 工作区「…」/ 右键菜单顶部的新建项，与下方的工作区操作用分隔线隔开。 */
  const workspaceCreateItems = (ref: WorkspaceRef | undefined) =>
    !ref
      ? []
      : creator.canCreateAgent
        ? [
            {
              label: "新建 Agent 会话",
              icon: "MessageSquarePlus",
              run: () => creator.createAgent(ref),
            },
            { label: "新建终端", icon: "SquareTerminal", run: () => creator.createTerminal(ref) },
          ]
        : [{ label: "打开工作区", icon: "FolderOpen", run: () => navigation.openWorkspace(ref) }];

  const openSessionList = (workspaceId: string) => openSessionListPanel(client, workspaceId);
  const refreshCatalog = () => {
    try {
      void Promise.resolve(model.refresh()).catch(() => undefined);
    } catch {
      /* 目录会在下一次同步时刷新。 */
    }
  };
  const archivingRef = useRef(new Set<string>());
  const [archivingSessions, setArchivingSessions] = useState<Set<string>>(() => new Set());
  /** 会话归档不弹确认：直接执行，由右侧「会话列表」顶部的 8 秒撤销条兜底。 */
  const archiveSessionFromRow = async (target: NavigationMenuTarget) => {
    if (target.kind !== "session") return;
    const reason = unavailableReason(target);
    if (reason) {
      toast.show(reason);
      return;
    }
    const key = JSON.stringify([target.hostId, target.agentId]);
    if (archivingRef.current.has(key)) return;
    archivingRef.current.add(key);
    setArchivingSessions(new Set(archivingRef.current));
    try {
      await archiveSession(target, {
        model,
        client,
        configurationHost,
        setPinned,
        onGroupDeleted: (groupId) => {
          if (filters.groupId === groupId) setFilters({ ...filters, groupId: null });
        },
        refreshCatalog,
        openSessionList,
      });
    } catch (cause) {
      toast.error(formatActionError(cause));
    } finally {
      archivingRef.current.delete(key);
      setArchivingSessions(new Set(archivingRef.current));
    }
  };

  const branchCtx: BranchRenderContext = {
    colors,
    palette,
    statusColors,
    snapshot,
    model,
    mode,
    active,
    navigation,
    filters,
    filtering,
    navOptions,
    matchedProjectIds: searchResult.matchedProjectIds,
    pinnedProjectIds,
    folded,
    workspacesByProject,
    treeWorkspaces,
    allPinned,
    branchAgents,
    hostMap,
    hostName,
    hostPillLabel,
    projectLookup,
    projectBranches,
    workspaceById,
    agentById,
    agentsByWorkspace,
    revealAgents,
    terminalsByWorkspace,
    hints,
    readyHosts,
    trackerRef,
    card,
    menuRow,
    archivingSessions,
    isPinned,
    setPinned,
    canCreateAgent: creator.canCreateAgent,
    createAgent: creator.createAgent,
    workspaceCreateItems,
    shiftProjectItems: sort.shiftProjectItems,
    groupInScope: sort.groupInScope,
    workspaceCollapsed,
    toggleWorkspace,
    orderedSessions,
    workspaceLastActive,
    collapsedDot,
    rowRef: locate.rowRef,
    openMenu,
    webContextMenu,
    openLongPressMenu,
    openWorkspaceRow,
    openAgentRow,
    archiveSessionFromRow,
    projectRefFor,
    projectTarget,
    projectIcon,
    projectPinButton,
    newWorkspaceTarget,
    openEmptyProject,
    toggleCollapsed,
    projectCollapsed,
    toggleProject,
    setPickerGroup: sort.setPickerGroup,
    startSort: sort.startSort,
    sortGroupsItem: sort.sortGroupsItem,
    groups: sort.groups,
    saveGroupOrder: sort.saveGroupOrder,
    shiftItems: sort.shiftItems,
  };

  return (
    <View
      testID="toolkit-navigation"
      style={{
        flex: 1,
        backgroundColor: colors.surface0,
        paddingHorizontal: navMetrics.space.md,
        paddingTop: navMetrics.space.md,
        paddingBottom: navMetrics.space.sm,
        gap: navMetrics.space.sm,
      }}
    >
      <NavigationControls
        theme={theme}
        totalProjects={directory.projects.length}
        resultCount={filtering ? searchResult.hits.length : undefined}
        syncing={syncing}
        filters={filters}
        options={{ ...navOptions, mode }}
        counts={searchResult.counts}
        providers={providers}
        allCollapsed={allCollapsed}
        onToggleAll={toggleAll}
        onChangeOptions={changeOptions}
        hosts={snapshot.hosts.map((h) => ({
          id: h.serverId,
          label: h.label || h.serverId,
          online: h.status === "online",
        }))}
        groups={nonAllGroups(model.preferences.tabs)
          .map((t) => ({ id: t.id, label: groupLabel(t) }))
          .concat({ id: "ungrouped", label: tr("未分组") })}
        hasActiveTarget={Boolean(active?.workspace || active?.agent)}
        liveStripVisible={liveStripVisible}
        liveStripCount={stripAgents.length}
        onToggleLiveStrip={toggleLiveStrip}
        searchInputRef={searchInputRef}
        onHistory={() => setPanel("history")}
        onResetAll={() => {
          setFilters(clearFilters());
          changeOptions({ ...navOptions, mode: "project" });
          listRef.current?.scrollTo({ y: 0, animated: false });
          locate.setLocateNotice(null);
        }}
        onSortBranches={
          model.editable && (mode === "project" || mode === "host")
            ? () => sort.startSort({ kind: mode })
            : undefined
        }
        onManageGroups={(event) => {
          const anchor = eventMenuAnchor(event);
          if (mode !== "group") {
            setFilters(clearFilters());
            changeOptions({ ...navOptions, mode: "group" });
          }
          openMenu(
            {
              kind: "group-tools",
              name: tr("管理分组"),
              enabled: model.editable,
              anchor: { x: anchor.x - 200, y: anchor.y + 8 },
              groupItems: [
                sort.sortGroupsItem,
                { label: "展示快照", icon: "History", run: () => setPanel("snapshots") },
              ],
            },
            "group-tools",
          );
        }}
        onLocateActive={() => locate.handleLocateActive()}
        onChangeFilters={(next) => {
          setFilters(next);
          locate.setLocateNotice(null);
        }}
        onClearFiltersKeepMode={() => {
          setFilters(clearFilters());
          locate.setLocateNotice(null);
        }}
      />

      {liveStripVisible ? (
        <LiveStrip
          theme={theme}
          statusColors={statusColors}
          agents={filtering ? [] : stripAgents}
          activeAgent={active.agent}
          workspaceName={(agent) =>
            workspaceLookup.get(workspaceKey(agent.hostId, agent.workspaceId))?.name ?? ""
          }
          onOpen={(agent) => {
            openAgentRow(agent);
            locate.locateAgent(agent);
          }}
        />
      ) : null}

      <LocateNotices
        locateNotice={locate.locateNotice}
        pinError={pinError}
        palette={palette}
        colors={colors}
        onClearAndLocate={() => locate.handleLocateActive(true)}
      />

      <ScrollView
        ref={listRef}
        style={{ flex: 1 }}
        onScroll={() => card.hide()}
        scrollEventThrottle={100}
        contentContainerStyle={{ gap: navMetrics.space.xs, paddingBottom: navMetrics.space.md }}
      >
        {sort.sortTarget !== null ? null : filtering && searchResult.hits.length === 0 ? (
          <EmptySearchState
            palette={palette}
            muted={colors.foregroundMuted}
            onClear={() =>
              setFilters(
                hasActiveFilters({ ...filters, text: "" })
                  ? { ...clearFilters(), text: filters.text }
                  : clearFilters(),
              )
            }
          />
        ) : (
          <>
            {pinnedRows.length > 0 ? (
              <PinnedSection
                pinnedRows={pinnedRows}
                pinsCollapsed={pinsCollapsed}
                pinRoot={pinRoot}
                palette={palette}
                colors={colors}
                projectBranchesByKey={projectBranches.byKey}
                workspaceLookup={workspaceLookup}
                projectLookup={projectLookup}
                onToggle={() => toggleCollapsed("pinned")}
                renderPinnedBranch={(branch) => renderBranchNode(branchCtx, branch, true)}
                renderPinnedWorkspace={(ws, projectName) =>
                  renderWorkspaceNode(branchCtx, ws, {
                    foldKey: "pinned",
                    showHost: true,
                    projectName,
                  })
                }
              />
            ) : null}
            {directory.branches.map((branch) => renderBranchNode(branchCtx, branch))}
          </>
        )}
        {sort.sortTarget !== null && (
          <GroupSort
            key={
              sort.sortTarget.kind === "group-projects"
                ? JSON.stringify(sort.sortTarget)
                : sort.sortTarget.kind
            }
            theme={theme}
            items={sort.sortItems}
            title={sort.sortTitle}
            editable={
              model.editable && (sort.sortTarget.kind !== "group-projects" || !!sort.sortedTab)
            }
            onClose={() => sort.setSortTarget(null)}
            onSave={sort.saveSortOrder}
          />
        )}
        {sort.sortTarget === null &&
        !filters.unreadOnly &&
        (!filtering || (navOptions.includeArchived && filters.text.trim())) ? (
          <ArchivedSection
            theme={theme}
            client={client}
            configurationHost={configurationHost}
            hostIds={readyOnlineHosts}
            hostName={hostName}
            lookup={archivedLookup}
            projectName={archivedProjectName}
            isWorkspaceHidden={isWorkspaceHidden}
            searchText={filtering ? filters.text : undefined}
          />
        ) : null}
        {sort.sortTarget === null && !filtering && hidden.hiddenCount > 0 && (
          <HiddenProjectsSection
            hiddenCount={hidden.hiddenCount}
            showHidden={hidden.showHidden}
            hiddenProjects={hidden.hiddenProjects}
            staleHiddenKeys={hidden.staleHiddenKeys}
            hostMap={hostMap}
            editable={model.editable}
            restoringProject={hidden.restoringProject}
            restoreError={hidden.restoreError}
            palette={palette}
            colors={colors}
            onToggle={() => hidden.setShowHidden((value) => !value)}
            onRestore={(id) => void hidden.restoreProject(id)}
          />
        )}
      </ScrollView>

      {panel && (
        <WorkbenchTheme.Provider value={theme} key={configurationHost}>
          {panel === "history" ? (
            <HistorySearch
              model={model}
              agents={visibleAgents}
              query={filters.text}
              onClose={() => setPanel(null)}
              onOpen={(agent) => {
                if (!agentById.has(JSON.stringify([agent.hostId, agent.id])))
                  throw new Error(tr("会话不可用，请刷新后重试。"));
                openAgentRow(agent);
                setPanel(null);
                locate.locateAgent(agent);
              }}
            />
          ) : (
            <SnapshotManager model={model} client={client} onClose={() => setPanel(null)} />
          )}
        </WorkbenchTheme.Provider>
      )}
      {sort.pickerTab && (
        <WorkbenchTheme.Provider value={theme}>
          <ProjectPickerDialog
            key={sort.pickerTab.id}
            title={tr("添加项目")}
            detail={groupLabel(sort.pickerTab)}
            projects={directory.projects}
            hosts={model.hosts}
            initialSelected={sort.pickerTab.projectIds ?? []}
            editable={model.editable}
            confirmLabel={tr("保存")}
            onClose={() => sort.setPickerGroup(null)}
            onSave={async (added, removed) => {
              if (!added.length && !removed.length) return;
              await model.savePreferences({
                tabs: editGroupMembersTabs(
                  model.preferences.tabs,
                  sort.pickerTab!.id,
                  added,
                  removed,
                ),
              });
            }}
          />
        </WorkbenchTheme.Provider>
      )}
      <NavigationActionMenu
        target={actionMenu}
        setPinned={setPinned}
        theme={theme}
        model={model}
        client={client}
        configurationHost={configurationHost}
        openSessionList={openSessionList}
        onClose={() => {
          setActionMenu(null);
          setMenuRow(null);
        }}
        onGroupDeleted={(groupId) => {
          if (filters.groupId === groupId) setFilters({ ...filters, groupId: null });
        }}
      />
    </View>
  );
}
