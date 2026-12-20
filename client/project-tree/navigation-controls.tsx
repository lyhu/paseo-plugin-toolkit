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
import { Icon } from "@getpaseo/plugin/client/ui";
import { tr } from "../i18n";
import type { Mode } from "./navigation";
import type { Filters } from "./navigation-search";
import type { LiveState } from "./agent-state";

export interface NavigationControlsProps {
  theme: PluginSurfaceProps["theme"];
  totalProjects: number;
  resultCount?: number;
  syncing: boolean;
  mode: Mode;
  filters: Filters;
  counts: Record<LiveState, number>;
  hosts: ReadonlyArray<{ id: string; label: string; online: boolean }>;
  groups: ReadonlyArray<{ id: string; label: string }>;
  filterOpen: boolean;
  compactWidth: boolean;
  hasActiveTarget: boolean;
  searchInputRef?: React.RefObject<TextInput | null>;
  onResetAll(): void;
  onLocateActive(): void;
  onSelectMode(mode: Mode): void;
  onChangeFilters(next: Filters): void;
  onClearFiltersKeepMode(): void;
  onToggleFilterOpen(): void;
}

const MODES: ReadonlyArray<{ id: Mode; label: string }> = [
  { id: "project", label: "项目" },
  { id: "host", label: "Host" },
  { id: "name", label: "名称" },
  { id: "group", label: "分组" },
];

const PRIMARY_STATES = ["permission", "running", "error"] as const;
export const stateLabels: Record<LiveState, string> = {
  permission: "待确认",
  running: "运行中",
  error: "异常",
  idle: "空闲",
  starting: "启动中",
  finished: "已完成",
};
const symbols: Record<LiveState, string> = {
  permission: "◇",
  running: "▶",
  error: "!",
  idle: "○",
  starting: "◌",
  finished: "✓",
};
/** 状态图标与 symbols 一一对应，界面上统一用图标表达状态，文字符号只保留给无障碍标签。 */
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
    /** 工作区 diffStat 的新增 / 删除行数颜色。 */
    added: dark ? "#7ee2a0" : "#1f7a3f",
    removed: dark ? "#ff908b" : "#ba3740",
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

export function stateText(state: LiveState) {
  return symbols[state] + " " + tr(stateLabels[state]);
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

/** 筛选面板里的选项片：统一高度、圆角、边框与选中态。 */
function FilterChip({
  palette,
  colors,
  selected,
  label,
  children,
  onPress,
}: {
  palette: Palette;
  colors: PluginSurfaceProps["theme"]["colors"];
  selected: boolean;
  label?: string;
  children?: React.ReactNode;
  onPress(): void;
}) {
  return (
    <NavButton
      palette={palette}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        minHeight: navMetrics.height.chip + 2,
        paddingHorizontal: navMetrics.space.sm + 2,
        borderRadius: navMetrics.radius.pill,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: selected ? palette.blue + "66" : colors.border,
        backgroundColor: selected ? palette.selected : colors.surface0,
      }}
    >
      {children ?? (
        <Text
          numberOfLines={1}
          style={{
            color: selected ? palette.blue : colors.foreground,
            fontSize: navMetrics.font.meta,
            fontWeight: selected ? "600" : "400",
          }}
        >
          {label}
        </Text>
      )}
    </NavButton>
  );
}

export function hasActiveFilters(filters: Filters): boolean {
  return Boolean(
    filters.text.trim() ||
    filters.hosts.length > 0 ||
    filters.groupId !== null ||
    filters.connection !== "all" ||
    filters.state !== null,
  );
}

export function NavigationControls({
  theme,
  totalProjects,
  resultCount,
  syncing,
  mode,
  filters,
  counts,
  hosts,
  groups,
  filterOpen,
  compactWidth,
  hasActiveTarget,
  searchInputRef,
  onResetAll,
  onLocateActive,
  onSelectMode,
  onChangeFilters,
  onClearFiltersKeepMode,
  onToggleFilterOpen,
}: NavigationControlsProps) {
  const colors = theme.colors;
  const palette = navigationPalette(colors.surface0);

  const filtered = hasActiveFilters(filters);
  const conditions = [
    ...hosts.filter((h) => filters.hosts.includes(h.id)).map((h) => h.label),
    groups.find((g) => g.id === filters.groupId)?.label,
    filters.connection !== "all" && tr(filters.connection === "online" ? "仅在线" : "仅离线"),
    filters.state && (filters.state === "none" ? tr("无 Agent") : tr(stateLabels[filters.state])),
  ]
    .filter(Boolean)
    .join(" · ");
  const visibleStates = PRIMARY_STATES.filter(
    (state) => filterOpen || counts[state] > 0 || state === filters.state,
  );
  const allLabel = syncing
    ? tr("已发现 {0} 项目 · 同步中", { "0": totalProjects })
    : tr("全部项目 {0}", { "0": totalProjects });

  return (
    <View style={{ gap: navMetrics.space.sm }}>
      {/* 顶部栏：全部项目 N + 定位当前 */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: navMetrics.space.xs }}>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={allLabel}
          onPress={onResetAll}
          style={{
            flex: 1,
            minHeight: navMetrics.height.control,
            justifyContent: "flex-start",
            paddingHorizontal: navMetrics.space.xs,
            flexDirection: "row",
            alignItems: "center",
            gap: navMetrics.space.sm,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              color: colors.foreground,
              fontWeight: "600",
              fontSize: navMetrics.font.title,
            }}
          >
            {syncing ? allLabel : tr("全部项目")}
          </Text>
          {!syncing && (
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
                {totalProjects}
              </Text>
            </View>
          )}
        </NavButton>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("定位当前")}
          disabled={!hasActiveTarget}
          onPress={onLocateActive}
          style={{
            width: navMetrics.height.control,
            height: navMetrics.height.control - 2,
            justifyContent: "center",
            alignItems: "center",
            backgroundColor: colors.surface1,
            opacity: hasActiveTarget ? 1 : 0.45,
          }}
        >
          <Icon name="LocateFixed" size={16} color={colors.foregroundMuted} />
        </NavButton>
      </View>

      {/* 搜索框 + 筛选 */}
      <View
        style={{
          height: navMetrics.height.control + 2,
          flexDirection: "row",
          alignItems: "center",
          gap: navMetrics.space.sm,
          backgroundColor: colors.surface1,
          borderWidth: 1,
          borderColor: filterOpen ? palette.blue + "66" : colors.border,
          borderRadius: navMetrics.radius.box,
          paddingLeft: 10,
          paddingRight: 3,
        }}
      >
        <Icon name="Search" size={15} color={colors.foregroundMuted} />
        <TextInput
          ref={searchInputRef}
          accessibilityLabel={tr("搜索项目、工作区或会话")}
          value={filters.text}
          onChangeText={(text) => onChangeFilters({ ...filters, text })}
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
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("筛选")}
          accessibilityState={{ expanded: filterOpen, selected: filterOpen }}
          onPress={onToggleFilterOpen}
          style={{
            width: navMetrics.height.action,
            height: navMetrics.height.action - 2,
            justifyContent: "center",
            alignItems: "center",
            backgroundColor: filterOpen ? palette.selected : colors.surface2,
          }}
        >
          <Icon
            name="SlidersHorizontal"
            color={filterOpen ? palette.blue : colors.foregroundMuted}
            size={14}
          />
        </NavButton>
      </View>

      {/* 四种浏览方式 */}
      {compactWidth ? (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("切换浏览方式")}
          onPress={() => {
            const index = MODES.findIndex((m) => m.id === mode);
            onSelectMode(MODES[(index + 1) % MODES.length]!.id);
          }}
          style={{
            minHeight: navMetrics.height.control,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 10,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
          }}
        >
          <Text style={{ color: colors.foreground, fontSize: navMetrics.font.meta }}>
            {tr("浏览方式")}：{tr(MODES.find((m) => m.id === mode)?.label ?? "项目")}
          </Text>
          <Icon name="ChevronsUpDown" size={12} color={colors.foregroundMuted} />
        </NavButton>
      ) : (
        <View
          style={{
            flexDirection: "row",
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
          }}
        >
          {MODES.map((entry) => {
            const selected = mode === entry.id;
            return (
              <NavButton
                palette={palette}
                key={entry.id}
                accessibilityRole="button"
                accessibilityLabel={tr(entry.label)}
                accessibilityState={{ selected }}
                hoverColor={palette.hover}
                onPress={() => onSelectMode(entry.id)}
                style={{
                  flex: 1,
                  alignItems: "flex-start",
                  paddingLeft: navMetrics.space.sm,
                  paddingTop: 7,
                  marginBottom: -1,
                  borderBottomLeftRadius: 0,
                  borderBottomRightRadius: 0,
                }}
              >
                <View>
                  <Text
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
      )}

      {/* 实时状态筛选：待确认 / 运行中 / 异常 */}
      {visibleStates.length > 0 && (
        <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
          {visibleStates.map((state) => {
            const selected = filters.state === state;
            const color = selected || counts[state] ? palette[state] : colors.foregroundMuted;
            const label = tr(stateLabels[state]) + " " + counts[state];
            return (
              <NavButton
                palette={palette}
                key={state}
                hoverColor={palette[state] + (selected ? "38" : "16")}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected }}
                onPress={() => onChangeFilters({ ...filters, state: selected ? null : state })}
                style={{
                  paddingHorizontal: 10,
                  minHeight: navMetrics.height.chip,
                  flexDirection: "row",
                  justifyContent: "center",
                  alignItems: "center",
                  gap: 5,
                  borderRadius: navMetrics.radius.pill,
                  backgroundColor: selected ? color + "26" : colors.surface1,
                  borderWidth: 1,
                  borderColor: selected ? color + "99" : "transparent",
                }}
              >
                <StateMark
                  state={state}
                  color={color}
                  label={tr(stateLabels[state])}
                  weight="500"
                />
                <Text style={{ color, fontWeight: "600", fontSize: navMetrics.font.meta }}>
                  {counts[state]}
                </Text>
              </NavButton>
            );
          })}
        </View>
      )}

      {/* 筛选面板 */}
      {filterOpen ? (
        <View
          style={{
            padding: navMetrics.space.sm,
            borderRadius: navMetrics.radius.box,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            gap: navMetrics.space.sm,
          }}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <FilterChip
              palette={palette}
              colors={colors}
              label={tr("无 Agent")}
              selected={filters.state === "none"}
              onPress={() =>
                onChangeFilters({
                  ...filters,
                  state: filters.state === "none" ? null : "none",
                })
              }
            />
            {(["idle", "starting", "finished"] as const).map((state) => {
              const selected = filters.state === state;
              return (
                <FilterChip
                  key={state}
                  palette={palette}
                  colors={colors}
                  label={tr(stateLabels[state])}
                  selected={selected}
                  onPress={() => onChangeFilters({ ...filters, state: selected ? null : state })}
                >
                  <StateMark
                    state={state}
                    color={selected ? palette.blue : colors.foreground}
                    label={tr(stateLabels[state])}
                    weight={selected ? "600" : "400"}
                  />
                </FilterChip>
              );
            })}
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(["all", "online", "offline"] as const).map((conn) => (
              <FilterChip
                key={conn}
                palette={palette}
                colors={colors}
                label={tr(conn === "all" ? "全部连接" : conn === "online" ? "仅在线" : "仅离线")}
                selected={filters.connection === conn}
                onPress={() => onChangeFilters({ ...filters, connection: conn })}
              />
            ))}
          </View>

          {hosts.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {hosts.map((host) => {
                const selected = filters.hosts.includes(host.id);
                return (
                  <FilterChip
                    key={host.id}
                    palette={palette}
                    colors={colors}
                    label={host.label}
                    selected={selected}
                    onPress={() => {
                      const nextHosts = selected
                        ? filters.hosts.filter((id) => id !== host.id)
                        : [...filters.hosts, host.id];
                      onChangeFilters({ ...filters, hosts: nextHosts });
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        color: selected ? palette.blue : colors.foreground,
                        fontSize: navMetrics.font.meta,
                        fontWeight: selected ? "600" : "400",
                      }}
                    >
                      {host.label}
                      {host.online ? "" : ` (${tr("离线")})`}
                    </Text>
                  </FilterChip>
                );
              })}
            </View>
          ) : null}

          {groups.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {groups.map((group) => {
                const selected = filters.groupId === group.id;
                return (
                  <FilterChip
                    key={group.id}
                    palette={palette}
                    colors={colors}
                    label={group.label}
                    selected={selected}
                    onPress={() =>
                      onChangeFilters({ ...filters, groupId: selected ? null : group.id })
                    }
                  />
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}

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
    </View>
  );
}
