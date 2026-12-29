import { useState } from "react";
import {
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
  type PressableProps,
  type ViewStyle,
} from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, ProviderIcon, Shortcut } from "@getpaseo/plugin/client/ui";
import { tr } from "../i18n";
import type { Mode } from "./navigation";
import type { Filters } from "./navigation-search";
import type { LiveState } from "./agent-state";
import type { NavigationOptions, SortKey } from "./navigation-sort";
import {
  NavigationDropdown,
  type DropdownAnchor,
  type DropdownSection,
} from "./navigation-dropdown";

/** 聚焦侧栏搜索框的插件动作 id（默认快捷键 Mod+Shift+S，可在 Paseo 设置 → 快捷键中修改）。 */
export const FOCUS_SEARCH_ACTION = "focus-search";

export interface NavigationControlsProps {
  theme: PluginSurfaceProps["theme"];
  totalProjects: number;
  resultCount?: number;
  syncing: boolean;
  filters: Filters;
  options: NavigationOptions;
  counts: Record<LiveState, number>;
  hosts: ReadonlyArray<{ id: string; label: string; online: boolean }>;
  groups: ReadonlyArray<{ id: string; label: string }>;
  providers: readonly string[];
  hasActiveTarget: boolean;
  allCollapsed: boolean;
  liveStripVisible: boolean;
  liveStripCount: number;
  onToggleLiveStrip(): void;
  searchInputRef?: React.RefObject<TextInput | null>;
  onHistory?(): void;
  onResetAll(): void;
  onManageGroups: NonNullable<PressableProps["onPress"]>;
  onLocateActive(): void;
  onChangeFilters(next: Filters): void;
  onClearFiltersKeepMode(): void;
  onChangeOptions(next: NavigationOptions): void;
  onToggleAll(): void;
  onSortBranches?(): void;
}

export const MODES: ReadonlyArray<{ id: Mode; label: string }> = [
  { id: "project", label: "项目" },
  { id: "host", label: "Host" },
  { id: "name", label: "名称" },
  { id: "group", label: "分组" },
];

/** 筛选菜单中的状态顺序。 */
const FILTER_STATES: readonly LiveState[] = [
  "permission",
  "running",
  "error",
  "starting",
  "finished",
  "idle",
];

export const stateLabels: Record<LiveState, string> = {
  permission: "待确认",
  running: "运行中",
  error: "异常",
  idle: "空闲",
  starting: "启动中",
  finished: "已完成",
};
/** 状态图标：界面上统一用图标表达状态。 */
const stateIcons: Record<LiveState, string> = {
  permission: "Diamond",
  running: "Play",
  error: "CircleAlert",
  idle: "Circle",
  starting: "LoaderCircle",
  finished: "CircleCheck",
};

/**
 * 新版侧栏统一视觉规范（以 README 导航示意图为基准）：4px 栅格，圆角分行/容器两级，
 * 字号分标题/正文/辅助三级，辅助信息不小于 12px；层级用缩进加细引导线表达（项目 → 工作区 → 会话）。
 */
export const navMetrics = {
  space: { xs: 4, sm: 8, md: 12 },
  radius: { row: 6, box: 8, pill: 12 },
  height: { control: 32, header: 32, row: 32, session: 30, action: 28, chip: 24 },
  font: { title: 15, body: 13, meta: 12 },
  /** 子级缩进：等于标题左内边距 + 折叠箭头宽度，使子行状态点与标题文字对齐。 */
  indent: 16,
  /** 会话行相对 workspace 行的缩进，使会话图标与 workspace 名称对齐。 */
  sessionIndent: 20,
} as const;

export function navigationPalette(surface: string) {
  const hex = surface.match(/^#([a-f0-9]{3,8})$/i)?.[1];
  const rgb = hex
    ? (hex.length <= 4 ? [...hex].map((c) => c + c) : hex.match(/../g)!).map((c) => parseInt(c, 16))
    : surface.match(/[0-9.]+/g)?.map(Number);
  const dark = rgb && rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 < 145;
  const blue = dark ? "#90bbff" : "#245cb6";
  return {
    blue,
    selected: dark ? "#21334c" : "#e5eeff",
    hover: dark ? "#292d38" : "#e9ecf3",
    selectedHover: dark ? "#2a4363" : "#d6e6ff",
    guide: dark ? "#343844" : "#dfe3eb",
    permission: dark ? "#ffc363" : "#956003",
    running: blue,
    error: dark ? "#ff908b" : "#ba3740",
  };
}

export const hoverTransition =
  Platform.OS === "web"
    ? {
        transitionProperty: "background-color",
        transitionDuration: "110ms",
        transitionTimingFunction: "ease-out",
      }
    : {};

type Palette = ReturnType<typeof navigationPalette>;

// React Native Web adds hovered to the native press state.
export function interactionStyle(
  state: { pressed: boolean; hovered?: boolean },
  hoverColor: string,
  disabled?: boolean | null,
) {
  if (disabled) return;
  if (state.pressed) return { backgroundColor: hoverColor, opacity: 0.78 };
  if (state.hovered) return { backgroundColor: hoverColor };
}

export function NavButton({
  palette,
  style,
  hoverColor,
  ...props
}: Omit<PressableProps, "style"> & {
  palette: Palette;
  style?: ViewStyle;
  hoverColor?: string;
  ref?: React.Ref<View>;
}) {
  const hover =
    hoverColor ?? (props.accessibilityState?.selected ? palette.selectedHover : palette.hover);
  return (
    <Pressable
      {...props}
      style={(state) => [
        { borderRadius: navMetrics.radius.row, ...hoverTransition },
        style,
        interactionStyle(state, hover, props.disabled),
      ]}
    />
  );
}

/** 状态标记：图标 + 文本（文本可省略），用于分区摘要、工作区与会话状态。 */
export function StateMark({
  state,
  color,
  label,
  weight = "400",
}: {
  state: LiveState;
  color: string;
  label?: string | number;
  weight?: "400" | "500" | "600";
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 1 }}>
      <Icon name={stateIcons[state]} size={12} color={color} />
      {label !== undefined && label !== "" ? (
        <Text
          numberOfLines={1}
          style={{ color, fontSize: navMetrics.font.meta, fontWeight: weight, flexShrink: 1 }}
        >
          {label}
        </Text>
      ) : null}
    </View>
  );
}

export function hasActiveFilters(filters: Filters): boolean {
  return Boolean(
    filters.text.trim() ||
    filters.unreadOnly ||
    filters.hosts.length > 0 ||
    filters.groupId !== null ||
    filters.connection !== "all" ||
    filters.states.length > 0 ||
    filters.providers.length > 0,
  );
}

/** Provider 标识的展示名：首字母大写，其余保持原样。 */
export function providerLabel(provider: string) {
  return provider ? provider[0]!.toUpperCase() + provider.slice(1) : provider;
}

function toggleIn<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];
}

const SORT_LABELS: Record<"workspace" | "session", Record<SortKey, string>> = {
  workspace: {
    "recent-desc": "最近活动（新→旧）",
    "recent-asc": "最近活动（旧→新）",
    "name-asc": "名称 A→Z",
    "name-desc": "名称 Z→A",
  },
  session: {
    "recent-desc": "最近输入（新→旧）",
    "recent-asc": "最近输入（旧→新）",
    "name-asc": "标题 A→Z",
    "name-desc": "标题 Z→A",
  },
};

function pressAnchor(event: unknown): DropdownAnchor {
  const source = (event ?? {}) as {
    nativeEvent?: { pageX?: number; pageY?: number };
    pageX?: number;
    pageY?: number;
    clientX?: number;
    clientY?: number;
  };
  const pointer = source.nativeEvent ?? source;
  const x = Number(pointer.pageX ?? source.clientX ?? 0) || 0;
  const y = Number(pointer.pageY ?? source.clientY ?? 0) || 0;
  return x || y ? { x, y } : { x: 320, y: 96 };
}

type HeaderColors = PluginSurfaceProps["theme"]["colors"];

export function headerButtonStyle(colors: HeaderColors): ViewStyle {
  return {
    width: navMetrics.height.control,
    height: navMetrics.height.control - 2,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.surface1,
  };
}

export function SidebarHeader({
  colors,
  title,
  count,
  label,
  onPress,
  children,
}: {
  colors: HeaderColors;
  title: string;
  count?: number;
  label?: string;
  onPress?: () => void;
  children: React.ReactNode;
}) {
  const style: ViewStyle = {
    flex: 1,
    minHeight: navMetrics.height.control,
    justifyContent: "flex-start",
    paddingHorizontal: navMetrics.space.xs,
    flexDirection: "row",
    alignItems: "center",
    gap: navMetrics.space.sm,
  };
  const content = (
    <>
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          color: colors.foreground,
          fontWeight: "600",
          fontSize: navMetrics.font.title,
        }}
      >
        {title}
      </Text>
      {count !== undefined && (
        <View
          style={{
            minWidth: 22,
            alignItems: "center",
            backgroundColor: colors.surface2,
            borderRadius: navMetrics.radius.row,
            paddingHorizontal: 6,
            paddingVertical: 1,
          }}
        >
          <Text
            style={{
              color: colors.foregroundMuted,
              fontSize: navMetrics.font.meta,
              fontWeight: "600",
            }}
          >
            {count}
          </Text>
        </View>
      )}
    </>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: navMetrics.space.xs }}>
      {onPress ? (
        <NavButton
          palette={navigationPalette(colors.surface0)}
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onPress}
          style={style}
        >
          {content}
        </NavButton>
      ) : (
        <View style={style}>{content}</View>
      )}
      {children}
    </View>
  );
}

export function NavigationControls({
  theme,
  totalProjects,
  resultCount,
  syncing,
  filters,
  options,
  counts,
  hosts,
  groups,
  providers,
  hasActiveTarget,
  allCollapsed,
  liveStripVisible,
  liveStripCount,
  onToggleLiveStrip,
  searchInputRef,
  onHistory,
  onResetAll,
  onManageGroups,
  onLocateActive,
  onChangeFilters,
  onClearFiltersKeepMode,
  onChangeOptions,
  onToggleAll,
  onSortBranches,
}: NavigationControlsProps) {
  const colors = theme.colors;
  const palette = navigationPalette(colors.surface0);
  const [menu, setMenu] = useState<{ kind: "filter" | "sort"; anchor: DropdownAnchor } | null>(
    null,
  );
  const [focused, setFocused] = useState(false);

  const filtered = hasActiveFilters(filters);
  const structural = hasActiveFilters({ ...filters, text: "" });
  const conditions = [
    filters.unreadOnly && tr("仅未读"),
    ...filters.states.map((state) => (state === "none" ? tr("无 Agent") : tr(stateLabels[state]))),
    ...filters.providers.map(providerLabel),
    ...hosts.filter((h) => filters.hosts.includes(h.id)).map((h) => h.label),
    groups.find((g) => g.id === filters.groupId)?.label,
    filters.connection !== "all" && tr(filters.connection === "online" ? "仅在线" : "仅离线"),
  ]
    .filter(Boolean)
    .join(" · ");
  const allLabel = syncing
    ? tr("已发现 {0} 项目 · 同步中", { "0": totalProjects })
    : tr("全部项目 {0}", { "0": totalProjects });

  const filterSections: DropdownSection[] = [
    {
      key: "state",
      title: tr("状态"),
      items: [
        ...FILTER_STATES.map((state) => ({
          key: state,
          label: tr(stateLabels[state]),
          meta: counts[state] || undefined,
          selected: filters.states.includes(state),
          icon: <StateMark state={state} color={stateColor(state, palette, colors)} />,
          onPress: () => onChangeFilters({ ...filters, states: toggleIn(filters.states, state) }),
        })),
        {
          key: "none",
          label: tr("无 Agent"),
          selected: filters.states.includes("none"),
          onPress: () =>
            onChangeFilters({ ...filters, states: toggleIn(filters.states, "none" as const) }),
        },
      ],
    },
    ...(providers.length
      ? [
          {
            key: "provider",
            title: "Provider",
            items: providers.map((provider) => ({
              key: provider,
              label: providerLabel(provider),
              selected: filters.providers.includes(provider),
              icon: <ProviderIcon provider={provider} size={14} color={colors.foregroundMuted} />,
              onPress: () =>
                onChangeFilters({ ...filters, providers: toggleIn(filters.providers, provider) }),
            })),
          },
        ]
      : []),
    ...(hosts.length
      ? [
          {
            key: "host",
            title: "Host",
            items: hosts.map((host) => ({
              key: host.id,
              label: host.label + (host.online ? "" : ` (${tr("离线")})`),
              selected: filters.hosts.includes(host.id),
              onPress: () =>
                onChangeFilters({ ...filters, hosts: toggleIn(filters.hosts, host.id) }),
            })),
          },
        ]
      : []),
    ...(groups.length
      ? [
          {
            key: "group",
            title: tr("分组"),
            items: groups.map((group) => ({
              key: group.id,
              label: group.label,
              selected: filters.groupId === group.id,
              onPress: () =>
                onChangeFilters({
                  ...filters,
                  groupId: filters.groupId === group.id ? null : group.id,
                }),
            })),
          },
        ]
      : []),
    {
      key: "connection",
      title: tr("在线"),
      items: (["all", "online", "offline"] as const).map((connection) => ({
        key: connection,
        label: tr(
          connection === "all" ? "全部连接" : connection === "online" ? "仅在线" : "仅离线",
        ),
        selected: filters.connection === connection,
        onPress: () => onChangeFilters({ ...filters, connection }),
      })),
    },
  ];

  const sortSection = (scope: "workspace" | "session"): DropdownSection => ({
    key: scope,
    title: tr(scope === "workspace" ? "工作区排序" : "会话排序"),
    items: (Object.keys(SORT_LABELS[scope]) as SortKey[]).map((key) => ({
      key,
      label: tr(SORT_LABELS[scope][key]),
      selected: (scope === "workspace" ? options.workspaceSort : options.sessionSort) === key,
      onPress: () =>
        onChangeOptions(
          scope === "workspace"
            ? { ...options, workspaceSort: key }
            : { ...options, sessionSort: key },
        ),
    })),
  });
  const sortSections: DropdownSection[] = [
    ...(onSortBranches
      ? [
          {
            key: "manual-order",
            items: [
              {
                key: "sort-branches",
                label: tr(options.mode === "host" ? "排序 Host" : "排序项目"),
                onPress: () => {
                  setMenu(null);
                  onSortBranches();
                },
              },
            ],
          },
        ]
      : []),

    sortSection("workspace"),
    sortSection("session"),
    {
      key: "archived",
      items: [
        {
          key: "include-archived",
          label: tr("搜索包含已归档"),
          selected: options.includeArchived,
          onPress: () => onChangeOptions({ ...options, includeArchived: !options.includeArchived }),
        },
      ],
    },
  ];

  const iconButton = (
    label: string,
    icon: string,
    onPress: (event: unknown) => void,
    extra?: { active?: boolean; dot?: boolean; expanded?: boolean },
  ) => (
    <NavButton
      palette={palette}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={extra?.expanded === undefined ? undefined : { expanded: extra.expanded }}
      onPress={onPress}
      style={{
        width: navMetrics.height.action,
        height: navMetrics.height.action - 2,
        justifyContent: "center",
        alignItems: "center",
        backgroundColor: extra?.active ? palette.selected : "transparent",
      }}
    >
      <Icon name={icon} size={15} color={extra?.active ? palette.blue : colors.foregroundMuted} />
      {extra?.dot ? (
        <View
          style={{
            position: "absolute",
            top: 4,
            right: 4,
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: palette.blue,
          }}
        />
      ) : null}
    </NavButton>
  );

  return (
    <View style={{ gap: navMetrics.space.sm }}>
      {/* 顶部栏：全部项目 N + 未读筛选 + 实时状态开关 + 管理分组 + 定位当前 */}
      <SidebarHeader
        colors={colors}
        title={syncing ? allLabel : tr("全部项目")}
        count={syncing ? undefined : totalProjects}
        label={allLabel}
        onPress={onResetAll}
      >
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr(filters.unreadOnly ? "显示全部会话" : "仅显示未读会话")}
          accessibilityState={{ selected: filters.unreadOnly }}
          onPress={() => onChangeFilters({ ...filters, unreadOnly: !filters.unreadOnly })}
          style={{
            ...headerButtonStyle(colors),
            backgroundColor: filters.unreadOnly ? palette.selected : colors.surface1,
          }}
        >
          <Icon
            name="Mail"
            size={16}
            color={filters.unreadOnly ? palette.blue : colors.foregroundMuted}
          />
        </NavButton>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr(liveStripVisible ? "隐藏实时状态" : "显示实时状态")}
          accessibilityState={{ expanded: liveStripVisible }}
          onPress={onToggleLiveStrip}
          style={{
            ...headerButtonStyle(colors),
            backgroundColor: liveStripVisible ? palette.selected : colors.surface1,
          }}
        >
          <Icon
            name="Activity"
            size={16}
            color={liveStripVisible ? palette.blue : colors.foregroundMuted}
          />
          {!liveStripVisible && liveStripCount > 0 ? (
            <View
              style={{
                position: "absolute",
                top: 4,
                right: 4,
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: palette.blue,
              }}
            />
          ) : null}
        </NavButton>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("管理分组")}
          onPress={onManageGroups}
          style={{
            ...headerButtonStyle(colors),
          }}
        >
          <Icon name="Layers" size={16} color={colors.foregroundMuted} />
        </NavButton>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("定位当前")}
          disabled={!hasActiveTarget}
          onPress={onLocateActive}
          style={{
            ...headerButtonStyle(colors),
            opacity: hasActiveTarget ? 1 : 0.45,
          }}
        >
          <Icon name="LocateFixed" size={16} color={colors.foregroundMuted} />
        </NavButton>
      </SidebarHeader>

      {/* 搜索栏：输入框 + 快捷键提示 + 全部折叠 / 筛选 / 排序（工作区、会话排序与搜索包含已归档） */}
      <View
        style={{
          height: navMetrics.height.control + 4,
          flexDirection: "row",
          alignItems: "center",
          gap: navMetrics.space.xs,
          backgroundColor: colors.surface1,
          borderWidth: 1,
          borderColor: focused ? palette.blue + "99" : colors.border,
          borderRadius: navMetrics.radius.pill + 6,
          paddingLeft: 12,
          paddingRight: 4,
        }}
      >
        {onHistory ? (
          iconButton(tr("搜索历史正文"), "FileSearch", onHistory)
        ) : (
          <Icon name="Search" size={15} color={colors.foregroundMuted} />
        )}
        <TextInput
          ref={searchInputRef}
          accessibilityLabel={tr("搜索项目、工作区或会话")}
          value={filters.text}
          onChangeText={(text) => onChangeFilters({ ...filters, text })}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={tr("搜索项目、Host、分支或会话")}
          placeholderTextColor={colors.foregroundMuted}
          style={{
            flex: 1,
            alignSelf: "stretch",
            minWidth: 0,
            color: colors.foreground,
            fontSize: navMetrics.font.body,
          }}
        />
        {!filters.text && !focused ? <Shortcut action={FOCUS_SEARCH_ACTION} /> : null}
        <View
          style={{ width: 1, height: 16, backgroundColor: colors.border, marginHorizontal: 2 }}
        />
        {iconButton(
          tr(allCollapsed ? "全部展开" : "全部折叠"),
          allCollapsed ? "ChevronsUpDown" : "ChevronsDownUp",
          onToggleAll,
        )}
        {iconButton(
          tr("筛选"),
          "Filter",
          (event) => setMenu({ kind: "filter", anchor: pressAnchor(event) }),
          {
            active: menu?.kind === "filter",
            dot: structural,
            expanded: menu?.kind === "filter",
          },
        )}
        {iconButton(
          tr("排序与视图"),
          "ArrowUpDown",
          (event) => setMenu({ kind: "sort", anchor: pressAnchor(event) }),
          { active: menu?.kind === "sort", expanded: menu?.kind === "sort" },
        )}
      </View>

      {/* 四种浏览方式：项目 / Host / 名称 / 分组页签，常驻显示 */}
      <View
        accessibilityLabel={tr("浏览方式")}
        style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: colors.border }}
      >
        {MODES.map((entry) => {
          const selected = options.mode === entry.id;
          return (
            <NavButton
              palette={palette}
              key={entry.id}
              accessibilityRole="button"
              accessibilityLabel={tr(entry.label)}
              accessibilityState={{ selected }}
              hoverColor={palette.hover}
              onPress={() => {
                if (!selected) onChangeOptions({ ...options, mode: entry.id });
              }}
              style={{
                flex: 1,
                minWidth: 0,
                alignItems: "flex-start",
                paddingLeft: navMetrics.space.sm,
                paddingTop: 7,
                marginBottom: -1,
                borderBottomLeftRadius: 0,
                borderBottomRightRadius: 0,
              }}
            >
              <View style={{ maxWidth: "100%" }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: selected ? colors.foreground : colors.foregroundMuted,
                    fontSize: navMetrics.font.body,
                    fontWeight: selected ? "600" : "400",
                  }}
                >
                  {tr(entry.label)}
                </Text>
                <View
                  style={{
                    marginTop: 7,
                    height: 2,
                    borderRadius: 1,
                    backgroundColor: selected ? palette.blue : "transparent",
                  }}
                />
              </View>
            </NavButton>
          );
        })}
      </View>

      {/* 已选条件清除条 */}
      {filtered ? (
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            gap: navMetrics.space.sm,
            paddingLeft: navMetrics.space.xs,
          }}
        >
          <Text
            numberOfLines={2}
            style={{ flex: 1, color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}
          >
            {[conditions, resultCount !== undefined && tr("{0} 项结果", { "0": resultCount })]
              .filter(Boolean)
              .join("  ·  ")}
          </Text>
          <NavButton
            palette={palette}
            accessibilityRole="button"
            accessibilityLabel={tr("清除")}
            onPress={onClearFiltersKeepMode}
            style={{
              minHeight: navMetrics.height.action - 4,
              justifyContent: "center",
              paddingHorizontal: navMetrics.space.sm,
            }}
          >
            <Text
              style={{ color: palette.blue, fontSize: navMetrics.font.meta, fontWeight: "500" }}
            >
              {tr("清除")}
            </Text>
          </NavButton>
        </View>
      ) : null}

      <NavigationDropdown
        anchor={menu?.kind === "filter" ? menu.anchor : null}
        title={tr("筛选")}
        theme={theme}
        sections={filterSections}
        onClose={() => setMenu(null)}
        footer={
          <Pressable
            accessibilityRole="menuitem"
            accessibilityLabel={tr("清除筛选")}
            accessibilityState={{ disabled: !structural }}
            disabled={!structural}
            onPress={() => onChangeFilters({ ...clearStructural(filters) })}
            style={{
              minHeight: 30,
              justifyContent: "center",
              paddingHorizontal: 8,
              opacity: structural ? 1 : 0.45,
            }}
          >
            <Text style={{ color: palette.blue, fontSize: 13 }}>{tr("清除筛选")}</Text>
          </Pressable>
        }
      />
      <NavigationDropdown
        anchor={menu?.kind === "sort" ? menu.anchor : null}
        title={tr("排序与视图")}
        theme={theme}
        sections={sortSections}
        onClose={() => setMenu(null)}
      />
    </View>
  );
}

/** 清除筛选条件但保留搜索文字。 */
function clearStructural(filters: Filters): Filters {
  return {
    ...filters,
    unreadOnly: false,
    hosts: [],
    groupId: null,
    connection: "all",
    states: [],
    providers: [],
  };
}

function stateColor(
  state: LiveState,
  palette: Palette,
  colors: PluginSurfaceProps["theme"]["colors"],
) {
  if (state === "permission" || state === "running" || state === "error") return palette[state];
  if (state === "finished") return colors.statusSuccess ?? palette.blue;
  return colors.foregroundMuted;
}
