import { useState, type ReactNode } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { Label, tint, toneColor, useColors, type FieldKeyEvent, type Tone } from "../ui/primitives";

/** 只带图标的按钮；悬停（Web/桌面）时在上方显示提示文字。 */
export function IconAction({
  icon,
  label,
  tooltip,
  onPress,
  disabled = false,
  tone = "neutral",
  size = 16,
  width = 30,
  height = 30,
  align = "end",
}: {
  icon: string;
  /** 读屏标签，通常包含序号等上下文。 */
  label: string;
  /** 悬停提示，缺省时使用 label。 */
  tooltip?: string;
  onPress(): void;
  disabled?: boolean;
  tone?: Tone;
  size?: number;
  width?: number;
  height?: number;
  /** 提示框对齐方向。 */
  align?: "start" | "end";
}) {
  const colors = useColors();
  const [hovered, setHovered] = useState(false);
  const color = tone === "neutral" ? colors.foregroundMuted : toneColor(colors, tone);
  return (
    <View style={{ zIndex: hovered ? 2 : 0 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={{
          width,
          height,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 6,
          backgroundColor: hovered && !disabled ? colors.surface2 : "transparent",
          opacity: disabled ? 0.35 : 1,
        }}
      >
        <Icon name={icon} size={size} color={hovered && !disabled ? colors.foreground : color} />
      </Pressable>
      {hovered && !disabled && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            bottom: height + 4,
            ...(align === "start" ? { left: 0 } : { right: 0 }),
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: 5,
            backgroundColor: colors.surface2,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12 }}>
            {tooltip ?? label}
          </Text>
        </View>
      )}
    </View>
  );
}

/** 页面级提示条：冲突、停用、失败等需要用户注意的状态。 */
export function Banner({
  tone,
  children,
  action,
}: {
  tone: Extract<Tone, "accent" | "warning" | "danger" | "success">;
  children: ReactNode;
  action?: ReactNode;
}) {
  const colors = useColors();
  const color = toneColor(colors, tone);
  const icon = tone === "success" ? "CircleCheck" : tone === "accent" ? "Info" : "TriangleAlert";
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: tint(color, 0.35),
        backgroundColor: tint(color, 0.1),
      }}
    >
      <Icon name={icon} size={16} color={color} />
      <View style={{ flex: 1, minWidth: 180 }}>
        <Label>{children}</Label>
      </View>
      {action}
    </View>
  );
}

/** 居中的空状态卡片。 */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  const colors = useColors();
  return (
    <View
      style={{
        alignItems: "center",
        gap: 10,
        paddingVertical: 32,
        paddingHorizontal: 20,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <Icon name={icon} size={26} color={colors.foregroundMuted} />
      <Label strong>{title}</Label>
      <Text
        style={{ color: colors.foregroundMuted, fontSize: 13, lineHeight: 20, textAlign: "center" }}
      >
        {description}
      </Text>
      {action}
    </View>
  );
}

/** 带边框的分组容器。 */
export function Section({ children, gap = 14 }: { children: ReactNode; gap?: number }) {
  const colors = useColors();
  return (
    <View
      style={{
        gap,
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      {children}
    </View>
  );
}

/** 小号辅助说明文字。 */
export function Hint({ children, tone }: { children: ReactNode; tone?: Tone }) {
  const colors = useColors();
  return (
    <Text
      style={{
        color: tone ? toneColor(colors, tone) : colors.foregroundMuted,
        fontSize: 12.5,
        lineHeight: 19,
      }}
    >
      {children}
    </Text>
  );
}

export interface KeyInfo {
  key: string;
  shift: boolean;
  /** ⌘（macOS）或 Ctrl（其他系统）。 */
  mod: boolean;
  composing: boolean;
}

/** 解析 Web 端 TextInput 的键盘事件；原生平台不提供组合键信息，返回 null。 */
export function readKey(event: FieldKeyEvent): KeyInfo | null {
  if (Platform.OS !== "web") return null;
  const native = event.nativeEvent as {
    key?: string;
    shiftKey?: boolean;
    metaKey?: boolean;
    ctrlKey?: boolean;
    isComposing?: boolean;
    keyCode?: number;
  };
  if (!native?.key) return null;
  return {
    key: native.key,
    shift: Boolean(native.shiftKey),
    mod: Boolean(native.metaKey || native.ctrlKey),
    composing: Boolean(native.isComposing) || native.keyCode === 229,
  };
}

/** 是否展示键盘快捷键提示（仅 Web/桌面）。 */
export const showKeyboardHints = Platform.OS === "web";
