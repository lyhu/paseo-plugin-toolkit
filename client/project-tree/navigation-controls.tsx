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
        { borderRadius: 7, ...hoverTransition },
        style,
        interactionStyle(state, hover, props.disabled),
      ]}
    />
  );
}

export function stateText(state: LiveState) {
  return symbols[state] + " " + tr(stateLabels[state]);
}

export function hasActiveFilters(filters: Filters): boolean {
  return Boolean(
    filters.text.trim() ||
    filters.hosts.length > 0 ||
    filters.groupId !== null ||
    filters.favoritesOnly ||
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
    filters.favoritesOnly && tr("仅收藏"),
    filters.connection !== "all" && tr(filters.connection === "online" ? "仅在线" : "仅离线"),
    filters.state && (filters.state === "none" ? tr("无 Agent") : tr(stateLabels[filters.state])),
  ]
    .filter(Boolean)
    .join(" · ");
  const allLabel = syncing
    ? tr("已发现 {0} 项目 · 同步中", { "0": totalProjects })
    : tr("全部项目 {0}", { "0": totalProjects });

  return (
    <View style={{ gap: 7 }}>
      {/* 顶部栏：全部项目 N + 定位当前 */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={allLabel}
          onPress={onResetAll}
          style={{
            flex: 1,
            minHeight: 36,
            justifyContent: "flex-start",
            paddingHorizontal: 4,
            paddingVertical: 6,
            borderRadius: 6,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Icon name="PanelsTopLeft" size={17} color={palette.blue} />
          <Text style={{ color: colors.foreground, fontWeight: "600", fontSize: 15 }}>
            {syncing ? allLabel : tr("全部项目")}
          </Text>
          {!syncing && (
            <View
              style={{
                backgroundColor: colors.surface2,
                borderRadius: 6,
                paddingHorizontal: 6,
                paddingVertical: 2,
              }}
            >
              <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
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
            minHeight: 36,
            justifyContent: "center",
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 6,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            opacity: hasActiveTarget ? 1 : 0.45,
          }}
        >
          <Icon name="LocateFixed" size={15} color={colors.foregroundMuted} />
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{tr("定位当前")}</Text>
        </NavButton>
      </View>

      {/* 搜索框 + 筛选 */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 7,
            backgroundColor: colors.surface1,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 8,
            paddingHorizontal: 10,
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
              minHeight: 36,
              minWidth: 0,
              color: colors.foreground,
              fontSize: 13,
            }}
          />
        </View>
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("筛选")}
          accessibilityState={{ expanded: filterOpen, selected: filterOpen }}
          onPress={onToggleFilterOpen}
          style={{
            minHeight: 36,
            justifyContent: "center",
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 6,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: filterOpen ? palette.selected : colors.surface1,
          }}
        >
          <Icon
            name="SlidersHorizontal"
            color={filterOpen ? palette.blue : colors.foregroundMuted}
            size={14}
          />
          <Text style={{ color: colors.foreground, fontSize: 12 }}>{tr("筛选")}</Text>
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
            minHeight: 36,
            justifyContent: "center",
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 6,
            backgroundColor: colors.surface1,
          }}
        >
          <Text style={{ color: colors.foreground, fontSize: 12 }}>
            {tr("浏览方式")}：{tr(MODES.find((m) => m.id === mode)?.label ?? "项目")}
          </Text>
        </NavButton>
      ) : (
        <View
          style={{
            flexDirection: "row",
            gap: 2,
            padding: 3,
            borderRadius: 9,
            backgroundColor: colors.surface1,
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
                onPress={() => onSelectMode(entry.id)}
                style={{
                  flex: 1,
                  minHeight: 29,
                  justifyContent: "center",
                  alignItems: "center",
                  borderRadius: 6,
                  backgroundColor: selected ? palette.selected : "transparent",
                }}
              >
                <Text
                  style={{
                    color: selected ? palette.blue : colors.foregroundMuted,
                    fontSize: 13,
                    fontWeight: selected ? "600" : "400",
                  }}
                >
                  {tr(entry.label)}
                </Text>
              </NavButton>
            );
          })}
        </View>
      )}

      {/* 实时状态筛选：待确认 / 运行中 / 异常 */}
      <View
        style={{
          flexDirection: "row",
          gap: 3,
          paddingBottom: 6,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        {PRIMARY_STATES.map((state) => {
          const selected = filters.state === state;
          const color = palette[state];
          const label = tr(stateLabels[state]) + " " + counts[state];
          return (
            <NavButton
              palette={palette}
              key={state}
              hoverColor={color + (selected ? "38" : "16")}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => onChangeFilters({ ...filters, state: selected ? null : state })}
              style={{
                flex: 1,
                minHeight: 31,
                justifyContent: "center",
                alignItems: "center",
                borderRadius: 7,
                backgroundColor: selected ? color + "20" : "transparent",
                borderWidth: 1,
                borderColor: selected ? color : "transparent",
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <Icon
                  name={
                    state === "permission"
                      ? "Diamond"
                      : state === "running"
                        ? "Play"
                        : "CircleAlert"
                  }
                  size={13}
                  color={color}
                />
                <Text
                  style={{
                    color: selected || counts[state] ? color : colors.foregroundMuted,
                    fontSize: 12,
                    fontWeight: "500",
                    flexShrink: 1,
                  }}
                >
                  {tr(stateLabels[state])}
                </Text>
                <Text style={{ color, fontWeight: "600", fontSize: 12 }}>{counts[state]}</Text>
              </View>
            </NavButton>
          );
        })}
      </View>

      {/* 筛选面板 */}
      {filterOpen ? (
        <View
          style={{
            padding: 10,
            borderRadius: 8,
            backgroundColor: colors.surface1,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <NavButton
              palette={palette}
              accessibilityRole="button"
              accessibilityLabel={tr("仅收藏")}
              accessibilityState={{ selected: filters.favoritesOnly }}
              onPress={() => onChangeFilters({ ...filters, favoritesOnly: !filters.favoritesOnly })}
              style={{
                paddingHorizontal: 8,
                paddingVertical: 5,
                borderRadius: 6,
                backgroundColor: filters.favoritesOnly ? palette.selected : colors.surface0,
              }}
            >
              <Text style={{ color: colors.foreground, fontSize: 12 }}>{tr("仅收藏")}</Text>
            </NavButton>
            <NavButton
              palette={palette}
              accessibilityRole="button"
              accessibilityLabel={tr("无 Agent")}
              accessibilityState={{ selected: filters.state === "none" }}
              onPress={() =>
                onChangeFilters({
                  ...filters,
                  state: filters.state === "none" ? null : "none",
                })
              }
              style={{
                paddingHorizontal: 8,
                paddingVertical: 5,
                borderRadius: 6,
                backgroundColor: filters.state === "none" ? palette.selected : colors.surface0,
              }}
            >
              <Text style={{ color: colors.foreground, fontSize: 12 }}>{tr("无 Agent")}</Text>
            </NavButton>
            {(["idle", "starting", "finished"] as const).map((state) => (
              <NavButton
                palette={palette}
                key={state}
                accessibilityRole="button"
                accessibilityState={{ selected: filters.state === state }}
                onPress={() =>
                  onChangeFilters({ ...filters, state: filters.state === state ? null : state })
                }
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: filters.state === state ? palette.selected : colors.surface0,
                }}
              >
                <Text style={{ fontSize: 12, color: colors.foreground }}>{stateText(state)}</Text>
              </NavButton>
            ))}
            {(["all", "online", "offline"] as const).map((conn) => (
              <NavButton
                palette={palette}
                key={conn}
                accessibilityRole="button"
                accessibilityLabel={tr(
                  conn === "all" ? "全部连接" : conn === "online" ? "仅在线" : "仅离线",
                )}
                accessibilityState={{ selected: filters.connection === conn }}
                onPress={() => onChangeFilters({ ...filters, connection: conn })}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: filters.connection === conn ? palette.selected : colors.surface0,
                }}
              >
                <Text style={{ color: colors.foreground, fontSize: 12 }}>
                  {tr(conn === "all" ? "全部连接" : conn === "online" ? "仅在线" : "仅离线")}
                </Text>
              </NavButton>
            ))}
          </View>

          {hosts.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {hosts.map((host) => {
                const selected = filters.hosts.includes(host.id);
                return (
                  <NavButton
                    palette={palette}
                    key={host.id}
                    accessibilityRole="button"
                    accessibilityLabel={host.label}
                    accessibilityState={{ selected }}
                    onPress={() => {
                      const nextHosts = selected
                        ? filters.hosts.filter((id) => id !== host.id)
                        : [...filters.hosts, host.id];
                      onChangeFilters({ ...filters, hosts: nextHosts });
                    }}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: selected ? palette.selected : colors.surface0,
                    }}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 12 }}>
                      {host.label}
                      {host.online ? "" : ` (${tr("离线")})`}
                    </Text>
                  </NavButton>
                );
              })}
            </View>
          ) : null}

          {groups.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {groups.map((group) => {
                const selected = filters.groupId === group.id;
                return (
                  <NavButton
                    palette={palette}
                    key={group.id}
                    accessibilityRole="button"
                    accessibilityLabel={group.label}
                    accessibilityState={{ selected }}
                    onPress={() =>
                      onChangeFilters({ ...filters, groupId: selected ? null : group.id })
                    }
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: selected ? palette.selected : colors.surface0,
                    }}
                  >
                    <Text style={{ color: colors.foreground, fontSize: 12 }}>{group.label}</Text>
                  </NavButton>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* 已选条件清除条 */}
      {filtered ? (
        <View
          style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}
        >
          <Text numberOfLines={2} style={{ flex: 1, color: colors.foregroundMuted, fontSize: 12 }}>
            {[conditions, resultCount !== undefined && tr("{0} 项结果", { "0": resultCount })]
              .filter(Boolean)
              .join("  ·  ")}
          </Text>
          <NavButton
            palette={palette}
            accessibilityRole="button"
            accessibilityLabel={tr("清除")}
            onPress={onClearFiltersKeepMode}
            style={{ paddingHorizontal: 8, paddingVertical: 4 }}
          >
            <Text style={{ color: colors.accent ?? colors.foreground, fontSize: 12 }}>
              {tr("清除")}
            </Text>
          </NavButton>
        </View>
      ) : null}
    </View>
  );
}
