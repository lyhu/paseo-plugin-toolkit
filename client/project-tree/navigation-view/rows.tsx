import { useRef } from "react";
import { Platform, Text, View } from "react-native";
import { useTerminal, type TerminalRef } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { createLiveAgentTracker, LiveState } from "../../ui/sidebar/agent-state";
import { RowAge } from "../../ui/sidebar/row-age";
import { useRowActivity } from "../../ui/sidebar/row-activity";
import { hoverTransition, NavButton, navigationPalette, navMetrics } from "../../ui/sidebar/style";
import { SessionStatusDot, type StatusColors } from "../../ui/sidebar/tree-status";
import { tr } from "../../platform/i18n";
import { eventMenuAnchor } from "../menu-anchor";
import { WorkspacePin, type NavigationMenuAnchor } from "../navigation-actions";
import { EntryColorBorder } from "../../entry-color/EntryColorBorder";
import { useEntryMarkColor } from "../../entry-color/store";

const EMPTY_MARK_KEYS: readonly string[] = [];

/**
 * 仅支持触摸的原生端没有悬停：项目行「+」与「…」在原生端保持常驻，
 * Web / 桌面端与置顶图钉一致，仅在悬停或聚焦时显示。
 */
export const HOVER_ONLY_ACTIONS = Platform.OS === "web";

export type Palette = ReturnType<typeof navigationPalette>;

export interface MenuEventLike {
  preventDefault?(): void;
}

export type LiveAgentTracker = ReturnType<typeof createLiveAgentTracker>;

export type SortTarget =
  | { kind: "groups" | "project" | "host" }
  | { kind: "group-projects"; id: string };

/**
 * 行尾操作按钮（置顶 / 归档 / 更多 / 新建）的统一尺寸：宽度收窄使图标间距紧凑，
 * 高度保持 28px 以维持点击区域。
 */
export const rowActionStyle = {
  width: 22,
  height: navMetrics.height.action,
  alignItems: "center",
  justifyContent: "center",
} as const;

/** 折叠箭头按钮宽度；子级引导线对齐到箭头中心。 */
export const CHEVRON = 18;

/**
 * 子级容器：左侧细引导线对齐上一级折叠箭头中心，子行从引导线右侧开始，
 * 与 README 示意图的三级树视觉保持一致。
 */
export function guideStyle(palette: Palette, inset: number) {
  return {
    marginLeft: inset,
    paddingLeft: navMetrics.space.xs,
    borderLeftWidth: 1,
    borderLeftColor: palette.guide,
    gap: 2,
  } as const;
}

export function indexRefs<T extends { hostId: string; id: string }>(refs: readonly T[]) {
  return new Map(refs.map((ref) => [JSON.stringify([ref.hostId, ref.id]), ref] as const));
}

export function toggleKey(keys: Set<string>, key: string) {
  const next = new Set(keys);
  if (!next.delete(key)) next.add(key);
  return next;
}

export function pinnedFoldKey(branchKey: string) {
  return JSON.stringify(["pinned", branchKey]);
}

export function projectFoldKey(projectId: string) {
  return JSON.stringify(["project-row", projectId]);
}

/** 行尾最后交互时间（如 3m / 3h / 3d）。 */
export function AgeText({ value, color }: { value?: string; color: string }) {
  return <RowAge value={value} color={color} label={(age) => tr("最后交互：{0}", { "0": age })} />;
}

/** 空项目占位行首的弱化空心点。 */
export function StatusDot({ color }: { color: string }) {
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
export function Pill({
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
export function ProjectLine({
  children,
  trailing,
  palette,
  menuOpen,
  markKeys,
}: {
  children: React.ReactNode;
  trailing?: (active: boolean) => React.ReactNode;
  palette: Palette;
  menuOpen?: boolean;
  markKeys?: readonly string[];
}) {
  const row = useRowActivity(menuOpen);
  const markColor = useEntryMarkColor(markKeys ?? EMPTY_MARK_KEYS);
  return (
    <View
      {...row.props}
      style={{
        ...hoverTransition,
        position: "relative",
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
      <EntryColorBorder color={markColor} radius={6} />
    </View>
  );
}

export function WorkspaceLine({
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
  markKeys,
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
  markKeys?: readonly string[];
  children: React.ReactNode;
}) {
  const row = useRowActivity(menuOpen);
  const markColor = useEntryMarkColor(markKeys ?? EMPTY_MARK_KEYS);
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
        position: "relative",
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
      <EntryColorBorder color={markColor} radius={6} />
    </View>
  );
}

export function SessionLine({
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
  markKeys,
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
  markKeys?: readonly string[];
  children: React.ReactNode;
}) {
  const row = useRowActivity(menuOpen);
  const markColor = useEntryMarkColor(markKeys ?? EMPTY_MARK_KEYS);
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
        position: "relative",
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
      <EntryColorBorder color={markColor} radius={6} />
    </View>
  );
}

/**
 * 终端会话行：与 Paseo 标签栏中的终端标签页一一对应，点按后打开该终端标签页。
 * 终端没有 Agent 状态与归档语义，行尾不显示状态点和快捷操作。
 */
export function TerminalSessionLine({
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
