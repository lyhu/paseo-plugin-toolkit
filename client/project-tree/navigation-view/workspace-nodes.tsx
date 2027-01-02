import type { RefObject } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  AgentRef,
  PluginSidebarViewProps,
  TerminalRef,
  WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import type { CatalogSnapshot, CatalogWorkspace } from "../../workbench/catalog";
import type { WorkbenchModel, WorkbenchProject } from "../../workbench/types";
import { formatProjectCoordinate, type Branch, type Mode } from "../navigation";
import { type LiveAgent, workspaceKey } from "../../ui/sidebar/agent-state";
import { NavButton, navMetrics, stateLabels } from "../../ui/sidebar/style";
import { tr } from "../../platform/i18n";
import type { NavigationMenuAnchor, NavigationMenuTarget } from "../navigation-actions";
import { topLiveState, type StatusColors } from "../../ui/sidebar/tree-status";
import { sessionContent, workspaceContent, type HoverCard } from "../hover-card";
import { sessionEntryMarkKey, workspaceEntryMarkKey } from "../../../shared/entry-marks/contracts";
import {
  CHEVRON,
  guideStyle,
  type LiveAgentTracker,
  type MenuEventLike,
  type Palette,
  Pill,
  SessionLine,
  TerminalSessionLine,
  WorkspaceLine,
} from "./rows";

/** 工作区、会话与终端节点渲染所需的上下文集合。 */
export interface WorkspaceRenderContext {
  colors: { foreground: string; foregroundMuted: string; surface2: string };
  palette: Palette;
  statusColors: StatusColors;
  snapshot: CatalogSnapshot;
  model: WorkbenchModel;
  mode: Mode;
  active: PluginSidebarViewProps["active"];
  navigation: PluginSidebarViewProps["navigation"];
  hostMap: Map<string, CatalogSnapshot["hosts"][number]>;
  hostName: (id: string) => string;
  projectLookup: Map<string, WorkbenchProject>;
  projectBranches: { byId: Map<string, Branch> };
  workspaceById: Map<string, WorkspaceRef>;
  agentById: Map<string, AgentRef>;
  agentsByWorkspace: Map<string, LiveAgent[]>;
  revealAgents: Set<string>;
  terminalsByWorkspace: ReadonlyMap<string, readonly TerminalRef[]>;
  hints: Map<string, string>;
  readyHosts: Set<string>;
  trackerRef: RefObject<LiveAgentTracker>;
  card: HoverCard;
  menuRow: string | null;
  archivingSessions: Set<string>;
  isPinned: (key: string) => boolean;
  setPinned: (key: string, pinned: boolean, aliases?: readonly string[]) => void;
  canCreateAgent: boolean;
  createAgent: (ref: WorkspaceRef) => void;
  workspaceCreateItems: (
    ref: WorkspaceRef | undefined,
  ) => Extract<NavigationMenuTarget, { kind: "workspace" }>["createItems"];
  shiftProjectItems: (
    scope: string,
    id: string,
    labels?: readonly [string, string],
  ) => NonNullable<Extract<NavigationMenuTarget, { kind: "workspace" }>["groupItems"]>;
  groupInScope: (scope: string) => WorkbenchModel["preferences"]["tabs"][number] | undefined;
  workspaceCollapsed: (wsKey: string) => boolean;
  toggleWorkspace: (wsKey: string) => void;
  orderedSessions: (wsKey: string) => LiveAgent[];
  workspaceLastActive: (ws: CatalogWorkspace) => string | undefined;
  collapsedDot: (agents: readonly LiveAgent[]) => React.ReactNode;
  rowRef: (key: string) => (row: View | null) => void;
  openMenu: (target: NavigationMenuTarget, row: string) => void;
  webContextMenu: (
    target: NavigationMenuTarget,
    row: string,
  ) => { onContextMenu?: (event: MenuEventLike) => void };
  openLongPressMenu: (event: unknown, target: NavigationMenuTarget, row: string) => void;
  openWorkspaceRow: (ws: CatalogWorkspace) => void;
  openAgentRow: (agent: LiveAgent) => void;
  archiveSessionFromRow: (target: NavigationMenuTarget) => Promise<void>;
}

/** 渲染单条会话行（保持与原树结构完全一致）。 */
export function renderSessionNode(
  ctx: WorkspaceRenderContext,
  agent: LiveAgent,
  ws: CatalogWorkspace,
  hostOnline: boolean,
  scope: string,
  workspaceCoordinate: string,
): React.ReactNode {
  const {
    colors,
    palette,
    statusColors,
    snapshot,
    active,
    agentById,
    trackerRef,
    card,
    menuRow,
    archivingSessions,
    openMenu,
    webContextMenu,
    openLongPressMenu,
    openAgentRow,
    archiveSessionFromRow,
  } = ctx;
  const row = JSON.stringify([scope, agent.hostId, agent.id]);
  const agentEnabled =
    hostOnline &&
    snapshot.coverage[ws.serverId] === "ready" &&
    agentById.has(JSON.stringify([agent.hostId, agent.id]));
  const sessionLabel = agent.title || agent.id;
  const sessionTarget: NavigationMenuTarget = {
    kind: "session",
    coordinate: `${workspaceCoordinate}.[session-agent-id:${agent.id}]`,
    hostId: agent.hostId,
    workspaceId: agent.workspaceId,
    agentId: agent.id,
    title: agent.title,
    state: agent.state,
    enabled: agentEnabled,
    busy: agent.busy,
    anchor: { x: 0, y: 0 },
  };
  const sessionActive = active.agent?.hostId === agent.hostId && active.agent.id === agent.id;
  const stateLabel = tr(stateLabels[agent.state]);
  card.register(row, () => {
    const latest = trackerRef.current.agents.get(JSON.stringify([agent.hostId, agent.id])) ?? agent;
    const detail = latest.detail ?? {};
    return sessionContent({
      id: latest.id,
      title: latest.title || latest.id,
      status: {
        label: tr(stateLabels[latest.state]),
        color: statusColors[latest.state === "starting" ? "running" : latest.state],
      },
      provider: latest.provider,
      ...detail,
      lastActiveAt: latest.lastActiveAt,
    });
  });
  return (
    <SessionLine
      key={JSON.stringify([agent.hostId, agent.id])}
      label={sessionLabel}
      active={sessionActive}
      enabled={agentEnabled}
      palette={palette}
      muted={colors.foregroundMuted}
      lastActiveAt={agent.lastActiveAt}
      state={agent.state}
      statusColors={statusColors}
      menuOpen={menuRow === row}
      markKeys={[sessionEntryMarkKey(agent.hostId, agent.id)]}
      archiveBusy={archivingSessions.has(JSON.stringify([agent.hostId, agent.id]))}
      onArchive={() => void archiveSessionFromRow(sessionTarget)}
      onOpenMenu={(anchor: NavigationMenuAnchor) => openMenu({ ...sessionTarget, anchor }, row)}
      onHoverIn={(anchor) => {
        if (menuRow === null) card.enter(row, anchor);
      }}
      onHoverOut={() => card.leave()}
    >
      <NavButton
        palette={palette}
        accessibilityState={{ selected: sessionActive }}
        accessibilityRole="button"
        accessibilityLabel={`${sessionLabel} · ${stateLabel}`}
        accessibilityHint={tr("右键或长按打开操作菜单")}
        disabled={!agentEnabled}
        onPress={() => openAgentRow(agent)}
        {...webContextMenu(sessionTarget, row)}
        onLongPress={(event) => openLongPressMenu(event, sessionTarget, row)}
        delayLongPress={450}
        style={{
          flex: 1,
          minHeight: navMetrics.height.session,
          flexDirection: "row",
          alignItems: "center",
          gap: navMetrics.space.sm,
          paddingHorizontal: navMetrics.space.sm,
        }}
      >
        {agent.provider ? (
          <ProviderIcon
            provider={agent.provider}
            hostId={agent.hostId}
            size={14}
            color={colors.foregroundMuted}
          />
        ) : (
          <Icon name="Bot" size={14} color={colors.foregroundMuted} />
        )}
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            color: sessionActive ? palette.blue : colors.foreground,
            fontSize: navMetrics.font.body,
            fontWeight: sessionActive ? "600" : "400",
          }}
        >
          {sessionLabel}
        </Text>
      </NavButton>
    </SessionLine>
  );
}

/** 渲染单个工作区及其展开后的会话与终端列表。 */
export function renderWorkspaceNode(
  ctx: WorkspaceRenderContext,
  ws: CatalogWorkspace,
  options: { foldKey: string; showHost: boolean; projectName?: string },
): React.ReactNode {
  const {
    colors,
    palette,
    statusColors,
    snapshot,
    model,
    mode,
    active,
    navigation,
    hostMap,
    hostName,
    projectLookup,
    projectBranches,
    workspaceById,
    agentsByWorkspace,
    revealAgents,
    terminalsByWorkspace,
    hints,
    readyHosts,
    trackerRef,
    card,
    menuRow,
    isPinned,
    setPinned,
    canCreateAgent,
    createAgent,
    workspaceCreateItems,
    shiftProjectItems,
    groupInScope,
    workspaceCollapsed,
    toggleWorkspace,
    orderedSessions,
    workspaceLastActive,
    collapsedDot,
    rowRef,
    openMenu,
    webContextMenu,
    openLongPressMenu,
    openWorkspaceRow,
  } = ctx;

  const host = hostMap.get(ws.serverId);
  const hostOnline = host?.status === "online";
  const hostLabel = hostName(ws.serverId);
  const wsKey = workspaceKey(ws.serverId, ws.id);
  const isActive = active?.workspace?.hostId === ws.serverId && active?.workspace?.id === ws.id;
  const sessions = agentsByWorkspace.get(wsKey) ?? [];
  // 按会话标题或状态筛选（只展示命中会话）时不混入终端行。
  const terminals = revealAgents.has(wsKey) ? [] : (terminalsByWorkspace.get(wsKey) ?? []);
  const rowCount = sessions.length + terminals.length;
  const hint = hints.get(wsKey);
  const ref = workspaceById.get(wsKey);
  const enabled = hostOnline && snapshot.coverage[ws.serverId] === "ready" && Boolean(ref);
  const projectId = JSON.stringify([ws.serverId, ws.projectId]);
  const projectName =
    (mode === "project" && options.foldKey !== "pinned"
      ? projectBranches.byId.get(projectId)?.label
      : undefined) ??
    projectLookup.get(projectId)?.name ??
    ws.projectId;
  const workspaceTarget: NavigationMenuTarget = {
    kind: "workspace",
    coordinate: `${formatProjectCoordinate(hostLabel, projectName)}.[workspace:${ws.name}]`,
    hostId: ws.serverId,
    workspaceId: ws.id,
    name: ws.name,
    cwd: ws.cwd,
    enabled,
    anchor: { x: 0, y: 0 },
    createItems: workspaceCreateItems(ref),
    projectIds: projectLookup.has(projectId) ? [projectId] : [],
    groupItems: shiftProjectItems(options.foldKey, projectId, ["上移项目", "下移项目"]),
    fromGroup: groupInScope(options.foldKey)?.id,
  };
  const rowKey = JSON.stringify([options.foldKey, wsKey]);
  const isCollapsed = rowCount > 0 && workspaceCollapsed(wsKey);
  const status =
    hostOnline && !readyHosts.has(ws.serverId) && rowCount === 0 ? tr("状态未知") : undefined;
  // 悬停摘要卡片：按最新数据惰性生成，会话统计不受搜索筛选影响。
  card.register(rowKey, () => {
    const all = trackerRef.current.forWorkspace(ws.serverId, ws.id);
    const running = all.filter((agent) => agent.state === "running").length;
    const top = topLiveState(all);
    return workspaceContent({
      name: ws.name,
      hint,
      project: projectLookup.get(projectId)?.name ?? projectName,
      host: hostLabel,
      online: hostOnline,
      status:
        top && top !== "idle"
          ? {
              label:
                top === "running" ? tr("{0} 个运行中", { "0": running }) : tr(stateLabels[top]),
              color: statusColors[top === "starting" ? "running" : top],
            }
          : undefined,
      branch: ws.currentBranch,
      aheadBehind: ws.aheadBehind,
      diffStat: ws.diffStat,
      isDirty: ws.isDirty,
      worktreeSlug: ws.worktreeSlug,
      paseoWorktree: ws.paseoWorktree,
      path: ws.cwd,
      pullRequest: ws.pullRequest,
      sessions: { total: all.length, running },
      createdAt: ws.createdAt,
      lastActiveAt: workspaceLastActive(ws),
    });
  });
  return (
    <View key={wsKey} ref={rowRef(rowKey)} style={{ gap: 2 }}>
      <WorkspaceLine
        name={ws.name}
        active={isActive}
        enabled={enabled}
        muted={colors.foregroundMuted}
        pinned={isPinned(wsKey)}
        status={status}
        lastActiveAt={workspaceLastActive(ws)}
        collapsedMeta={
          isCollapsed ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 2,
                paddingRight: 2,
              }}
            >
              <Text style={{ color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}>
                {rowCount}
              </Text>
              {collapsedDot(sessions)}
            </View>
          ) : null
        }
        onTogglePin={model.editable ? () => setPinned(wsKey, !isPinned(wsKey)) : undefined}
        onCreate={
          enabled && ref
            ? () => (canCreateAgent ? createAgent(ref) : navigation.openWorkspace(ref))
            : undefined
        }
        menuOpen={menuRow === rowKey}
        markKeys={[workspaceEntryMarkKey(ws.serverId, ws.id)]}
        onArchive={(anchor) =>
          openMenu({ ...workspaceTarget, anchor, confirmArchive: true }, rowKey)
        }
        onOpenMenu={(anchor) => openMenu({ ...workspaceTarget, anchor }, rowKey)}
        onHoverIn={(anchor) => {
          if (isCollapsed) orderedSessions(wsKey);
          if (menuRow === null) card.enter(rowKey, anchor);
        }}
        onHoverOut={() => card.leave()}
        palette={palette}
      >
        {rowCount > 0 ? (
          <NavButton
            palette={palette}
            accessibilityRole="button"
            accessibilityLabel={tr("展开/折叠：{0}", { "0": ws.name })}
            accessibilityState={{ expanded: !isCollapsed }}
            onPress={() => toggleWorkspace(wsKey)}
            style={{
              width: CHEVRON,
              height: navMetrics.height.action,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon
              name={isCollapsed ? "ChevronRight" : "ChevronDown"}
              size={13}
              color={colors.foregroundMuted}
            />
          </NavButton>
        ) : (
          <View style={{ width: CHEVRON }} />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${ws.name}${hint ? ` (${hint})` : ""} · ${hostLabel}`}
          accessibilityState={
            rowCount > 0 ? { selected: isActive, expanded: !isCollapsed } : { selected: isActive }
          }
          accessibilityHint={
            rowCount > 0
              ? tr("点按折叠或展开，右键或长按打开操作菜单")
              : tr("右键或长按打开操作菜单")
          }
          disabled={!enabled && rowCount === 0}
          onPress={() => {
            if (rowCount > 0) toggleWorkspace(wsKey);
            else openWorkspaceRow(ws);
          }}
          {...webContextMenu(workspaceTarget, rowKey)}
          onLongPress={(event) => openLongPressMenu(event, workspaceTarget, rowKey)}
          delayLongPress={450}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: navMetrics.height.row,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingRight: navMetrics.space.xs,
            borderRadius: navMetrics.radius.row,
            opacity: enabled ? 1 : 0.5,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              color: isActive ? palette.blue : colors.foreground,
              fontSize: navMetrics.font.body,
              fontWeight: isActive ? "600" : "500",
            }}
          >
            {ws.name}
            {hint ? (
              <Text style={{ color: colors.foregroundMuted, fontWeight: "400" }}>{" " + hint}</Text>
            ) : null}
          </Text>
          {options.foldKey === "pinned" && options.projectName && (
            <Text
              numberOfLines={1}
              style={{
                color: colors.foregroundMuted,
                fontSize: navMetrics.font.meta,
                maxWidth: "30%",
              }}
            >
              {hostLabel}
            </Text>
          )}
          {!hostOnline ? (
            <Text
              numberOfLines={1}
              style={{
                flexShrink: 0,
                color: colors.foregroundMuted,
                fontSize: navMetrics.font.meta,
              }}
            >
              {tr("离线")}
            </Text>
          ) : null}
          {/* 「项目」视图下项目跨多台 Host 时，在工作区行尾标注所在 Host，便于区分同名工作区。 */}
          {mode === "project" && options.showHost && !options.projectName ? (
            <View
              testID="workspace-host-label"
              style={{ marginLeft: "auto", flexShrink: 2, maxWidth: "40%" }}
            >
              <Pill colors={colors} label={hostLabel} maxWidth="100%" />
            </View>
          ) : null}
          {options.projectName ? (
            <Text
              numberOfLines={1}
              style={{
                marginLeft: "auto",
                flexShrink: 2,
                color: colors.foregroundMuted,
                fontSize: navMetrics.font.meta,
              }}
            >
              {options.projectName}
            </Text>
          ) : null}
        </Pressable>
      </WorkspaceLine>
      {!isCollapsed && rowCount > 0 ? (
        <View style={guideStyle(palette, CHEVRON / 2)}>
          {orderedSessions(wsKey).map((agent) =>
            renderSessionNode(ctx, agent, ws, hostOnline, rowKey, workspaceTarget.coordinate),
          )}
          {terminals.map((terminal) => (
            <TerminalSessionLine
              key={terminal.key}
              terminal={terminal}
              enabled={hostOnline && snapshot.coverage[ws.serverId] === "ready"}
              palette={palette}
              colors={colors}
              statusColors={statusColors}
              onOpen={(terminalRef) => navigation.openTerminal(terminalRef)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}
