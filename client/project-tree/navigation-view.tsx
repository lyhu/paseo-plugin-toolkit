import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, type TextInput, View } from "react-native";
import {
  getPaseoClient,
  useAgents,
  useProjects,
  useWorkspaces,
  type PluginClientContext,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import type { CatalogSnapshot, CatalogWorkspace } from "./catalog";
import type { WorkbenchModel, WorkbenchProject } from "../workbench/types";
import { browse, type Mode, workspaceHints } from "./navigation";
import {
  createLiveAgentTracker,
  type LiveAgent,
  LIVE_STATE_ORDER,
  workspaceKey,
} from "./agent-state";
import { clearFilters, type Filters, searchNavigation } from "./navigation-search";
import { observeAgents } from "../agent-directory";
import {
  getNavigationMemoryContext,
  readNavigationCollapsed,
  setNavigationMemoryContext,
  writeNavigationCollapsed,
} from "./navigation-device";
import { Icon } from "@getpaseo/plugin/client/ui";
import {
  hasActiveFilters,
  hoverTransition,
  NavigationControls,
  NavButton,
  navigationPalette,
  stateText,
} from "./navigation-controls";
import { toggleFavoriteGroup } from "../workbench/groups";
import { FAVORITES_GROUP_NAME } from "../../shared/workbench/names";
import { tr } from "../i18n";

export interface NavigationViewProps extends PluginSidebarViewProps {
  configurationHost: string;
  model: WorkbenchModel;
  snapshot: CatalogSnapshot;
  client: PluginClientContext;
}

function RunningAgentBorder() {
  const gradient = useId();
  return (
    <svg
      data-toolkit-running-border=""
      aria-hidden="true"
      focusable="false"
      style={{
        position: "absolute",
        left: 1,
        top: 1,
        width: "calc(100% - 2px)",
        height: "calc(100% - 2px)",
        overflow: "visible",
        pointerEvents: "none",
      }}
      fill="none"
      stroke={`url(#${gradient})`}
    >
      <style>{`
        @keyframes toolkit-agent-orbit { to { stroke-dashoffset: -100; } }
        @media (prefers-reduced-motion: no-preference) {
          [data-toolkit-running-border] .toolkit-agent-light {
            stroke-dasharray: 23 77;
            animation: toolkit-agent-orbit 3.6s linear infinite;
          }
        }
      `}</style>
      <defs>
        <linearGradient id={gradient} x1="0%" y1="0%" x2="100%" y2="35%">
          <stop stopColor="#58dfdc" />
          <stop offset="36%" stopColor="#69aaff" />
          <stop offset="70%" stopColor="#ad8aff" />
          <stop offset="100%" stopColor="#f38ec8" />
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" rx="5" strokeOpacity="0.28" />
      <rect
        className="toolkit-agent-light"
        width="100%"
        height="100%"
        rx="5"
        pathLength="100"
        strokeWidth="1.5"
        strokeLinecap="round"
        style={{ filter: "drop-shadow(0 0 2px #908aff99)" }}
      />
    </svg>
  );
}

function WorkspaceLine({
  active,
  enabled,
  palette,
  children,
}: {
  active: boolean;
  enabled: boolean;
  palette: ReturnType<typeof navigationPalette>;
  children: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  const over = enabled && hovered;
  return (
    <View
      onPointerEnter={(event) => {
        if (event.nativeEvent.pointerType !== "touch") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      style={{
        ...hoverTransition,
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        borderRadius: 8,
        backgroundColor: active
          ? over
            ? palette.selectedHover
            : palette.selected
          : over
            ? palette.hover
            : "transparent",
      }}
    >
      {active && (
        <View
          style={{
            pointerEvents: "none",
            position: "absolute",
            left: 0,
            width: 3,
            top: 9,
            bottom: 9,
            borderRadius: 2,
            backgroundColor: palette.blue,
          }}
        />
      )}
      {children}
    </View>
  );
}

function indexRefs<T extends { hostId: string; id: string }>(refs: readonly T[]) {
  return new Map(refs.map((ref) => [JSON.stringify([ref.hostId, ref.id]), ref] as const));
}

export function NavigationView({
  configurationHost,
  model,
  snapshot,
  client,
  theme,
  active,
  navigation,
  layout,
  dismiss,
}: NavigationViewProps) {
  const colors = theme.colors;
  const palette = navigationPalette(colors.surface0);
  const listRef = useRef<ScrollView>(null);
  const [width, setWidth] = useState(365);
  const stateColor = (state: LiveAgent["state"]) =>
    state === "permission" || state === "running" || state === "error"
      ? palette[state]
      : state === "finished"
        ? colors.statusSuccess
        : colors.foregroundMuted;
  const searchInputRef = useRef<TextInput | null>(null);
  const initialMemory = getNavigationMemoryContext(configurationHost);

  const [mode, setMode] = useState<Mode>(initialMemory?.mode ?? "project");
  const [filters, updateFilters] = useState<Filters>(initialMemory?.filters ?? clearFilters());
  const [filterOpen, setFilterOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(() =>
    readNavigationCollapsed(configurationHost, initialMemory?.mode ?? "project"),
  );
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<Set<string>>(new Set());
  const [locateNotice, setLocateNotice] = useState<"filtered" | "missing" | null>(null);
  const [agentVersion, setAgentVersion] = useState(0);
  const [readyHosts, setReadyHosts] = useState<Set<string>>(new Set());

  const trackerRef = useRef(createLiveAgentTracker());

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

  // 可见工作区集合（排除系统项目）
  const visibleWorkspaces = useMemo(() => {
    const systemIds = new Set(model.projects.filter((p) => p.system).map((p) => p.id));
    const set = new Set<string>();
    for (const catalog of Object.values(snapshot.catalogs)) {
      for (const ws of catalog.workspaces) {
        if (systemIds.has(JSON.stringify([ws.serverId, ws.projectId]))) continue;
        set.add(workspaceKey(ws.serverId, ws.id));
      }
    }
    return set;
  }, [snapshot.catalogs, model.projects]);

  const onlineHostIds = useMemo(
    () => snapshot.hosts.filter((h) => h.status === "online").map((h) => h.serverId),
    [snapshot.hosts],
  );
  const onlineHostKey = JSON.stringify(onlineHostIds);
  const visibilityKey = JSON.stringify([...visibleWorkspaces].sort());

  // 订阅每台在线 Host 的实时 Agent 目录
  useEffect(() => {
    trackerRef.current = createLiveAgentTracker();
    const onlineSet = new Set(onlineHostIds);
    for (const host of snapshot.hosts) {
      if (!onlineSet.has(host.serverId)) {
        trackerRef.current.clearHost(host.serverId);
      }
    }
    setReadyHosts((prev) => {
      const next = new Set<string>();
      for (const id of prev) if (onlineSet.has(id)) next.add(id);
      return next;
    });

    const cleanups: Array<() => void> = [];
    for (const hostId of onlineHostIds) {
      let api: ReturnType<typeof getPaseoClient> | null = null;
      try {
        api = getPaseoClient(hostId);
      } catch {
        continue;
      }
      if (!api?.agents?.list) continue;
      const stop = observeAgents(api, {
        upsert(agent) {
          trackerRef.current.upsert(hostId, agent as never, visibleWorkspaces);
          setAgentVersion((v) => v + 1);
        },
        remove(id) {
          trackerRef.current.remove(hostId, id);
          setAgentVersion((v) => v + 1);
        },
        phase(value) {
          setReadyHosts((prev) => {
            const next = new Set(prev);
            if (value === "ready") next.add(hostId);
            else next.delete(hostId);
            return next;
          });
        },
      });
      cleanups.push(stop);
    }
    return () => {
      for (const stop of cleanups) stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlineHostKey, visibilityKey]);

  const directory = useMemo(
    () => browse(snapshot, model.projects, model.preferences, mode),
    [snapshot, model.projects, model.preferences, mode],
  );

  const hints = useMemo(() => workspaceHints(snapshot), [snapshot]);

  const searchResult = useMemo(
    () =>
      searchNavigation(
        {
          directory,
          snapshot,
          preferences: model.preferences,
          agents: trackerRef.current.agents,
          readyHosts,
        },
        filters,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [directory, snapshot, model.preferences, agentVersion, readyHosts, filters],
  );

  const hostMap = useMemo(
    () => new Map(snapshot.hosts.map((h) => [h.serverId, h] as const)),
    [snapshot.hosts],
  );

  const projectLookup = useMemo(
    () => new Map<string, WorkbenchProject>(directory.projects.map((p) => [p.id, p])),
    [directory.projects],
  );

  const { workspacesByProject, agentsByWorkspace, revealAgents } = searchResult;
  const filtering = hasActiveFilters(filters);
  // 查询期间的手动折叠只影响当前结果，不覆盖浏览偏好。
  const [foldedResults, setFoldedResults] = useState(new Set<string>());
  const [resultToggles, setResultToggles] = useState(new Set<string>());
  const setFilters = (next: Filters) => {
    updateFilters(next);
    setFoldedResults(new Set());
    setResultToggles(new Set());
  };
  const folded = filtering ? foldedResults : collapsed;
  const toggleKey = (keys: Set<string>, key: string) => {
    const next = new Set(keys);
    if (!next.delete(key)) next.add(key);
    return next;
  };

  const workspaceLookup = useMemo(() => {
    const map = new Map<string, CatalogWorkspace>();
    for (const catalog of Object.values(snapshot.catalogs)) {
      for (const ws of catalog.workspaces) {
        map.set(JSON.stringify([ws.serverId, ws.id]), ws);
      }
    }
    return map;
  }, [snapshot.catalogs]);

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
    if (online && readyHosts.has(agent.hostId) && destination) {
      navigation.openAgent(destination);
    }
  };

  const openEmptyProject = (project: WorkbenchProject) => {
    const instance = project.instances[0];
    if (!instance) return;
    const host = hostMap.get(instance.serverId);
    const online = host?.status === "online";
    const destination = projectById.get(JSON.stringify([instance.serverId, instance.projectId]));
    if (online && snapshot.coverage[instance.serverId] === "ready" && destination) {
      navigation.openProject(destination);
    }
  };

  const locationRows = useRef(new Map<string, View>());
  const [locateKey, setLocateKey] = useState<string | null>(null);
  const rowRef = (key: string) => (row: View | null) => {
    if (row) locationRows.current.set(key, row);
    else locationRows.current.delete(key);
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
  }, [locateKey]);

  const handleLocateActive = (clear = false) => {
    const agent =
      active.agent &&
      trackerRef.current.agents.get(JSON.stringify([active.agent.hostId, active.agent.id]));
    const target =
      active.workspace ?? (agent ? { hostId: agent.hostId, id: agent.workspaceId } : null);
    const ws = target && workspaceLookup.get(workspaceKey(target.hostId, target.id));
    if (!ws) return setLocateNotice("missing");
    const ownerKey = JSON.stringify([ws.serverId, ws.projectId]);
    setLocateNotice(null);
    const wsKey = workspaceKey(ws.serverId, ws.id);
    if (
      !clear &&
      filtering &&
      (!workspacesByProject.get(ownerKey)?.includes(ws) ||
        (revealAgents.has(wsKey) &&
          active.agent &&
          !agentsByWorkspace
            .get(wsKey)
            ?.some((a) => a.id === active.agent?.id && a.hostId === active.agent.hostId)))
    ) {
      return setLocateNotice("filtered");
    }
    if (clear) setFilters(clearFilters());
    const branches = directory.branches.filter(
      (b) =>
        b.ids.includes(ownerKey) &&
        (clear ||
          mode !== "group" ||
          !filters.groupId ||
          b.key === JSON.stringify(["group", filters.groupId])),
    );
    const hidden = clear ? collapsed : folded;
    const branch = branches.find((b) => !hidden.has(b.key)) ?? branches[0];
    if (!branch) return setLocateNotice("missing");
    if (hidden.has(branch.key)) toggleCollapsed(branch.key, filtering && !clear);
    setLocateKey(JSON.stringify([branch.key, workspaceKey(ws.serverId, ws.id)]));
  };

  const compactWidth = Boolean(layout?.compact) || width < 260;

  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{ flex: 1, backgroundColor: colors.surface0, padding: 10, gap: 6 }}
    >
      <NavigationControls
        theme={theme}
        totalProjects={directory.projects.length}
        resultCount={filtering ? searchResult.hits.length : undefined}
        syncing={syncing}
        mode={mode}
        filters={filters}
        counts={searchResult.counts}
        hosts={snapshot.hosts.map((h) => ({
          id: h.serverId,
          label: h.label || h.serverId,
          online: h.status === "online",
        }))}
        groups={model.preferences.tabs
          .filter((t) => t.id !== "all")
          .map((t) => ({ id: t.id, label: t.name }))
          .concat({ id: "ungrouped", label: tr("未分组") })}
        filterOpen={filterOpen}
        compactWidth={compactWidth}
        hasActiveTarget={Boolean(active?.workspace || active?.agent)}
        searchInputRef={searchInputRef}
        onResetAll={() => {
          setFilters(clearFilters());
          setMode("project");
          setFilterOpen(false);
          listRef.current?.scrollTo({ y: 0, animated: false });
          setLocateNotice(null);
        }}
        onLocateActive={() => handleLocateActive()}
        onSelectMode={(next) => {
          setMode(next);
          setLocateNotice(null);
        }}
        onChangeFilters={(next) => {
          setFilters(next);
          setLocateNotice(null);
        }}
        onClearFiltersKeepMode={() => {
          setFilters(clearFilters());
          setLocateNotice(null);
        }}
        onToggleFilterOpen={() => setFilterOpen((v) => !v)}
      />

      {locateNotice === "filtered" ? (
        <View
          style={{
            padding: 8,
            borderRadius: 6,
            backgroundColor: colors.surface1,
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
            {tr("当前位置被筛选隐藏")}
          </Text>
          <NavButton
            palette={palette}
            accessibilityRole="button"
            accessibilityLabel={tr("清除条件并定位")}
            onPress={() => handleLocateActive(true)}
          >
            <Text style={{ color: colors.accent ?? colors.foreground, fontSize: 12 }}>
              {tr("清除条件并定位")}
            </Text>
          </NavButton>
        </View>
      ) : null}

      {locateNotice === "missing" ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{tr("当前目标已失效")}</Text>
      ) : null}

      <ScrollView
        ref={listRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 5, paddingBottom: 16 }}
      >
        {filtering && searchResult.hits.length === 0 ? (
          <View style={{ padding: 16, gap: 8, alignItems: "center" }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
              {tr("没有匹配的结果")}
            </Text>
            <NavButton
              palette={palette}
              accessibilityRole="button"
              accessibilityLabel={tr("清筛选")}
              onPress={() =>
                setFilters(
                  hasActiveFilters({ ...filters, text: "" })
                    ? { ...clearFilters(), text: filters.text }
                    : clearFilters(),
                )
              }
            >
              <Text style={{ color: colors.accent ?? colors.foreground, fontSize: 12 }}>
                {tr("清筛选")}
              </Text>
            </NavButton>
          </View>
        ) : (
          directory.branches.map((branch) => {
            const visibleIds = filtering
              ? branch.ids.filter((id) => searchResult.matchedProjectIds.has(id))
              : branch.ids;
            if (filtering && visibleIds.length === 0) return null;
            if (
              mode === "group" &&
              filters.groupId &&
              branch.key !== JSON.stringify(["group", filters.groupId])
            )
              return null;
            const isCollapsed = folded.has(branch.key);
            const projectMode = mode === "project" || mode === "name";
            const instance = projectLookup.get(visibleIds[0])?.instances[0];
            const firstHost = instance && hostMap.get(instance.serverId);
            const meta = !projectMode
              ? tr("{0} 个项目", { "0": visibleIds.length })
              : visibleIds.length > 1
                ? tr("{0} 台", { "0": visibleIds.length })
                : isCollapsed
                  ? firstHost?.label
                  : undefined;
            const branchAgents = !isCollapsed
              ? []
              : visibleIds.flatMap((id) =>
                  (workspacesByProject.get(id) ?? []).flatMap(
                    (ws) => agentsByWorkspace.get(workspaceKey(ws.serverId, ws.id)) ?? [],
                  ),
                );
            const summary = LIVE_STATE_ORDER.slice(0, 3)
              .map((state) => ({
                state,
                n: branchAgents.filter((a) => a.state === state).length,
              }))
              .filter((item) => item.n)
              .slice(0, 2);

            return (
              <View key={branch.key} style={{ gap: 1 }}>
                <NavButton
                  palette={palette}
                  accessibilityRole="button"
                  accessibilityLabel={branch.label}
                  accessibilityState={{ expanded: !isCollapsed }}
                  onPress={() => toggleCollapsed(branch.key)}
                  style={{
                    minHeight: 36,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 5,
                    paddingVertical: 5,
                    borderRadius: 7,
                  }}
                >
                  <Icon
                    name={isCollapsed ? "ChevronRight" : "ChevronDown"}
                    color={colors.foregroundMuted}
                    size={14}
                  />
                  <Icon
                    name={
                      mode === "host"
                        ? "Server"
                        : mode === "group"
                          ? "Layers"
                          : isCollapsed
                            ? "Folder"
                            : "FolderOpen"
                    }
                    size={16}
                    color={colors.foregroundMuted}
                  />
                  <Text
                    numberOfLines={1}
                    style={{ flex: 1, color: colors.foreground, fontWeight: "600", fontSize: 14 }}
                  >
                    {branch.key === JSON.stringify(["group", "ungrouped"])
                      ? tr("未分组")
                      : branch.label}
                  </Text>
                  <Text
                    numberOfLines={1}
                    ellipsizeMode="middle"
                    style={{ maxWidth: "30%", color: colors.foregroundMuted, fontSize: 12 }}
                  >
                    {meta}
                  </Text>
                  {summary.map(({ state, n }) => (
                    <Text key={state} style={{ color: stateColor(state), fontSize: 12 }}>
                      {stateText(state).split(" ")[0]} {n}
                    </Text>
                  ))}
                </NavButton>

                {!isCollapsed
                  ? visibleIds.map((projectId) => {
                      const project = projectLookup.get(projectId);
                      if (!project) return null;
                      const instance = project.instances[0];
                      const host = instance ? hostMap.get(instance.serverId) : undefined;
                      const hostLabel = host?.label || instance?.serverId || "";
                      const workspaces = workspacesByProject.get(project.id) ?? [];
                      const favorited = model.preferences.favorites.includes(project.id);

                      if (workspaces.length === 0) {
                        const enabled =
                          host?.status === "online" &&
                          Boolean(instance) &&
                          snapshot.coverage[instance!.serverId] === "ready" &&
                          projectById.has(
                            JSON.stringify([instance!.serverId, instance!.projectId]),
                          );
                        return (
                          <View
                            key={JSON.stringify([branch.key, project.id])}
                            style={{
                              marginLeft: 12,
                              borderLeftWidth: 1,
                              borderLeftColor: palette.guide,
                              paddingLeft: 17,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 6,
                            }}
                          >
                            <NavButton
                              palette={palette}
                              accessibilityRole="button"
                              accessibilityLabel={`${project.name} · ${hostLabel} · ${tr("暂无工作区")}`}
                              disabled={!enabled}
                              onPress={() => openEmptyProject(project)}
                              style={{
                                flex: 1,
                                minHeight: 40,
                                justifyContent: "center",
                                opacity: enabled ? 1 : 0.5,
                              }}
                            >
                              <Text style={{ color: colors.foreground, fontSize: 13 }}>
                                {projectMode ? hostLabel : project.name + " · " + hostLabel}
                              </Text>
                              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                                {tr("暂无工作区")}
                              </Text>
                            </NavButton>
                          </View>
                        );
                      }

                      return (
                        <View
                          key={JSON.stringify([branch.key, project.id])}
                          style={{
                            marginLeft: 12,
                            paddingLeft: 7,
                            borderLeftWidth: 1,
                            borderLeftColor: palette.guide,
                            gap: 3,
                          }}
                        >
                          {!projectMode && !branch.workspacesOnly ? (
                            <Text
                              style={{
                                color: colors.foreground,
                                fontSize: 13,
                                fontWeight: "600",
                                paddingLeft: 8,
                              }}
                            >
                              {project.name}
                            </Text>
                          ) : null}
                          {workspaces.map((ws) => {
                            const wsKey = JSON.stringify([ws.serverId, ws.id]);
                            const isActive =
                              active?.workspace?.hostId === ws.serverId &&
                              active?.workspace?.id === ws.id;
                            const wsAgents = agentsByWorkspace.get(wsKey) ?? [];
                            const topState = LIVE_STATE_ORDER.find((s) =>
                              wsAgents.some((a) => a.state === s),
                            );
                            const n = wsAgents.filter((a) => a.state === topState).length;
                            const others = wsAgents.length - n;
                            const status = topState
                              ? stateText(topState) +
                                (n > 1 ? " " + n : "") +
                                (others ? " +" + others : "")
                              : readyHosts.has(ws.serverId)
                                ? tr("无 Agent")
                                : tr("状态未知");
                            const hint = hints.get(wsKey);
                            const enabled =
                              host?.status === "online" &&
                              snapshot.coverage[ws.serverId] === "ready" &&
                              workspaceById.has(wsKey);
                            const rowKey = JSON.stringify([branch.key, wsKey]);
                            const expanded =
                              revealAgents.has(wsKey) || expandedWorkspaces.has(wsKey);
                            const wsExpanded =
                              filtering && resultToggles.has(rowKey) ? !expanded : expanded;

                            return (
                              <View
                                key={wsKey}
                                ref={isActive || !active.workspace ? rowRef(rowKey) : undefined}
                                style={{ gap: 2 }}
                              >
                                <WorkspaceLine
                                  active={isActive}
                                  enabled={enabled}
                                  palette={palette}
                                >
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`${ws.name}${hint ? ` (${hint})` : ""} · ${hostLabel}`}
                                    accessibilityState={{ selected: isActive }}
                                    disabled={!enabled}
                                    onPress={() => openWorkspaceRow(ws)}
                                    style={{
                                      flex: 1,
                                      minHeight: 44,
                                      justifyContent: "center",
                                      paddingHorizontal: 10,
                                      paddingVertical: 6,
                                      borderRadius: 6,
                                      opacity: enabled ? 1 : 0.5,
                                    }}
                                  >
                                    <Text
                                      numberOfLines={1}
                                      ellipsizeMode="middle"
                                      style={{
                                        color: isActive ? palette.blue : colors.foreground,
                                        fontSize: 13,
                                        fontWeight: isActive ? "600" : "400",
                                      }}
                                    >
                                      {ws.name}
                                    </Text>
                                    <Text
                                      numberOfLines={1}
                                      ellipsizeMode="middle"
                                      style={{
                                        color: colors.foregroundMuted,
                                        fontSize: 11,
                                        marginTop: 2,
                                      }}
                                    >
                                      {hint && hostLabel.length > 12
                                        ? hostLabel.slice(0, 5) + "…" + hostLabel.slice(-6)
                                        : hostLabel}
                                      {host?.status !== "online" ? ` · ${tr("离线")}` : ""}
                                      {hint
                                        ? " · " + hint
                                        : ws.currentBranch && ws.currentBranch !== ws.name
                                          ? " · " + ws.currentBranch
                                          : ""}
                                    </Text>
                                  </Pressable>

                                  {wsAgents.length > 0 && topState ? (
                                    <NavButton
                                      palette={palette}
                                      accessibilityRole="button"
                                      hoverColor={palette.blue + "24"}
                                      accessibilityLabel={`${ws.name} · ${status}`}
                                      accessibilityState={{ expanded: wsExpanded }}
                                      onPress={() =>
                                        filtering
                                          ? setResultToggles((prev) => toggleKey(prev, rowKey))
                                          : setExpandedWorkspaces((prev) => toggleKey(prev, wsKey))
                                      }
                                      style={{
                                        minHeight: 32,
                                        justifyContent: "center",
                                        paddingHorizontal: 3,
                                        borderRadius: 6,
                                        flexDirection: "row",
                                        alignItems: "center",
                                        gap: 3,
                                      }}
                                    >
                                      {topState === "idle" && (
                                        <Icon
                                          name="MessageSquare"
                                          size={12}
                                          color={colors.foregroundMuted}
                                        />
                                      )}
                                      <Text style={{ color: stateColor(topState), fontSize: 12 }}>
                                        {topState === "idle" ? n : status}
                                      </Text>
                                      <Icon
                                        name={wsExpanded ? "ChevronDown" : "ChevronRight"}
                                        color={colors.foregroundMuted}
                                        size={12}
                                      />
                                    </NavButton>
                                  ) : host?.status === "online" && !readyHosts.has(ws.serverId) ? (
                                    <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                                      {status}
                                    </Text>
                                  ) : null}

                                  {model.editable ? (
                                    <NavButton
                                      palette={palette}
                                      accessibilityRole="button"
                                      hoverColor={palette.permission + "22"}
                                      accessibilityLabel={tr(favorited ? "取消收藏" : "收藏项目")}
                                      onPress={() => {
                                        const update = toggleFavoriteGroup(
                                          model.preferences,
                                          project.id,
                                          favorited,
                                          tr(FAVORITES_GROUP_NAME),
                                        );
                                        void model.savePreferences(update);
                                      }}
                                      style={{ paddingHorizontal: 6, paddingVertical: 8 }}
                                    >
                                      {favorited ? (
                                        <Text style={{ color: palette.permission, fontSize: 15 }}>
                                          ★
                                        </Text>
                                      ) : (
                                        <Icon
                                          name="Star"
                                          size={14}
                                          color={colors.foregroundMuted}
                                        />
                                      )}
                                    </NavButton>
                                  ) : null}
                                </WorkspaceLine>

                                {wsExpanded
                                  ? wsAgents.map((agent) => {
                                      const agentEnabled =
                                        host?.status === "online" &&
                                        snapshot.coverage[ws.serverId] === "ready" &&
                                        agentById.has(JSON.stringify([agent.hostId, agent.id]));
                                      return (
                                        <NavButton
                                          palette={palette}
                                          accessibilityState={{
                                            selected:
                                              active.agent?.hostId === agent.hostId &&
                                              active.agent.id === agent.id,
                                          }}
                                          key={JSON.stringify([agent.hostId, agent.id])}
                                          accessibilityRole="button"
                                          accessibilityLabel={`${agent.title || agent.id} · ${hostLabel} · ${project.name} · ${ws.name}`}
                                          disabled={!agentEnabled}
                                          onPress={() => openAgentRow(agent)}
                                          style={{
                                            marginLeft: 16,
                                            minHeight: 34,
                                            flexDirection: "row",
                                            alignItems: "center",
                                            gap: 7,
                                            paddingHorizontal: 8,
                                            borderRadius: 6,
                                            backgroundColor:
                                              active.agent?.hostId === agent.hostId &&
                                              active.agent.id === agent.id
                                                ? palette.selected
                                                : "transparent",
                                            opacity: agentEnabled ? 1 : 0.5,
                                          }}
                                        >
                                          {Platform.OS === "web" && agent.state === "running" && (
                                            <RunningAgentBorder />
                                          )}
                                          <Icon
                                            name="MessageSquare"
                                            size={13}
                                            color={colors.foregroundMuted}
                                          />
                                          <Text
                                            numberOfLines={1}
                                            style={{
                                              flex: 1,
                                              color: colors.foreground,
                                              fontSize: 12,
                                            }}
                                          >
                                            {agent.title || agent.id}
                                          </Text>
                                          {agent.state !== "idle" && (
                                            <Text
                                              style={{
                                                color: stateColor(agent.state),
                                                fontSize: 11,
                                              }}
                                            >
                                              {stateText(agent.state)}
                                            </Text>
                                          )}
                                        </NavButton>
                                      );
                                    })
                                  : null}
                              </View>
                            );
                          })}
                        </View>
                      );
                    })
                  : null}
              </View>
            );
          })
        )}
      </ScrollView>

      {/* 底部快捷入口：管理分组 & 知行空间 */}
      <View
        style={{
          flexDirection: "row",
          gap: 6,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          paddingTop: 6,
        }}
      >
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("管理分组")}
          onPress={() => {
            client.openScreen({ screenId: "workbench", params: { page: "home" } });
            dismiss?.();
          }}
          style={{
            flex: 1,
            minHeight: 36,
            justifyContent: "center",
            alignItems: "center",
            borderRadius: 6,
            flexDirection: "row",
            gap: 6,
          }}
        >
          <Icon name="Layers" size={14} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{tr("管理分组")}</Text>
        </NavButton>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("知行空间")}
          onPress={() => {
            client.openScreen({ screenId: "workbench", params: { page: "ai" } });
            dismiss?.();
          }}
          style={{
            flex: 1,
            minHeight: 36,
            justifyContent: "center",
            alignItems: "center",
            borderRadius: 6,
            flexDirection: "row",
            gap: 6,
          }}
        >
          <Icon name="Brain" size={14} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{tr("知行空间")}</Text>
        </NavButton>
      </View>
    </View>
  );
}
