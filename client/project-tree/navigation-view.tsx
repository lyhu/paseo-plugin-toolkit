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
import { browse, projectIdentityIndex, type Branch, type Mode, workspaceHints } from "./navigation";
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
  navMetrics,
  StateMark,
  stateLabels,
  stateText,
} from "./navigation-controls";
import { groupLabel, reorderIds } from "../workbench/groups";
import { mountGroupReorder } from "../workbench/reorder";
import { tr } from "../i18n";
import {
  NavigationActionMenu,
  WorkspacePin,
  type NavigationMenuAnchor,
  type NavigationMenuTarget,
} from "./navigation-actions";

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

interface PointerLike {
  pageX?: number;
  pageY?: number;
  clientX?: number;
  clientY?: number;
}

interface MenuEventLike extends PointerLike {
  nativeEvent?: PointerLike;
  preventDefault?(): void;
  currentTarget?: unknown;
}

interface FocusEventLike {
  currentTarget?: unknown;
  relatedTarget?: unknown;
  nativeEvent?: { relatedTarget?: unknown };
}

/** 指针悬停或键盘焦点位于行内时显示行内操作按钮，保证键盘用户也能使用。 */
function useRowActivity() {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const props = {
    onPointerEnter: (event: { nativeEvent: { pointerType?: string } }) => {
      if (event.nativeEvent.pointerType !== "touch") setHovered(true);
    },
    onPointerLeave: () => setHovered(false),
    onFocus: () => setFocused(true),
    onBlur: (blur: unknown) => {
      const event = blur as FocusEventLike;
      const next = event.relatedTarget ?? event.nativeEvent?.relatedTarget;
      const row = event.currentTarget as { contains?: (node: unknown) => boolean } | undefined;
      if (next && row?.contains?.(next)) return;
      setFocused(false);
    },
  };
  return { active: hovered || focused, hovered, props };
}

/** 行尾操作按钮（置顶 / 归档 / 更多）的统一尺寸。 */
const rowActionStyle = {
  width: navMetrics.height.action,
  height: navMetrics.height.action,
  alignItems: "center",
  justifyContent: "center",
} as const;

/**
 * 子级缩进：子行从折叠箭头右侧开始，行首状态点与上一级标题文字左缘对齐，
 * 用留白而非引导线表达层级，与 README 示意图的视觉保持一致。
 */
const indentStyle = { marginLeft: navMetrics.indent } as const;

/** workspace 行首状态点：有 Agent 时为状态色实心点，空闲为空心圈，无 Agent 时为弱化小点。 */
function StatusDot({ color, hollow, faint }: { color: string; hollow?: boolean; faint?: boolean }) {
  const size = faint ? 5 : 7;
  return (
    <View style={{ width: 8, alignItems: "center", justifyContent: "center" }}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size,
          backgroundColor: hollow ? "transparent" : color,
          borderWidth: hollow ? 1.5 : 0,
          borderColor: color,
          opacity: faint ? 0.6 : 1,
        }}
      />
    </View>
  );
}

function ProjectLine({
  children,
  pinned,
  onToggle,
  palette,
  muted,
}: {
  children: React.ReactNode;
  pinned: boolean;
  onToggle?: () => void;
  palette: ReturnType<typeof navigationPalette>;
  muted: string;
}) {
  const row = useRowActivity();
  return (
    <View
      {...row.props}
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingRight: 2,
        borderRadius: navMetrics.radius.row,
        backgroundColor: row.hovered ? palette.hover : "transparent",
      }}
    >
      {children}
      {(pinned || (row.active && onToggle)) && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr(pinned ? "取消置顶项目" : "置顶项目")}
          disabled={!onToggle}
          onPress={onToggle}
          style={rowActionStyle}
        >
          <WorkspacePin color={pinned ? palette.blue : muted} />
        </NavButton>
      )}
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
  onTogglePin,
  onArchive,
  onOpenMenu,
  children,
}: {
  name: string;
  active: boolean;
  enabled: boolean;
  palette: ReturnType<typeof navigationPalette>;
  muted: string;
  pinned: boolean;
  status?: string;
  onTogglePin?: () => void;
  onArchive: (anchor: NavigationMenuAnchor) => void;
  onOpenMenu: (anchor: NavigationMenuAnchor) => void;
  children: React.ReactNode;
}) {
  const row = useRowActivity();
  const over = enabled && row.active;
  const highlighted = enabled && row.hovered;
  const actionStyle = rowActionStyle;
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
      {(pinned || (over && onTogglePin)) && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr(pinned ? "取消置顶工作区" : "置顶工作区")}
          disabled={!onTogglePin}
          onPress={onTogglePin}
          style={actionStyle}
        >
          <WorkspacePin color={pinned ? palette.blue : muted} />
        </NavButton>
      )}
      {over && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("归档 workspace")}
          onPress={(event) => onArchive(pointerAnchor(event))}
          style={actionStyle}
        >
          <Icon name="Archive" size={15} color={muted} />
        </NavButton>
      )}
      {over && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("更多：{0}", { "0": name })}
          onPress={(event) => onOpenMenu(pointerAnchor(event))}
          style={actionStyle}
        >
          <Icon name="MoreHorizontal" size={15} color={muted} />
        </NavButton>
      )}
    </View>
  );
}

function SessionLine({
  label,
  active,
  enabled,
  palette,
  muted,
  onOpenMenu,
  children,
}: {
  label: string;
  active: boolean;
  enabled: boolean;
  palette: ReturnType<typeof navigationPalette>;
  muted: string;
  onOpenMenu: (anchor: NavigationMenuAnchor) => void;
  children: React.ReactNode;
}) {
  const row = useRowActivity();
  const over = enabled && row.active;
  const highlighted = enabled && row.hovered;
  return (
    <View
      {...row.props}
      style={{
        ...hoverTransition,
        marginLeft: navMetrics.sessionIndent,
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
      {over && (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("更多：{0}", { "0": label })}
          onPress={(event) => onOpenMenu(pointerAnchor(event))}
          style={{ ...rowActionStyle, height: navMetrics.height.session - 4 }}
        >
          <Icon name="MoreHorizontal" size={15} color={muted} />
        </NavButton>
      )}
    </View>
  );
}

function indexRefs<T extends { hostId: string; id: string }>(refs: readonly T[]) {
  return new Map(refs.map((ref) => [JSON.stringify([ref.hostId, ref.id]), ref] as const));
}

function pointerAnchor(event: unknown): NavigationMenuAnchor {
  const source = (event ?? {}) as MenuEventLike;
  const pointer: PointerLike = source.nativeEvent ?? source;
  const anchor = {
    x: Number(pointer.pageX ?? pointer.clientX ?? 0) || 0,
    y: Number(pointer.pageY ?? pointer.clientY ?? 0) || 0,
  };
  if (anchor.x || anchor.y) return anchor;
  // 键盘菜单键或 Shift+F10 触发的右键菜单没有指针坐标，改为锚定到当前行下方。
  const target = source.currentTarget as
    | { getBoundingClientRect?: () => { left: number; bottom: number } }
    | undefined;
  const rect = target?.getBoundingClientRect?.();
  return rect ? { x: rect.left, y: rect.bottom } : anchor;
}

function uniqueKeys(keys: Iterable<string>) {
  return [...new Set(keys)];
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
  const [expandedPins, setExpandedPins] = useState(() =>
    readNavigationCollapsed(configurationHost, "expanded-pins"),
  );
  useEffect(() => {
    setExpandedPins(readNavigationCollapsed(configurationHost, "expanded-pins"));
  }, [configurationHost]);
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<Set<string>>(new Set());
  const [locateNotice, setLocateNotice] = useState<"filtered" | "missing" | null>(null);
  const [agentVersion, setAgentVersion] = useState(0);
  const [readyHosts, setReadyHosts] = useState<Set<string>>(new Set());
  const [actionMenu, setActionMenu] = useState<NavigationMenuTarget | null>(null);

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
  const branchPinned = (branch: Branch) =>
    (branch.aliases ?? [branch.key]).some((alias) => pinSet.has(alias));
  // 把项目的历史别名统一为当前分支键，避免同一项目在置顶列表中重复出现。
  const canonicalPins = (list: string[]) =>
    uniqueKeys(list.map((key) => projectBranches.byAlias.get(key)?.key ?? key));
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
        if (project.ids.some((id) => searchResult.matchedProjectIds.has(id))) rows.push(rowKey);
        continue;
      }
      const ws = workspaceLookup.get(key);
      if (ws && matching.has(ws)) rows.push(key);
    }
    return rows;
  }, [pins, workspaceLookup, workspacesByProject, projectBranches, searchResult]);
  const pinRoot = useRef<View>(null);
  const pinsCollapsed = folded.has("pinned");
  const dragOrder = JSON.stringify(pinnedRows);
  const movePin = useRef<(source: string, target: string, after: boolean) => void>(() => {});
  movePin.current = (source, target, after) => {
    updatePinned((list) => reorderIds(canonicalPins(list), source, target, after));
  };

  // 已隐藏项目：按当前目录解析名称，离线或已不存在的项目仍可清除记录。
  const identityIndex = useMemo(
    () => projectIdentityIndex(snapshot, model.projects),
    [snapshot, model.projects],
  );
  const hiddenEntries = useMemo(() => {
    const entries: Array<{ key: string; label?: string; aliases: string[] }> = [];
    const seen = new Set<string>();
    for (const key of model.preferences.hiddenProjects ?? []) {
      const owner = model.projects.find((project) =>
        identityIndex.get(project.id)?.aliases.includes(key),
      );
      const identity = owner ? identityIndex.get(owner.id) : undefined;
      const entryKey = identity?.key ?? key;
      if (seen.has(entryKey)) continue;
      seen.add(entryKey);
      entries.push({ key: entryKey, label: owner?.name, aliases: identity?.aliases ?? [key] });
    }
    return entries;
  }, [model.preferences.hiddenProjects, model.projects, identityIndex]);
  const [showHidden, setShowHidden] = useState(false);
  const [hiddenError, setHiddenError] = useState(false);
  const restoreHidden = (aliases: readonly string[]) => {
    if (!model.editable) return;
    setHiddenError(false);
    const drop = new Set(aliases);
    try {
      void Promise.resolve(
        model.savePreferences({
          hiddenProjects: (model.preferences.hiddenProjects ?? []).filter((key) => !drop.has(key)),
        }),
      ).catch(() => setHiddenError(true));
    } catch {
      setHiddenError(true);
    }
  };
  useEffect(() => {
    if (Platform.OS !== "web" || !model.editable || pinsCollapsed || pinnedRows.length < 2) return;
    return mountGroupReorder(
      pinRoot.current,
      "pin-row-",
      false,
      palette.blue,
      (source, target, after) => {
        movePin.current(source, target, after);
      },
    );
  }, [model.editable, pinsCollapsed, pinnedRows.length, dragOrder, palette.blue]);

  const branches = pinnedRows.length
    ? [
        {
          key: "pinned",
          label: tr("已置顶"),
          workspacesOnly: true,
          ids: pinnedRows,
        },
        ...directory.branches,
      ]
    : directory.branches;

  const syncing = useMemo(
    () => onlineHostIds.some((id) => snapshot.coverage[id] === "loading"),
    [snapshot.coverage, onlineHostKey],
  );

  const toggleCollapsed = (key: string, temporary = filtering) => {
    if (temporary) {
      setFoldedResults((prev) => toggleKey(prev, key));
      return;
    }
    if (key.startsWith("expanded:")) {
      const next = toggleKey(expandedPins, key);
      setExpandedPins(next);
      writeNavigationCollapsed(configurationHost, "expanded-pins", next);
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

  const webContextMenu = (target: NavigationMenuTarget) =>
    Platform.OS === "web"
      ? {
          onContextMenu: (event: MenuEventLike) => {
            event.preventDefault?.();
            setActionMenu({ ...target, anchor: pointerAnchor(event) });
          },
        }
      : {};

  const openLongPressMenu = (event: unknown, target: NavigationMenuTarget) => {
    const anchor = pointerAnchor(event);
    setActionMenu({
      ...target,
      anchor: anchor.x || anchor.y ? anchor : { x: 24, y: 120 },
    });
  };

  const nativeNames = useMemo(
    () => new Map(model.projects.map((project) => [project.id, project.name] as const)),
    [model.projects],
  );
  const projectTarget = (project: Branch): NavigationMenuTarget => ({
    kind: "project",
    name: project.label,
    originalName: nativeNames.get(project.ids[0]!) ?? project.label,
    pinKey: project.key,
    aliases: project.aliases ?? [project.key],
    enabled: model.editable,
    anchor: { x: 0, y: 0 },
  });
  const projectLine = (project: Branch, children: React.ReactNode) => (
    <ProjectLine
      pinned={branchPinned(project)}
      palette={palette}
      muted={colors.foregroundMuted}
      onToggle={
        model.editable
          ? () => setPinned(project.key, !branchPinned(project), project.aliases)
          : undefined
      }
    >
      {children}
    </ProjectLine>
  );
  const projectLabel = (project: WorkbenchProject) => {
    const branch = projectBranches.byId.get(project.id)!;
    const target = projectTarget(branch);
    return projectLine(
      branch,
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={project.name}
        accessibilityHint={tr("点按、右键或长按打开操作菜单")}
        {...webContextMenu(target)}
        onLongPress={(event) => openLongPressMenu(event, target)}
        onPress={(event) => openLongPressMenu(event, target)}
        style={{
          flex: 1,
          paddingLeft: navMetrics.space.md,
          minHeight: navMetrics.height.header,
          justifyContent: "center",
        }}
      >
        <Text
          numberOfLines={1}
          style={{ color: colors.foreground, fontSize: navMetrics.font.body, fontWeight: "600" }}
        >
          {project.name}
        </Text>
      </NavButton>,
    );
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
          .map((t) => ({ id: t.id, label: groupLabel(t) }))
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
        contentContainerStyle={{ gap: navMetrics.space.xs, paddingBottom: navMetrics.space.md }}
      >
        {filtering && searchResult.hits.length === 0 ? (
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
          branches.map(function renderBranch(
            branch: Branch & { shortcut?: boolean },
          ): React.ReactNode {
            const pinned = branch.key === "pinned";
            const visibleIds =
              !pinned && filtering
                ? branch.ids.filter((id) => searchResult.matchedProjectIds.has(id))
                : branch.ids;
            if (filtering && visibleIds.length === 0) return null;
            if (
              !pinned &&
              !branch.shortcut &&
              mode === "group" &&
              filters.groupId &&
              branch.key !== JSON.stringify(["group", filters.groupId])
            )
              return null;
            const foldKey = branch.shortcut ? "expanded:" + branch.key : branch.key;
            const isCollapsed =
              branch.shortcut && !filtering ? !expandedPins.has(foldKey) : folded.has(foldKey);
            const projectMode = branch.shortcut || mode === "project" || mode === "name";
            const projectBranch =
              !pinned && projectMode ? projectBranches.byId.get(visibleIds[0]) : undefined;
            const instance = projectLookup.get(visibleIds[0])?.instances[0];
            const firstHost = instance && hostMap.get(instance.serverId);
            const meta = pinned
              ? String(pinnedRows.length)
              : !projectMode
                ? tr("{0} 个项目", { "0": visibleIds.length })
                : visibleIds.length > 1
                  ? tr("{0} 台", { "0": visibleIds.length })
                  : isCollapsed
                    ? firstHost?.label
                    : undefined;
            const branchAgents =
              pinned || !isCollapsed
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
            const branchGroup =
              mode === "group"
                ? model.preferences.tabs.find(
                    (tab) => branch.key === JSON.stringify(["group", tab.id]),
                  )
                : undefined;
            const headerTarget: NavigationMenuTarget | undefined = projectBranch
              ? projectTarget(projectBranch)
              : branchGroup
                ? {
                    kind: "group",
                    groupId: branchGroup.id,
                    name: groupLabel(branchGroup),
                    enabled: model.editable,
                    anchor: { x: 0, y: 0 },
                  }
                : undefined;

            const header = (
              <NavButton
                palette={palette}
                accessibilityRole="button"
                accessibilityLabel={branch.label}
                accessibilityState={{ expanded: !isCollapsed }}
                accessibilityHint={headerTarget ? tr("右键或长按打开操作菜单") : undefined}
                onPress={() => toggleCollapsed(foldKey)}
                {...(headerTarget ? webContextMenu(headerTarget) : {})}
                onLongPress={
                  headerTarget ? (event) => openLongPressMenu(event, headerTarget) : undefined
                }
                delayLongPress={450}
                style={{
                  flex: projectBranch ? 1 : undefined,
                  flexDirection: "row",
                  alignItems: "center",
                  minHeight: pinned ? navMetrics.height.action : navMetrics.height.header,
                  gap: 6,
                  paddingLeft: navMetrics.space.sm,
                  paddingRight: navMetrics.space.sm,
                  paddingVertical: navMetrics.space.xs,
                }}
              >
                <Icon
                  name={isCollapsed ? "ChevronRight" : "ChevronDown"}
                  color={colors.foregroundMuted}
                  size={pinned ? 13 : 14}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    color: pinned ? colors.foregroundMuted : colors.foreground,
                    fontWeight: "600",
                    fontSize: pinned ? navMetrics.font.meta : navMetrics.font.body,
                  }}
                >
                  {branch.key === JSON.stringify(["group", "ungrouped"])
                    ? tr("未分组")
                    : branch.label}
                </Text>
                <Text
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={{
                    maxWidth: "30%",
                    color: colors.foregroundMuted,
                    fontSize: navMetrics.font.meta,
                  }}
                >
                  {meta}
                </Text>
                {summary.map(({ state, n }) => (
                  <StateMark key={state} state={state} color={stateColor(state)} label={n} />
                ))}
              </NavButton>
            );
            return (
              <View
                key={branch.key}
                ref={pinned ? pinRoot : undefined}
                testID={branch.shortcut ? "pin-row-" + branch.key : "nav-branch-" + branch.key}
                style={{
                  gap: 2,
                  ...(branch.shortcut ? indentStyle : null),
                  ...(pinned
                    ? {
                        paddingBottom: navMetrics.space.sm,
                        marginBottom: navMetrics.space.xs,
                        borderBottomWidth: 1,
                        borderBottomColor: colors.border,
                      }
                    : null),
                }}
              >
                {projectBranch ? projectLine(projectBranch, header) : header}
                {!isCollapsed
                  ? visibleIds.map((id) => {
                      const shortcut = pinned ? projectBranches.byKey.get(id) : undefined;
                      if (shortcut) return renderBranch({ ...shortcut, shortcut: true });
                      const pin = pinned ? workspaceLookup.get(id) : undefined;
                      const projectId = pin ? JSON.stringify([pin.serverId, pin.projectId]) : id;
                      const project = projectLookup.get(projectId);
                      if (!project) return null;
                      const instance = project.instances[0];
                      const host = instance ? hostMap.get(instance.serverId) : undefined;
                      const hostLabel = host?.label || instance?.serverId || "";
                      const workspaces = pin ? [pin] : (workspacesByProject.get(project.id) ?? []);
                      const pinKey = pin && workspaceKey(pin.serverId, pin.id);

                      if (workspaces.length === 0) {
                        const enabled =
                          host?.status === "online" &&
                          Boolean(instance) &&
                          snapshot.coverage[instance!.serverId] === "ready" &&
                          projectById.has(
                            JSON.stringify([instance!.serverId, instance!.projectId]),
                          );
                        const emptyBranch = projectBranches.byId.get(project.id);
                        const emptyTarget = emptyBranch ? projectTarget(emptyBranch) : undefined;
                        const row = (
                          <NavButton
                            palette={palette}
                            accessibilityRole="button"
                            accessibilityLabel={`${project.name} · ${hostLabel} · ${tr("暂无工作区")}`}
                            accessibilityHint={
                              emptyTarget ? tr("右键或长按打开操作菜单") : undefined
                            }
                            disabled={!enabled}
                            onPress={() => openEmptyProject(project)}
                            {...(emptyTarget ? webContextMenu(emptyTarget) : {})}
                            onLongPress={
                              emptyTarget
                                ? (event) => openLongPressMenu(event, emptyTarget)
                                : undefined
                            }
                            delayLongPress={450}
                            style={{
                              flex: 1,
                              minHeight: navMetrics.height.row,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: navMetrics.space.sm,
                              paddingLeft: navMetrics.space.md,
                              paddingRight: navMetrics.space.sm,
                              opacity: enabled ? 1 : 0.5,
                            }}
                          >
                            <StatusDot color={colors.foregroundMuted} hollow faint />
                            <Text
                              numberOfLines={1}
                              style={{
                                flex: 1,
                                color: colors.foreground,
                                fontSize: navMetrics.font.body,
                              }}
                            >
                              {projectMode ? hostLabel : project.name + " · " + hostLabel}
                              <Text style={{ color: colors.foregroundMuted }}>
                                {" · " + tr("暂无工作区")}
                              </Text>
                            </Text>
                          </NavButton>
                        );
                        return (
                          <View
                            key={JSON.stringify([branch.key, project.id])}
                            style={{
                              ...indentStyle,
                              flexDirection: "row",
                              alignItems: "center",
                            }}
                          >
                            {!projectMode && !branch.workspacesOnly && emptyBranch
                              ? projectLine(emptyBranch, row)
                              : row}
                          </View>
                        );
                      }

                      return (
                        <View
                          key={pinKey ?? JSON.stringify([branch.key, project.id])}
                          testID={pinKey ? "pin-row-" + pinKey : undefined}
                          style={{ ...indentStyle, gap: 2 }}
                        >
                          {!projectMode && !branch.workspacesOnly ? projectLabel(project) : null}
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
                            const workspaceTarget: NavigationMenuTarget = {
                              kind: "workspace",
                              hostId: ws.serverId,
                              workspaceId: ws.id,
                              name: ws.name,
                              cwd: ws.cwd,
                              enabled,
                              anchor: { x: 0, y: 0 },
                            };
                            const rowKey = JSON.stringify([foldKey, wsKey]);
                            const expanded =
                              revealAgents.has(wsKey) || expandedWorkspaces.has(wsKey);
                            const wsExpanded =
                              filtering && resultToggles.has(wsKey) ? !expanded : expanded;

                            return (
                              <View
                                key={wsKey}
                                ref={isActive || !active.workspace ? rowRef(rowKey) : undefined}
                                style={{ gap: 2 }}
                              >
                                <WorkspaceLine
                                  name={ws.name}
                                  active={isActive}
                                  enabled={enabled}
                                  muted={colors.foregroundMuted}
                                  pinned={isPinned(wsKey)}
                                  status={
                                    host?.status === "online" &&
                                    !readyHosts.has(ws.serverId) &&
                                    !topState
                                      ? status
                                      : undefined
                                  }
                                  onTogglePin={
                                    model.editable
                                      ? () => setPinned(wsKey, !isPinned(wsKey))
                                      : undefined
                                  }
                                  onArchive={(anchor) =>
                                    setActionMenu({
                                      ...workspaceTarget,
                                      anchor,
                                      confirmArchive: true,
                                    })
                                  }
                                  onOpenMenu={(anchor) =>
                                    setActionMenu({ ...workspaceTarget, anchor })
                                  }
                                  palette={palette}
                                >
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={`${ws.name}${hint ? ` (${hint})` : ""} · ${hostLabel}`}
                                    accessibilityState={{ selected: isActive }}
                                    accessibilityHint={tr("右键或长按打开操作菜单")}
                                    disabled={!enabled}
                                    onPress={() => openWorkspaceRow(ws)}
                                    {...webContextMenu(workspaceTarget)}
                                    onLongPress={(event) =>
                                      openLongPressMenu(event, workspaceTarget)
                                    }
                                    delayLongPress={450}
                                    style={{
                                      flex: 1,
                                      minHeight: navMetrics.height.row,
                                      flexDirection: "row",
                                      alignItems: "center",
                                      gap: navMetrics.space.sm,
                                      paddingLeft: navMetrics.space.md,
                                      paddingRight: navMetrics.space.xs,
                                      borderRadius: navMetrics.radius.row,
                                      opacity: enabled ? 1 : 0.5,
                                    }}
                                  >
                                    <StatusDot
                                      color={
                                        topState && topState !== "idle"
                                          ? stateColor(topState)
                                          : colors.foregroundMuted
                                      }
                                      hollow={topState === "idle" || host?.status !== "online"}
                                      faint={!topState}
                                    />
                                    <Text
                                      numberOfLines={1}
                                      style={{
                                        flex: 1,
                                        color: isActive ? palette.blue : colors.foreground,
                                        fontSize: navMetrics.font.body,
                                        fontWeight: isActive ? "600" : "400",
                                      }}
                                    >
                                      {ws.name}
                                      <Text
                                        style={{
                                          color: colors.foregroundMuted,
                                          fontWeight: "400",
                                        }}
                                      >
                                        {" · "}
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
                                          ? setResultToggles((prev) => toggleKey(prev, wsKey))
                                          : setExpandedWorkspaces((prev) => toggleKey(prev, wsKey))
                                      }
                                      style={{
                                        minHeight: navMetrics.height.action,
                                        justifyContent: "center",
                                        paddingLeft: 6,
                                        paddingRight: navMetrics.space.xs,
                                        flexDirection: "row",
                                        alignItems: "center",
                                        gap: navMetrics.space.xs,
                                      }}
                                    >
                                      {topState === "idle" ? (
                                        <View
                                          style={{
                                            flexDirection: "row",
                                            alignItems: "center",
                                            gap: 3,
                                          }}
                                        >
                                          <Icon
                                            name="MessageSquare"
                                            size={12}
                                            color={colors.foregroundMuted}
                                          />
                                          <Text
                                            style={{
                                              color: stateColor(topState),
                                              fontSize: navMetrics.font.meta,
                                            }}
                                          >
                                            {n}
                                          </Text>
                                        </View>
                                      ) : (
                                        <StateMark
                                          state={topState}
                                          color={stateColor(topState)}
                                          weight="500"
                                          label={
                                            tr(stateLabels[topState]) +
                                            (n > 1 ? " " + n : "") +
                                            (others ? " +" + others : "")
                                          }
                                        />
                                      )}
                                      <Icon
                                        name={wsExpanded ? "ChevronDown" : "ChevronRight"}
                                        color={colors.foregroundMuted}
                                        size={12}
                                      />
                                    </NavButton>
                                  ) : null}
                                </WorkspaceLine>

                                {wsExpanded
                                  ? wsAgents.map((agent) => {
                                      const agentEnabled =
                                        host?.status === "online" &&
                                        snapshot.coverage[ws.serverId] === "ready" &&
                                        agentById.has(JSON.stringify([agent.hostId, agent.id]));
                                      const sessionTarget: NavigationMenuTarget = {
                                        kind: "session",
                                        hostId: agent.hostId,
                                        workspaceId: agent.workspaceId,
                                        agentId: agent.id,
                                        title: agent.title,
                                        state: agent.state,
                                        enabled: agentEnabled,
                                        busy: agent.busy,
                                        anchor: { x: 0, y: 0 },
                                      };
                                      const sessionActive =
                                        active.agent?.hostId === agent.hostId &&
                                        active.agent.id === agent.id;
                                      const sessionLabel = agent.title || agent.id;
                                      return (
                                        <SessionLine
                                          key={JSON.stringify([agent.hostId, agent.id])}
                                          label={sessionLabel}
                                          active={sessionActive}
                                          enabled={agentEnabled}
                                          palette={palette}
                                          muted={colors.foregroundMuted}
                                          onOpenMenu={(anchor) =>
                                            setActionMenu({ ...sessionTarget, anchor })
                                          }
                                        >
                                          <NavButton
                                            palette={palette}
                                            accessibilityState={{
                                              selected: sessionActive,
                                            }}
                                            accessibilityRole="button"
                                            accessibilityLabel={`${sessionLabel} · ${hostLabel} · ${project.name} · ${ws.name}`}
                                            accessibilityHint={tr("右键或长按打开操作菜单")}
                                            disabled={!agentEnabled}
                                            onPress={() => openAgentRow(agent)}
                                            {...webContextMenu(sessionTarget)}
                                            onLongPress={(event) =>
                                              openLongPressMenu(event, sessionTarget)
                                            }
                                            delayLongPress={450}
                                            style={{
                                              flex: 1,
                                              minHeight: navMetrics.height.session,
                                              flexDirection: "row",
                                              alignItems: "center",
                                              gap: 6,
                                              paddingHorizontal: navMetrics.space.sm,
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
                                                color: sessionActive
                                                  ? palette.blue
                                                  : colors.foreground,
                                                fontSize: navMetrics.font.meta,
                                                fontWeight: sessionActive ? "600" : "400",
                                              }}
                                            >
                                              {sessionLabel}
                                            </Text>
                                            {agent.state !== "idle" && (
                                              <StateMark
                                                state={agent.state}
                                                color={stateColor(agent.state)}
                                                label={tr(stateLabels[agent.state])}
                                              />
                                            )}
                                          </NavButton>
                                        </SessionLine>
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
        {!filtering && hiddenEntries.length > 0 ? (
          <View
            testID="nav-hidden-projects"
            style={{
              gap: 2,
              marginTop: navMetrics.space.sm,
            }}
          >
            <NavButton
              palette={palette}
              accessibilityRole="button"
              accessibilityLabel={tr("已隐藏的项目（{0}）", { "0": hiddenEntries.length })}
              accessibilityState={{ expanded: showHidden }}
              onPress={() => setShowHidden((value) => !value)}
              style={{
                minHeight: navMetrics.height.header,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingLeft: 5,
                paddingRight: navMetrics.space.sm,
              }}
            >
              <Icon
                name={showHidden ? "ChevronDown" : "ChevronRight"}
                color={colors.foregroundMuted}
                size={14}
              />
              <Icon name="EyeOff" size={16} color={colors.foregroundMuted} />
              <Text
                style={{ flex: 1, color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}
              >
                {tr("已隐藏的项目（{0}）", { "0": hiddenEntries.length })}
              </Text>
            </NavButton>
            {showHidden
              ? hiddenEntries.map((entry) => {
                  const label = entry.label ?? tr("暂不可用的项目");
                  return (
                    <View
                      key={entry.key}
                      style={{
                        ...indentStyle,
                        minHeight: navMetrics.height.header,
                        paddingLeft: navMetrics.space.md,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={{
                          flex: 1,
                          color: entry.label ? colors.foreground : colors.foregroundMuted,
                          fontSize: navMetrics.font.meta,
                        }}
                      >
                        {label}
                      </Text>
                      <NavButton
                        palette={palette}
                        accessibilityRole="button"
                        accessibilityLabel={tr(entry.label ? "恢复显示：{0}" : "清除记录：{0}", {
                          "0": label,
                        })}
                        disabled={!model.editable}
                        onPress={() => restoreHidden(entry.aliases)}
                        style={{
                          minHeight: navMetrics.height.action - 4,
                          justifyContent: "center",
                          paddingHorizontal: navMetrics.space.sm,
                        }}
                      >
                        <Text
                          style={{
                            color: palette.blue,
                            fontSize: navMetrics.font.meta,
                            fontWeight: "500",
                            opacity: model.editable ? 1 : 0.45,
                          }}
                        >
                          {tr(entry.label ? "恢复" : "清除")}
                        </Text>
                      </NavButton>
                    </View>
                  );
                })
              : null}
            {hiddenError ? (
              <Text
                accessibilityRole="alert"
                style={{
                  color: palette.error,
                  fontSize: navMetrics.font.meta,
                  paddingHorizontal: navMetrics.space.xs,
                }}
              >
                {tr("恢复项目失败，请稍后重试。")}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <NavigationActionMenu
        target={actionMenu}
        setPinned={setPinned}
        theme={theme}
        model={model}
        client={client}
        onClose={() => setActionMenu(null)}
        onGroupDeleted={(groupId) => {
          if (filters.groupId === groupId) setFilters({ ...filters, groupId: null });
        }}
      />

      {/* 底部快捷入口：管理分组 & 知行空间 */}
      <View
        style={{
          flexDirection: "row",
          gap: navMetrics.space.xs,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          paddingTop: navMetrics.space.sm,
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
            minHeight: navMetrics.height.control,
            justifyContent: "center",
            alignItems: "center",
            flexDirection: "row",
            gap: 6,
            backgroundColor: colors.surface1,
          }}
        >
          <Icon name="Layers" size={14} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}>
            {tr("管理分组")}
          </Text>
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
            minHeight: navMetrics.height.control,
            justifyContent: "center",
            alignItems: "center",
            flexDirection: "row",
            gap: 6,
            backgroundColor: colors.surface1,
          }}
        >
          <Icon name="Brain" size={14} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}>
            {tr("知行空间")}
          </Text>
        </NavButton>
      </View>
    </View>
  );
}
