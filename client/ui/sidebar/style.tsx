import { Platform, Pressable, Text, View, type PressableProps, type ViewStyle } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { LiveState } from "./agent-state";

/**
 * 新版侧栏的共享视觉原语：度量、配色、可交互行按钮、状态标记与分区标题。
 * 项目树、会话列表与机器人侧栏共用，保证三处导航外观一致。
 */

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

/** Provider 标识的展示名：首字母大写，其余保持原样。 */
export function providerLabel(provider: string) {
  return provider ? provider[0]!.toUpperCase() + provider.slice(1) : provider;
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
