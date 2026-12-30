import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, type TextInput, View } from "react-native";
import {
  getPaseoClient,
  useActionHandler,
  useAgents,
  useProjects,
  useTerminal,
  useWorkspaces,
  type PluginClientContext,
  type PluginSidebarViewProps,
  type TerminalRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import type { CatalogSnapshot, CatalogWorkspace } from "../workbench/catalog";
import type { WorkbenchModel, WorkbenchProject } from "../workbench/types";
import {
  browse,
  formatProjectCoordinate,
  hiddenProjectRecords,
  type Branch,
  type Mode,
  workspaceHints,
} from "./navigation";
import {
  createLiveAgentTracker,
  type LiveAgent,
  type LiveState,
  workspaceKey,
} from "../ui/sidebar/agent-state";
import {
  clearFilters,
  type Filters,
  normalizeFilters,
  searchNavigation,
} from "./navigation-search";
import { observeAgents } from "../platform/paseo/agent-directory";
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
import { Icon, ProjectIcon, ProviderIcon, useToast } from "@getpaseo/plugin/client/ui";
import { FOCUS_SEARCH_ACTION, hasActiveFilters, NavigationControls } from "./navigation-controls";
import {
  hoverTransition,
  NavButton,
  navigationPalette,
  navMetrics,
  stateLabels,
} from "../ui/sidebar/style";
import {
  editGroupMembersTabs,
  groupLabel,
  nonAllGroups,
  projectsInGroup,
  reorderGroupProjectsTabs,
  reorderGroupTabs,
  reorderIds,
} from "../workbench/groups";
import { mountDragReorder } from "../workbench/reorder";
import { tr } from "../platform/i18n";
import { eventMenuAnchor } from "./menu-anchor";
import {
  NavigationActionMenu,
  WorkspacePin,
  type NavigationMenuAnchor,
  type NavigationMenuTarget,
} from "./navigation-actions";
import { archiveSession, formatActionError, unavailableReason } from "./navigation-action-runner";
import { openSessionListPanel } from "../session-title/open-panel";
import { SessionStatusDot, topLiveState, type StatusColors } from "../ui/sidebar/tree-status";
import { sortSessions, sortWorkspaces, type NavigationOptions } from "./navigation-sort";
import { LiveStrip, liveStripAgents } from "./live-strip";
import { ArchivedSection } from "./archived";
import { ProjectPickerDialog } from "../workbench/project-picker";
import { WorkbenchTheme } from "../workbench/components";
import { orderedHosts } from "../workbench/host-order";
import { HistorySearch } from "./history-search";
import { SnapshotManager } from "./snapshot-manager";
import { GroupSort } from "./group-sort";
import { useWorkspaceCreate } from "./workspace-create";
import { useWorkspaceTerminals } from "./workspace-terminals";
import { latestTime } from "../ui/sidebar/relative-time";
import { useRowActivity } from "../ui/sidebar/row-activity";
import { RowAge } from "../ui/sidebar/row-age";
import { createHoverCard, sessionContent, workspaceContent, type HoverCard } from "./hover-card";
import { subscribeActivityLocate } from "../activity-tabs/routes";

/**
 * 仅支持触摸的原生端没有悬停：项目行「+」与「…」在原生端保持常驻，
 * Web / 桌面端与置顶图钉一致，仅在悬停或聚焦时显示。
 */
const HOVER_ONLY_ACTIONS = Platform.OS === "web";

/** 行尾最后交互时间（如 3m / 3h / 3d）。 */
function AgeText({ value, color }: { value?: string; color: string }) {
  return <RowAge value={value} color={color} label={(age) => tr("最后交互：{0}", { "0": age })} />;
}

export interface NavigationViewProps extends PluginSidebarViewProps {
  configurationHost: string;
  model: WorkbenchModel;
  snapshot: CatalogSnapshot;
  client: PluginClientContext;
}

type Palette = ReturnType<typeof navigationPalette>;

interface MenuEventLike {
  preventDefault?(): void;
}

/**
 * 行尾操作按钮（置顶 / 归档 / 更多 / 新建）的统一尺寸：宽度收窄使图标间距紧凑，
 * 高度保持 28px 以维持点击区域。
 */
const rowActionStyle = {
  width: 22,
  height: navMetrics.height.action,
  alignItems: "center",
  justifyContent: "center",
} as const;

/** 折叠箭头按钮宽度；子级引导线对齐到箭头中心。 */
const CHEVRON = 18;

/**
 * 子级容器：左侧细引导线对齐上一级折叠箭头中心，子行从引导线右侧开始，
 * 与 README 示意图的三级树视觉保持一致。
 */
function guideStyle(palette: Palette, inset: number) {
  return {
    marginLeft: inset,
    paddingLeft: navMetrics.space.xs,
    borderLeftWidth: 1,
    borderLeftColor: palette.guide,
    gap: 2,
  } as const;
}

/** 空项目占位行首的弱化空心点。 */
function StatusDot({ color }: { color: string }) {
  return (
    <View style={{ width: 8, alignItems: "center", justifyContent: "center" }}>
      <View
        style={{
          width: 5,
          height: 5,
          borderRadius: 5,
          borderWidth: 1.5,
          borderColor: color,
          opacity: 0.6,
        }}
      />
    </View>
  );
}

/** 胶囊标签：Host、分支等辅助信息，过长时中间省略。 */
function Pill({
  icon,
  label,
  colors,
  maxWidth = "45%",
}: {
  icon?: string;
  label: string;
  colors: { foregroundMuted: string; surface2: string };
  maxWidth?: `${number}%` | number;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        flexShrink: 1,
        maxWidth,
        paddingHorizontal: 6,
        paddingVertical: 1,
        borderRadius: navMetrics.radius.row,
        backgroundColor: colors.surface2,
      }}
    >
      {icon ? <Icon name={icon} size={11} color={colors.foregroundMuted} /> : null}
      <Text
        numberOfLines={1}
        ellipsizeMode="middle"
        style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}
      >
        {label}
      </Text>
    </View>
  );
}

/** 项目（或 Host/分组下的项目）行：悬停高亮，右侧挂载 Host 胶囊、新建按钮等尾部元素。 */
function ProjectLine({
  children,
  trailing,
  palette,
  menuOpen,
}: {
  children: React.ReactNode;
  trailing?: (active: boolean) => React.ReactNode;
  palette: Palette;
  menuOpen?: boolean;
}) {
  const row = useRowActivity(menuOpen);
  return (
    <View
      {...row.props}
      style={{
        ...hoverTransition,
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        paddingRight: 2,
        borderRadius: navMetrics.radius.row,
        backgroundColor: row.hovered ? palette.hover : "transparent",
      }}
    >
      {children}
      {trailing?.(row.active)}
    </View>
  );
}

function WorkspaceLine({
  name,
  active,
  enabled,
  palette,
  muted,
  pinned,
  status,
  collapsedMeta,
  lastActiveAt,
  onTogglePin,
  onCreate,
  onHoverIn,
  onHoverOut,
  onArchive,
  onOpenMenu,
  menuOpen,
  children,
}: {
  name: string;
  active: boolean;
  enabled: boolean;
  palette: Palette;
  muted: string;
  pinned: boolean;
  status?: string;
  collapsedMeta?: React.ReactNode;
  lastActiveAt?: string;
  onTogglePin?: () => void;
  onCreate?: () => void;
  /** 指针进入 / 离开行：用于显示悬停摘要卡片，参数为行节点。 */
  onHoverIn?: (anchor: unknown) => void;
  onHoverOut?: () => void;
  onArchive: (anchor: NavigationMenuAnchor) => void;
  onOpenMenu: (anchor: NavigationMenuAnchor) => void;
  menuOpen?: boolean;
  children: React.ReactNode;
}) {
  const row = useRowActivity(menuOpen);
  const lineRef = useRef<View>(null);
  // 离线工作区仍允许打开操作菜单（复制路径、管理所属分组等），仅禁用需要在线 Host 的操作。
  const over = row.active || row.menuOpen;
  const highlighted = (enabled && row.hovered) || row.menuOpen;
  return (
    <View
      ref={lineRef}
      {...row.props}
      onPointerEnter={(event: { nativeEvent: { pointerType?: string } }) => {
        row.props.onPointerEnter(event);
        if (event.nativeEvent.pointerType !== "touch") onHoverIn?.(lineRef.current);
      }}
      onPointerLeave={() => {
        row.props.onPointerLeave();
        onHoverOut?.();
      }}
      style={{
        ...hoverTransition,
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        paddingRight: 2,
        borderRadius: navMetrics.radius.row,
        backgroundColor: active
          ? highlighted
            ? palette.selectedHover
            : palette.selected
          : highlighted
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
            top: 8,
            bottom: 8,
            borderRadius: 2,
            backgroundColor: palette.blue,
          }}
        />
      )}
      {children}
      {!over && status && (
        <Text style={{ color: muted, fontSize: navMetrics.font.meta, paddingRight: 6 }}>
          {status}
        </Text>
      )}
      {!over ? collapsedMeta : null}
      {(pinned || (over && onTogglePin)) && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr(pinned ? "取消置顶工作区" : "置顶工作区")}
          disabled={!onTogglePin}
          onPress={onTogglePin}
          style={rowActionStyle}
        >
          <WorkspacePin color={pinned ? palette.blue : muted} />
        </NavButton>
      )}
      {over && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("新建 Agent 会话：{0}", { "0": name })}
          disabled={!onCreate}
          onPress={onCreate}
          style={{ ...rowActionStyle, opacity: onCreate ? 1 : 0.4 }}
        >
          <Icon name="Plus" size={15} color={muted} />
        </NavButton>
      )}
      {over && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("归档 workspace")}
          onPress={(event) => onArchive(eventMenuAnchor(event))}
          style={rowActionStyle}
        >
          <Icon name="Archive" size={15} color={muted} />
        </NavButton>
      )}
      {over && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("更多：{0}", { "0": name })}
          onPress={(event) => onOpenMenu(eventMenuAnchor(event))}
          style={rowActionStyle}
        >
          <Icon name="MoreHorizontal" size={15} color={muted} />
        </NavButton>
      )}
      {!over ? <AgeText value={lastActiveAt} color={muted} /> : null}
    </View>
  );
}

function SessionLine({
  label,
  active,
  enabled,
  archiveBusy,
  palette,
  muted,
  lastActiveAt,
  state,
  statusColors,
  onArchive,
  onOpenMenu,
  menuOpen,
  onHoverIn,
  onHoverOut,
  children,
}: {
  label: string;
  active: boolean;
  enabled: boolean;
  /** 行内归档请求进行中：暂时禁用归档按钮，避免重复提交。 */
  archiveBusy?: boolean;
  palette: Palette;
  muted: string;
  lastActiveAt?: string;
  /** 会话状态：已读（idle）行尾只显示最后交互时间，其他状态只显示状态点。 */
  state: LiveState;
  statusColors: StatusColors;
  /** 缺省时（如终端行）不显示归档与更多按钮。 */
  onArchive?: (anchor: NavigationMenuAnchor) => void;
  onOpenMenu?: (anchor: NavigationMenuAnchor) => void;
  menuOpen?: boolean;
  /** 指针进入 / 离开行：用于显示会话悬停摘要卡片，参数为行节点。 */
  onHoverIn?: (anchor: unknown) => void;
  onHoverOut?: () => void;
  children: React.ReactNode;
}) {
  const row = useRowActivity(menuOpen);
  const lineRef = useRef<View>(null);
  const over = row.active;
  const highlighted = (enabled && row.hovered) || row.menuOpen;
  return (
    <View
      ref={lineRef}
      {...row.props}
      onPointerEnter={(event: { nativeEvent: { pointerType?: string } }) => {
        row.props.onPointerEnter(event);
        if (event.nativeEvent.pointerType !== "touch") onHoverIn?.(lineRef.current);
      }}
      onPointerLeave={() => {
        row.props.onPointerLeave();
        onHoverOut?.();
      }}
      style={{
        ...hoverTransition,
        minHeight: navMetrics.height.session,
        flexDirection: "row",
        alignItems: "center",
        paddingRight: 2,
        borderRadius: navMetrics.radius.row,
        backgroundColor: active
          ? highlighted
            ? palette.selectedHover
            : palette.selected
          : highlighted
            ? palette.hover
            : "transparent",
        opacity: enabled ? 1 : 0.5,
      }}
    >
      {children}
      {over ? null : state === "idle" ? (
        <AgeText value={lastActiveAt} color={muted} />
      ) : (
        // 未读（绿点）/ 运行中 / 待授权 / 出错时，行尾只显示状态点，不再显示时间；
        // 已读（idle）不显示灰点，只保留最后交互时间。
        <View style={{ paddingHorizontal: navMetrics.space.xs }}>
          <SessionStatusDot state={state} colors={statusColors} />
        </View>
      )}
      {over && onArchive && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("归档会话：{0}", { "0": label })}
          disabled={archiveBusy}
          onPress={(event) => onArchive(eventMenuAnchor(event))}
          style={{
            ...rowActionStyle,
            height: navMetrics.height.session - 4,
            opacity: archiveBusy ? 0.45 : 1,
          }}
        >
          <Icon name="Archive" size={15} color={muted} />
        </NavButton>
      )}
      {over && onOpenMenu && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("更多：{0}", { "0": label })}
          onPress={(event) => onOpenMenu(eventMenuAnchor(event))}
          style={{ ...rowActionStyle, height: navMetrics.height.session - 4 }}
        >
          <Icon name="MoreHorizontal" size={15} color={muted} />
        </NavButton>
      )}
    </View>
  );
}

/**
 * 终端会话行：与 Paseo 标签栏中的终端标签页一一对应，点按后打开该终端标签页。
 * 终端没有 Agent 状态与归档语义，行尾不显示状态点和快捷操作。
 */
function TerminalSessionLine({
  terminal,
  enabled,
  palette,
  colors,
  statusColors,
  onOpen,
}: {
  terminal: TerminalRef;
  enabled: boolean;
  palette: Palette;
  colors: { foreground: string; foregroundMuted: string };
  statusColors: StatusColors;
  onOpen: (terminal: TerminalRef) => void;
}) {
  const title = useTerminal(terminal, (snapshot) => snapshot.title);
  const label = title?.trim() || tr("终端");
  return (
    <SessionLine
      label={label}
      active={false}
      enabled={enabled}
      palette={palette}
      muted={colors.foregroundMuted}
      state="idle"
      statusColors={statusColors}
    >
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={tr("终端：{0}", { "0": label })}
        disabled={!enabled}
        onPress={() => onOpen(terminal)}
        style={{
          flex: 1,
          minHeight: navMetrics.height.session,
          flexDirection: "row",
          alignItems: "center",
          gap: navMetrics.space.sm,
          paddingHorizontal: navMetrics.space.sm,
        }}
      >
        <Icon name="SquareTerminal" size={14} color={colors.foregroundMuted} />
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: colors.foreground, fontSize: navMetrics.font.body }}
        >
          {label}
        </Text>
      </NavButton>
    </SessionLine>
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
    setSortTarget(null);
    setPanel(null);
    setLocateNotice(null);
    setActionMenu(null);
    setMenuRow(null);
  }, [configurationHost]);
  const [locateNotice, setLocateNotice] = useState<"filtered" | "missing" | null>(null);
  const [agentVersion, setAgentVersion] = useState(0);
  const [readyHosts, setReadyHosts] = useState<Set<string>>(new Set());
  const [panel, setPanel] = useState<"history" | "snapshots" | null>(null);
  const [pickerGroup, setPickerGroup] = useState<string | null>(null);
  const [sortTarget, setSortTarget] = useState<
    { kind: "groups" | "project" | "host" } | { kind: "group-projects"; id: string } | null
  >(null);
  const [actionMenu, setActionMenu] = useState<NavigationMenuTarget | null>(null);
  /** 打开操作菜单的那一行：同一工作区可能同时出现在「已置顶」与树中，只高亮被操作的那一行。 */
  const [menuRow, setMenuRow] = useState<string | null>(null);
  const openMenu = (target: NavigationMenuTarget, row: string) => {
    cardRef.current?.hide();
    setActionMenu(target);
    setMenuRow(row);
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
  // 工作区内的独立终端：Paseo 会为每个终端打开标签页，侧栏与标签栏保持一致。
  const terminalsByWorkspace = useWorkspaceTerminals();

  const creator = useWorkspaceCreate({
    navigation,
    activeWorkspaceKey: active.workspace?.key ?? null,
    notify: (message) => toast.show(message),
    dismiss,
  });

  // 可见工作区集合（排除系统项目），目录和会话可能以任意顺序到达，在展示时取交集。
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
  const visibleAgents = useMemo(() => {
    const result = new Map<string, LiveAgent>();
    for (const [key, agent] of trackerRef.current.agents) {
      if (visibleWorkspaces.has(workspaceKey(agent.hostId, agent.workspaceId)))
        result.set(key, agent);
    }
    return result;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleWorkspaces, agentVersion]);

  const onlineHostIds = useMemo(
    () => snapshot.hosts.filter((h) => h.status === "online").map((h) => h.serverId),
    [snapshot.hosts],
  );
  const onlineHostKey = JSON.stringify(onlineHostIds);

  // 仅增删发生连接变化的 Host，避免其他 Host 的分页和订阅被重启。
  const subscriptions = useRef(new Map<string, () => void>());
  useEffect(
    () => () => {
      for (const stop of subscriptions.current.values()) stop();
      subscriptions.current.clear();
    },
    [],
  );
  useEffect(() => {
    const onlineSet = new Set(onlineHostIds);
    for (const [id, stop] of subscriptions.current) {
      if (onlineSet.has(id)) continue;
      stop();
      subscriptions.current.delete(id);
      trackerRef.current.clearHost(id);
      setAgentVersion((v) => v + 1);
      setReadyHosts((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
    for (const hostId of onlineHostIds) {
      if (subscriptions.current.has(hostId)) continue;
      let api: ReturnType<typeof getPaseoClient> | null = null;
      try {
        api = getPaseoClient(hostId);
      } catch {
        continue;
      }
      if (!api?.agents?.list) continue;
      const stop = observeAgents(api, {
        reset() {
          trackerRef.current.clearHost(hostId);
          setAgentVersion((v) => v + 1);
        },
        upsert(agent) {
          trackerRef.current.upsert(hostId, agent);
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
      subscriptions.current.set(hostId, stop);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlineHostKey]);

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

  const [showHidden, setShowHidden] = useState(false);
  const [restoringProject, setRestoringProject] = useState(false);
  const [restoreError, setRestoreError] = useState(false);
  const restoringRef = useRef(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const hiddenRecords = useMemo(
    () => hiddenProjectRecords(snapshot, model.projects, model.preferences.hiddenProjects ?? []),
    [snapshot, model.projects, model.preferences.hiddenProjects],
  );
  const hiddenKeys = useMemo(() => new Set(hiddenRecords.values()), [hiddenRecords]);
  const hiddenProjects = useMemo(
    () => model.projects.filter((project) => !project.system && hiddenKeys.has(project.id)),
    [model.projects, hiddenKeys],
  );
  const staleHiddenKeys = useMemo(() => {
    const known = new Set(model.projects.map((project) => project.id));
    return [...hiddenKeys].filter((key) => !known.has(key));
  }, [model.projects, hiddenKeys]);
  const hiddenCount = hiddenProjects.length + staleHiddenKeys.length;
  const restoreProject = async (id: string) => {
    if (!model.editable || restoringRef.current) return;
    restoringRef.current = true;
    setRestoringProject(true);
    setRestoreError(false);
    try {
      await model.savePreferences({
        hiddenProjects: [...hiddenRecords.keys()].filter((key) => hiddenRecords.get(key) !== id),
      });
    } catch {
      if (aliveRef.current) setRestoreError(true);
    } finally {
      restoringRef.current = false;
      if (aliveRef.current) setRestoringProject(false);
    }
  };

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

  const pins = model.preferences.pinnedWorkspaces;
  const pinSet = useMemo(() => new Set(pins), [pins]);
  const isPinned = (key: string) => pinSet.has(key);
  const [pinError, setPinError] = useState(false);
  const projectBranches = useMemo(() => {
    const branches =
      mode === "project"
        ? directory.branches
        : browse(snapshot, model.projects, model.preferences, "project").branches;
    return {
      byKey: new Map(branches.map((branch) => [branch.key, branch])),
      byId: new Map(branches.flatMap((branch) => branch.ids.map((id) => [id, branch] as const))),
      byAlias: new Map(
        branches.flatMap((branch) =>
          (branch.aliases ?? [branch.key]).map((alias) => [alias, branch] as const),
        ),
      ),
    };
  }, [mode, directory, snapshot, model.projects, model.preferences]);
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
  }, [mode, collapsed, projectBranches, configurationHost]);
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
        if (!filtering || project.ids.some((id) => searchResult.matchedProjectIds.has(id)))
          rows.push(rowKey);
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
    searchResult,
  ]);
  // 已在「已置顶」区域显示的工作区不再在原 Host / 项目 / 分组下重复出现。
  const pinnedRowSet = useMemo(() => new Set(pinnedRows), [pinnedRows]);
  /** 工作区在「已置顶」区域中的位置：单独置顶，或位于已置顶项目内。 */
  const inPinnedArea = (ws: CatalogWorkspace) =>
    pinSet.has(workspaceKey(ws.serverId, ws.id)) ||
    pinnedProjectIds.has(JSON.stringify([ws.serverId, ws.projectId]));
  const pinnedFoldKey = (branchKey: string) => JSON.stringify(["pinned", branchKey]);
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
      color: palette.blue,
      onMove: (source, target, after) => {
        movePin.current(source, target, after);
      },
    });
  }, [model.editable, pinsCollapsed, pinnedRows.length, dragOrder, palette.blue]);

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
  const projectFoldKey = (projectId: string) => JSON.stringify(["project-row", projectId]);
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
      return ws ? hiddenKeys.has(JSON.stringify([ws.serverId, ws.projectId])) : false;
    },
    [workspaceLookup, hiddenKeys],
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
      setSortTarget(null);
      setLocateNotice(null);
    }
  };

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
  const startSort = (target: NonNullable<typeof sortTarget>) => {
    setSortTarget(target);
    listRef.current?.scrollTo({ y: 0, animated: false });
  };
  const sortGroupsItem = {
    label: "排序分组…",
    icon: "ArrowUpDown",
    run: () => startSort({ kind: "groups" }),
  };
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

  const projectLabel = (
    project: WorkbenchProject,
    scope: string,
    options: { collapsed: boolean; workspaceCount: number; onToggle: () => void },
  ) => {
    const branch = projectBranches.byId.get(project.id);
    if (!branch) return null;
    const target = {
      ...projectTarget(branch, [project.id], project.name),
      removalScope: hostPillLabel([project.id]),
      fromGroup: groupInScope(scope)?.id,
      groupItems: shiftProjectItems(scope, project.id),
    };
    const row = JSON.stringify(["project", scope, project.id]);
    const { collapsed, workspaceCount, onToggle } = options;
    const newWorkspace = newWorkspaceTarget([project.id]);
    return (
      <ProjectLine
        palette={palette}
        menuOpen={menuRow === row}
        trailing={(rowActive) => (
          <>
            {collapsed ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 2,
                  paddingRight: 2,
                }}
              >
                <Text style={{ color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}>
                  {workspaceCount}
                </Text>
                {collapsedDot(branchAgents([project.id]))}
              </View>
            ) : null}
            <View style={{ paddingRight: navMetrics.space.xs, maxWidth: "40%" }}>
              <Pill colors={colors} label={hostPillLabel([project.id])} maxWidth="100%" />
            </View>
            {projectPinButton(branch, rowActive)}
            {rowActive || !HOVER_ONLY_ACTIONS ? (
              <NavButton
                palette={palette}
                accessibilityRole="button"
                accessibilityLabel={tr("新建工作区：{0}", { "0": project.name })}
                disabled={!newWorkspace}
                onPress={() => newWorkspace && navigation.openProject(newWorkspace)}
                style={{ ...rowActionStyle, opacity: newWorkspace ? 1 : 0.4 }}
              >
                <Icon name="Plus" size={15} color={colors.foregroundMuted} />
              </NavButton>
            ) : null}
            {rowActive || !HOVER_ONLY_ACTIONS ? (
              <NavButton
                palette={palette}
                accessibilityRole="button"
                accessibilityLabel={tr("更多操作：{0}", { "0": project.name })}
                onPress={(event) => openMenu({ ...target, anchor: eventMenuAnchor(event) }, row)}
                style={rowActionStyle}
              >
                <Icon name="Ellipsis" size={15} color={colors.foregroundMuted} />
              </NavButton>
            ) : null}
          </>
        )}
      >
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("展开/折叠：{0}", { "0": project.name })}
          accessibilityState={{ expanded: !collapsed }}
          onPress={onToggle}
          style={{
            width: CHEVRON,
            height: navMetrics.height.action,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name={collapsed ? "ChevronRight" : "ChevronDown"}
            size={13}
            color={colors.foregroundMuted}
          />
        </NavButton>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={project.name}
          accessibilityHint={tr("点按折叠或展开，右键或长按打开操作菜单")}
          accessibilityState={{ expanded: !collapsed }}
          {...webContextMenu(target, row)}
          onLongPress={(event) => openLongPressMenu(event, target, row)}
          onPress={onToggle}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: navMetrics.space.sm,
            minHeight: navMetrics.height.header,
          }}
        >
          {projectIcon(project, project.name)}
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              color: colors.foreground,
              fontSize: navMetrics.font.body,
              fontWeight: "600",
            }}
          >
            {project.name}
          </Text>
        </NavButton>
      </ProjectLine>
    );
  };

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
  }, [locateKey]);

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

  const renderSession = (
    agent: LiveAgent,
    ws: CatalogWorkspace,
    hostOnline: boolean,
    scope: string,
    workspaceCoordinate: string,
  ): React.ReactNode => {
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
      const latest =
        trackerRef.current.agents.get(JSON.stringify([agent.hostId, agent.id])) ?? agent;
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
        archiveBusy={archivingSessions.has(JSON.stringify([agent.hostId, agent.id]))}
        onArchive={() => void archiveSessionFromRow(sessionTarget)}
        onOpenMenu={(anchor) => openMenu({ ...sessionTarget, anchor }, row)}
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
  };

  const renderWorkspace = (
    ws: CatalogWorkspace,
    options: { foldKey: string; showHost: boolean; projectName?: string },
  ): React.ReactNode => {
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
              ? () =>
                  creator.canCreateAgent ? creator.createAgent(ref) : navigation.openWorkspace(ref)
              : undefined
          }
          menuOpen={menuRow === rowKey}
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
                <Text style={{ color: colors.foregroundMuted, fontWeight: "400" }}>
                  {" " + hint}
                </Text>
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
              renderSession(agent, ws, hostOnline, rowKey, workspaceTarget.coordinate),
            )}
            {terminals.map((terminal) => (
              <TerminalSessionLine
                key={terminal.key}
                terminal={terminal}
                enabled={hostOnline && snapshot.coverage[ws.serverId] === "ready"}
                palette={palette}
                colors={colors}
                statusColors={statusColors}
                onOpen={(ref) => navigation.openTerminal(ref)}
              />
            ))}
          </View>
        ) : null}
      </View>
    );
  };

  const renderEmptyProject = (
    project: WorkbenchProject,
    branchKey: string,
    projectMode: boolean,
  ) => {
    const instance = project.instances[0];
    const host = instance ? hostMap.get(instance.serverId) : undefined;
    const hostLabel = host?.label || instance?.serverId || "";
    const enabled = Boolean(projectRefFor(project));
    const emptyBranch = projectBranches.byId.get(project.id);
    const emptyTarget = emptyBranch
      ? {
          ...projectTarget(emptyBranch, [project.id], project.name),
          removalScope: hostLabel,
          fromGroup: groupInScope(branchKey)?.id,
          groupItems: shiftProjectItems(branchKey, project.id),
        }
      : undefined;
    const emptyRow = JSON.stringify(["empty", branchKey, project.id]);
    return (
      <ProjectLine
        key={JSON.stringify([branchKey, project.id])}
        palette={palette}
        menuOpen={menuRow === emptyRow}
        trailing={(rowActive) =>
          emptyTarget && (rowActive || !HOVER_ONLY_ACTIONS) ? (
            <NavButton
              palette={palette}
              accessibilityRole="button"
              accessibilityLabel={tr("更多操作：{0}", { "0": `${project.name} · ${hostLabel}` })}
              onPress={(event) => openLongPressMenu(event, emptyTarget, emptyRow)}
              style={rowActionStyle}
            >
              <Icon name="Ellipsis" size={15} color={colors.foregroundMuted} />
            </NavButton>
          ) : null
        }
      >
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={`${project.name} · ${hostLabel} · ${tr("暂无工作区")}`}
          accessibilityHint={emptyTarget ? tr("右键或长按打开操作菜单") : undefined}
          disabled={!enabled}
          onPress={() => openEmptyProject(project)}
          {...(emptyTarget ? webContextMenu(emptyTarget, emptyRow) : {})}
          onLongPress={
            emptyTarget ? (event) => openLongPressMenu(event, emptyTarget, emptyRow) : undefined
          }
          delayLongPress={450}
          style={{
            flex: 1,
            minHeight: navMetrics.height.row,
            flexDirection: "row",
            alignItems: "center",
            gap: navMetrics.space.sm,
            paddingLeft: navMetrics.space.sm,
            paddingRight: navMetrics.space.sm,
            opacity: enabled ? 1 : 0.5,
          }}
        >
          <StatusDot color={colors.foregroundMuted} />
          <Text
            numberOfLines={1}
            style={{ flex: 1, color: colors.foreground, fontSize: navMetrics.font.body }}
          >
            {projectMode ? hostLabel : project.name + " · " + hostLabel}
            <Text style={{ color: colors.foregroundMuted }}>{" · " + tr("暂无工作区")}</Text>
          </Text>
        </NavButton>
      </ProjectLine>
    );
  };

  const renderBranch = (branch: Branch, pinnedNode = false): React.ReactNode => {
    const matchedIds = filtering
      ? branch.ids.filter((id) => searchResult.matchedProjectIds.has(id))
      : branch.ids;
    if (filtering && matchedIds.length === 0) return null;
    // 已置顶的项目只在「已置顶」区域出现一次，原位置不再显示；分支内项目全部置顶时整个分支隐藏。
    const visibleIds = pinnedNode
      ? matchedIds
      : matchedIds.filter((id) => !pinnedProjectIds.has(id));
    if (visibleIds.length === 0 && matchedIds.length > 0) return null;
    if (
      !pinnedNode &&
      mode === "group" &&
      filters.groupId &&
      branch.key !== JSON.stringify(["group", filters.groupId])
    )
      return null;
    const foldKey = pinnedNode ? pinnedFoldKey(branch.key) : branch.key;
    const scope = pinnedNode ? "pinned" : branch.key;
    const wsOf = (id: string) =>
      pinnedNode ? (workspacesByProject.get(id) ?? []) : treeWorkspaces(id);
    const isCollapsed = folded.has(foldKey);
    const projectMode = pinnedNode || mode === "project" || mode === "name";
    const firstVisibleId = visibleIds[0];
    const projectBranch = pinnedNode
      ? branch
      : projectMode && firstVisibleId
        ? projectBranches.byId.get(firstVisibleId)
        : undefined;
    const firstProject = firstVisibleId ? projectLookup.get(firstVisibleId) : undefined;
    const branchGroup =
      mode === "group" && !pinnedNode
        ? model.preferences.tabs.find((tab) => branch.key === JSON.stringify(["group", tab.id]))
        : undefined;
    const headerTarget: NavigationMenuTarget | undefined = projectBranch
      ? {
          ...projectTarget(projectBranch, branch.ids, branch.label),
          removalScope: hostPillLabel(branch.ids),
        }
      : branchGroup
        ? {
            kind: "group",
            groupId: branchGroup.id,
            name: groupLabel(branchGroup),
            createItems:
              branchGroup.kind === "manual"
                ? [
                    {
                      label: "添加项目…",
                      icon: "FolderPlus",
                      run: () => setPickerGroup(branchGroup.id),
                    },
                  ]
                : [],
            groupItems: [
              {
                label: "排序组内项目…",
                icon: "ListOrdered",
                run: () => startSort({ kind: "group-projects", id: branchGroup.id }),
              },
              sortGroupsItem,
              ...shiftItems(
                groups.map((tab) => tab.id),
                branchGroup.id,
                saveGroupOrder,
              ),
            ],
            enabled: model.editable,
            anchor: { x: 0, y: 0 },
          }
        : undefined;
    const headerRow = JSON.stringify(["branch", foldKey]);
    const label =
      branch.key === JSON.stringify(["group", "ungrouped"]) ? tr("未分组") : branch.label;
    const newWorkspace = projectMode ? newWorkspaceTarget(visibleIds) : undefined;

    const header = (
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={branch.label}
        accessibilityState={{ expanded: !isCollapsed }}
        accessibilityHint={headerTarget ? tr("右键或长按打开操作菜单") : undefined}
        onPress={() => toggleCollapsed(foldKey)}
        {...(headerTarget ? webContextMenu(headerTarget, headerRow) : {})}
        onLongPress={
          headerTarget ? (event) => openLongPressMenu(event, headerTarget, headerRow) : undefined
        }
        delayLongPress={450}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          minHeight: navMetrics.height.header,
          gap: 6,
          paddingLeft: navMetrics.space.sm,
          paddingRight: navMetrics.space.xs,
          paddingVertical: navMetrics.space.xs,
        }}
      >
        <Icon
          name={isCollapsed ? "ChevronRight" : "ChevronDown"}
          color={colors.foregroundMuted}
          size={14}
        />
        {projectMode ? projectIcon(firstProject, branch.label) : null}
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            color: colors.foreground,
            fontWeight: "600",
            fontSize: navMetrics.font.body,
          }}
        >
          {label}
        </Text>
      </NavButton>
    );

    return (
      <View
        key={foldKey}
        testID={(pinnedNode ? "pinned-branch-" : "nav-branch-") + branch.key}
        style={{ gap: 2 }}
      >
        <ProjectLine
          palette={palette}
          menuOpen={menuRow === headerRow}
          trailing={(rowActive) => (
            <>
              {isCollapsed ? collapsedDot(branchAgents(visibleIds, pinnedNode)) : null}
              {projectMode ? (
                <View style={{ maxWidth: "35%" }}>
                  <Pill colors={colors} label={hostPillLabel(visibleIds)} maxWidth="100%" />
                </View>
              ) : (
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.foregroundMuted,
                    fontSize: navMetrics.font.meta,
                    paddingRight: navMetrics.space.xs,
                  }}
                >
                  {tr("{0} 个项目", {
                    "0": visibleIds.filter((id) => !allPinned(id)).length,
                  })}
                </Text>
              )}
              {projectMode ? projectPinButton(projectBranch, rowActive) : null}
              {projectMode && (rowActive || !HOVER_ONLY_ACTIONS) ? (
                <NavButton
                  palette={palette}
                  accessibilityRole="button"
                  accessibilityLabel={tr("新建工作区：{0}", { "0": branch.label })}
                  disabled={!newWorkspace}
                  onPress={() => newWorkspace && navigation.openProject(newWorkspace)}
                  style={{ ...rowActionStyle, opacity: newWorkspace ? 1 : 0.4 }}
                >
                  <Icon name="Plus" size={15} color={colors.foregroundMuted} />
                </NavButton>
              ) : null}
              {headerTarget && (rowActive || !HOVER_ONLY_ACTIONS) ? (
                <NavButton
                  palette={palette}
                  accessibilityRole="button"
                  accessibilityLabel={tr("更多操作：{0}", { "0": label })}
                  onPress={(event) =>
                    openMenu({ ...headerTarget, anchor: eventMenuAnchor(event) }, headerRow)
                  }
                  style={rowActionStyle}
                >
                  <Icon name="Ellipsis" size={15} color={colors.foregroundMuted} />
                </NavButton>
              ) : null}
            </>
          )}
        >
          {header}
        </ProjectLine>
        {!isCollapsed ? (
          <View style={guideStyle(palette, navMetrics.space.sm + 6)}>
            {projectMode || branch.workspacesOnly ? (
              <>
                {/* 同一项目跨 Host 的工作区合并排序；无工作区的实例占位行放在最后。 */}
                {branch.workspacesOnly && !projectMode ? (
                  visibleIds.flatMap((id) => {
                    const project = projectLookup.get(id);
                    if (!project) return [];
                    if (allPinned(id)) return [];
                    const workspaces = sortWorkspaces(treeWorkspaces(id), navOptions.workspaceSort);
                    return workspaces.length
                      ? workspaces.map((ws) =>
                          renderWorkspace(ws, { foldKey: scope, showHost: true }),
                        )
                      : renderEmptyProject(project, scope, false);
                  })
                ) : (
                  <>
                    {sortWorkspaces(
                      visibleIds.flatMap((id) => (projectLookup.has(id) ? wsOf(id) : [])),
                      navOptions.workspaceSort,
                    ).map((ws) =>
                      renderWorkspace(ws, { foldKey: scope, showHost: visibleIds.length > 1 }),
                    )}
                    {visibleIds.map((id) => {
                      const project = projectLookup.get(id);
                      if (!project || (workspacesByProject.get(id) ?? []).length > 0) return null;
                      return renderEmptyProject(project, scope, projectMode);
                    })}
                  </>
                )}
              </>
            ) : null}
            {visibleIds.map((id) => {
              const project = projectLookup.get(id);
              if (!project || projectMode || branch.workspacesOnly || allPinned(project.id))
                return null;
              const workspaces = sortWorkspaces(
                treeWorkspaces(project.id),
                navOptions.workspaceSort,
              );
              if (workspaces.length === 0) return renderEmptyProject(project, scope, projectMode);
              const rows = workspaces.map((ws) =>
                renderWorkspace(ws, { foldKey: scope, showHost: visibleIds.length > 1 }),
              );
              const projectIsCollapsed = projectCollapsed(project.id);
              return (
                <View key={JSON.stringify([branch.key, project.id])} style={{ gap: 2 }}>
                  {projectLabel(project, branch.key, {
                    collapsed: projectIsCollapsed,
                    workspaceCount: workspaces.length,
                    onToggle: () => toggleProject(project.id),
                  })}
                  {!projectIsCollapsed ? (
                    <View style={guideStyle(palette, navMetrics.space.sm + 8)}>{rows}</View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
    );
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
          setLocateNotice(null);
        }}
        onSortBranches={
          model.editable && (mode === "project" || mode === "host")
            ? () => startSort({ kind: mode })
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
                sortGroupsItem,
                { label: "展示快照", icon: "History", run: () => setPanel("snapshots") },
              ],
            },
            "group-tools",
          );
        }}
        onLocateActive={() => handleLocateActive()}
        onChangeFilters={(next) => {
          setFilters(next);
          setLocateNotice(null);
        }}
        onClearFiltersKeepMode={() => {
          setFilters(clearFilters());
          setLocateNotice(null);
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
            locateAgent(agent);
          }}
        />
      ) : null}

      {locateNotice === "filtered" ? (
        <View
          style={{
            paddingVertical: navMetrics.space.xs,
            paddingLeft: navMetrics.space.md,
            paddingRight: navMetrics.space.xs,
            gap: navMetrics.space.sm,
            borderRadius: navMetrics.radius.box,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Text
            style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}
          >
            {tr("当前位置被筛选隐藏")}
          </Text>
          <NavButton
            palette={palette}
            accessibilityRole="button"
            accessibilityLabel={tr("清除条件并定位")}
            onPress={() => handleLocateActive(true)}
            style={{
              minHeight: navMetrics.height.action - 4,
              justifyContent: "center",
              paddingHorizontal: navMetrics.space.sm,
            }}
          >
            <Text
              style={{ color: palette.blue, fontSize: navMetrics.font.meta, fontWeight: "500" }}
            >
              {tr("清除条件并定位")}
            </Text>
          </NavButton>
        </View>
      ) : null}

      {locateNotice === "missing" ? (
        <Text
          style={{
            color: colors.foregroundMuted,
            fontSize: navMetrics.font.meta,
            paddingHorizontal: navMetrics.space.xs,
          }}
        >
          {tr("当前目标已失效")}
        </Text>
      ) : null}

      {pinError && (
        <Text
          accessibilityRole="alert"
          style={{
            color: palette.error,
            fontSize: navMetrics.font.meta,
            paddingHorizontal: navMetrics.space.xs,
          }}
        >
          {tr("置顶设置保存失败，请刷新后重试。")}
        </Text>
      )}
      <ScrollView
        ref={listRef}
        style={{ flex: 1 }}
        onScroll={() => card.hide()}
        scrollEventThrottle={100}
        contentContainerStyle={{ gap: navMetrics.space.xs, paddingBottom: navMetrics.space.md }}
      >
        {sortTarget !== null ? null : filtering && searchResult.hits.length === 0 ? (
          <View style={{ padding: 16, gap: navMetrics.space.sm, alignItems: "center" }}>
            <Icon name="SearchX" size={20} color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted, fontSize: navMetrics.font.body }}>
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
              style={{
                minHeight: navMetrics.height.action,
                justifyContent: "center",
                paddingHorizontal: navMetrics.space.md,
              }}
            >
              <Text
                style={{ color: palette.blue, fontSize: navMetrics.font.meta, fontWeight: "500" }}
              >
                {tr("清筛选")}
              </Text>
            </NavButton>
          </View>
        ) : (
          <>
            {pinnedRows.length > 0 ? (
              <View
                testID="nav-branch-pinned"
                style={{
                  gap: 2,
                  paddingBottom: navMetrics.space.sm,
                  marginBottom: navMetrics.space.xs,
                  borderBottomWidth: 1,
                  borderBottomColor: colors.border,
                }}
              >
                <NavButton
                  palette={palette}
                  accessibilityRole="button"
                  accessibilityLabel={tr("已置顶")}
                  accessibilityState={{ expanded: !pinsCollapsed }}
                  onPress={() => toggleCollapsed("pinned")}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    minHeight: navMetrics.height.action,
                    gap: 6,
                    paddingLeft: navMetrics.space.sm,
                    paddingRight: navMetrics.space.sm,
                  }}
                >
                  <Icon
                    name={pinsCollapsed ? "ChevronRight" : "ChevronDown"}
                    color={colors.foregroundMuted}
                    size={13}
                  />
                  <WorkspacePin color={colors.foregroundMuted} />
                  <Text
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      color: colors.foregroundMuted,
                      fontWeight: "600",
                      fontSize: navMetrics.font.meta,
                    }}
                  >
                    {tr("已置顶")}
                  </Text>
                  <Text style={{ color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}>
                    {pinnedRows.length}
                  </Text>
                </NavButton>
                {!pinsCollapsed ? (
                  <View ref={pinRoot} style={guideStyle(palette, navMetrics.space.sm + 6)}>
                    {pinnedRows.map((key) => {
                      // 置顶项目整体显示为项目节点，其下包含全部工作区（含单独置顶的工作区）。
                      const pinnedProject = projectBranches.byKey.get(key);
                      if (pinnedProject) {
                        return (
                          <View key={key} testID={"pin-row-" + key} style={{ gap: 2 }}>
                            {renderBranch(pinnedProject, true)}
                          </View>
                        );
                      }
                      const ws = workspaceLookup.get(key);
                      if (!ws) return null;
                      const project = projectLookup.get(
                        JSON.stringify([ws.serverId, ws.projectId]),
                      );
                      return (
                        <View key={key} testID={"pin-row-" + key} style={{ gap: 2 }}>
                          {renderWorkspace(ws, {
                            foldKey: "pinned",
                            showHost: true,
                            projectName: project?.name,
                          })}
                        </View>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            ) : null}
            {directory.branches.map((branch) => renderBranch(branch))}
          </>
        )}
        {sortTarget !== null && (
          <GroupSort
            key={
              sortTarget.kind === "group-projects" ? JSON.stringify(sortTarget) : sortTarget.kind
            }
            theme={theme}
            items={sortItems}
            title={sortTitle}
            editable={model.editable && (sortTarget.kind !== "group-projects" || !!sortedTab)}
            onClose={() => setSortTarget(null)}
            onSave={saveSortOrder}
          />
        )}
        {sortTarget === null &&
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
        {sortTarget === null && !filtering && hiddenCount > 0 && (
          <View>
            <NavButton
              palette={palette}
              accessibilityRole="button"
              accessibilityLabel={tr("已隐藏的项目（{0}）", { "0": hiddenCount })}
              accessibilityState={{ expanded: showHidden }}
              onPress={() => setShowHidden((value) => !value)}
              style={{
                minHeight: navMetrics.height.header,
                flexDirection: "row",
                alignItems: "center",
                gap: navMetrics.space.sm,
                paddingHorizontal: navMetrics.space.sm,
              }}
            >
              <Icon
                name={showHidden ? "ChevronDown" : "ChevronRight"}
                size={14}
                color={colors.foregroundMuted}
              />
              <Text style={{ color: colors.foregroundMuted }}>
                {tr("已隐藏的项目（{0}）", { "0": hiddenCount })}
              </Text>
            </NavButton>
            {showHidden &&
              hiddenProjects.map((project) => {
                const hostId = project.instances[0]?.serverId ?? "";
                const label = `${project.name} · ${hostMap.get(hostId)?.label || hostId}`;
                return (
                  <View
                    key={project.id}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      paddingLeft: navMetrics.indent,
                    }}
                  >
                    <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground }}>
                      {label}
                    </Text>
                    <NavButton
                      palette={palette}
                      accessibilityRole="button"
                      accessibilityLabel={tr("恢复显示：{0}", { "0": label })}
                      disabled={!model.editable || restoringProject}
                      onPress={() => void restoreProject(project.id)}
                      style={{
                        minHeight: navMetrics.height.action,
                        justifyContent: "center",
                        paddingHorizontal: navMetrics.space.sm,
                      }}
                    >
                      <Text style={{ color: palette.blue }}>{tr("恢复")}</Text>
                    </NavButton>
                  </View>
                );
              })}
            {showHidden &&
              staleHiddenKeys.map((staleKey) => (
                <View
                  key={`stale-${staleKey}`}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingLeft: navMetrics.indent,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      color: colors.foregroundMuted,
                      fontSize: navMetrics.font.meta,
                    }}
                  >
                    {tr("失效记录：{0}", { "0": staleKey })}
                  </Text>
                  <NavButton
                    palette={palette}
                    accessibilityRole="button"
                    accessibilityLabel={tr("清除失效记录：{0}", { "0": staleKey })}
                    disabled={!model.editable || restoringProject}
                    onPress={() => void restoreProject(staleKey)}
                    style={{
                      minHeight: navMetrics.height.action,
                      justifyContent: "center",
                      paddingHorizontal: navMetrics.space.sm,
                    }}
                  >
                    <Text style={{ color: palette.blue }}>{tr("清除")}</Text>
                  </NavButton>
                </View>
              ))}
            {restoreError && (
              <Text accessibilityRole="alert" style={{ color: palette.error }}>
                {tr("恢复项目失败，请稍后重试。")}
              </Text>
            )}
          </View>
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
                locateAgent(agent);
              }}
            />
          ) : (
            <SnapshotManager model={model} client={client} onClose={() => setPanel(null)} />
          )}
        </WorkbenchTheme.Provider>
      )}
      {pickerTab && (
        <WorkbenchTheme.Provider value={theme}>
          <ProjectPickerDialog
            key={pickerTab.id}
            title={tr("添加项目")}
            detail={groupLabel(pickerTab)}
            projects={directory.projects}
            hosts={model.hosts}
            initialSelected={pickerTab.projectIds ?? []}
            editable={model.editable}
            confirmLabel={tr("保存")}
            onClose={() => setPickerGroup(null)}
            onSave={async (added, removed) => {
              if (!added.length && !removed.length) return;
              await model.savePreferences({
                tabs: editGroupMembersTabs(model.preferences.tabs, pickerTab.id, added, removed),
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
