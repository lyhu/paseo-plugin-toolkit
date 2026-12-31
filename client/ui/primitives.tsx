import { createContext, useContext, type ReactNode } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import type { PluginHostProps } from "@getpaseo/plugin/client";

const Colors = createContext<PluginHostProps["theme"]["colors"] | null>(null);

export function ThemeProvider({
  theme,
  children,
}: {
  theme: PluginHostProps["theme"];
  children: ReactNode;
}) {
  return <Colors.Provider value={theme.colors}>{children}</Colors.Provider>;
}

export function Surface({
  theme,
  children,
  compact = false,
  bare = false,
}: {
  theme: PluginHostProps["theme"];
  children: ReactNode;
  compact?: boolean;
  /** 嵌入宿主弹窗等自带内边距与背景的容器时使用：去掉内边距、子项间距与背景色。 */
  bare?: boolean;
}) {
  return (
    <ThemeProvider theme={theme}>
      <View
        style={{
          gap: bare ? 0 : 14,
          padding: bare ? 0 : compact ? 10 : 16,
          backgroundColor: bare ? "transparent" : theme.colors.surface0,
        }}
      >
        {children}
      </View>
    </ThemeProvider>
  );
}

export function useColors() {
  const colors = useContext(Colors);
  if (!colors) throw new Error("Toolkit surface is missing its theme");
  return colors;
}

export function Label({
  children,
  muted = false,
  error = false,
  strong = false,
}: {
  children: ReactNode;
  muted?: boolean;
  error?: boolean;
  strong?: boolean;
}) {
  const colors = useColors();
  return (
    <Text
      style={{
        color: error ? colors.statusDanger : muted ? colors.foregroundMuted : colors.foreground,
        fontSize: 14,
        fontWeight: strong ? "500" : "400",
        lineHeight: 21,
      }}
    >
      {children}
    </Text>
  );
}

export function Button({
  children,
  onPress,
  disabled = false,
  primary = false,
  ghost = false,
  danger = false,
  compact = false,
  accessibilityLabel,
}: {
  children: ReactNode;
  onPress(): void;
  disabled?: boolean;
  primary?: boolean;
  /** 无边框的次要操作，例如「放弃修改」「收起」。 */
  ghost?: boolean;
  /** 危险操作，例如确认删除。 */
  danger?: boolean;
  /** 行内使用的较矮按钮。 */
  compact?: boolean;
  accessibilityLabel?: string;
}) {
  const colors = useColors();
  let borderColor = colors.border;
  let backgroundColor = colors.surface1;
  let color = colors.foreground;
  if (primary) {
    borderColor = colors.accent;
    backgroundColor = colors.accent;
    color = colors.accentForeground;
  } else if (danger) {
    borderColor = tint(colors.statusDanger, 0.4);
    backgroundColor = tint(colors.statusDanger, 0.12);
    color = colors.statusDanger;
  } else if (ghost) {
    borderColor = "transparent";
    backgroundColor = "transparent";
    color = colors.foregroundMuted;
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        paddingHorizontal: compact ? 10 : 12,
        paddingVertical: compact ? 5 : 9,
        borderRadius: 8,
        borderWidth: 1,
        borderColor,
        backgroundColor,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ color, fontSize: compact ? 13 : 14, lineHeight: compact ? 19 : 21 }}>
        {children}
      </Text>
    </Pressable>
  );
}

/** Web 键盘事件中 Field 关心的字段；原生平台不会触发组合键。 */
export interface FieldKeyEvent {
  nativeEvent: unknown;
  preventDefault?: () => void;
}

export function Field({
  value,
  onChangeText,
  placeholder,
  secure = false,
  multiline = false,
  minHeight,
  disabled = false,
  error = false,
  focused = false,
  autoFocus = false,
  accessibilityLabel,
  onKeyPress,
}: {
  value: string;
  onChangeText(value: string): void;
  placeholder: string;
  secure?: boolean;
  multiline?: boolean;
  minHeight?: number;
  disabled?: boolean;
  /** 校验失败时使用危险色描边。 */
  error?: boolean;
  /** 强调当前正在编辑的输入框。 */
  focused?: boolean;
  autoFocus?: boolean;
  accessibilityLabel?: string;
  onKeyPress?(event: FieldKeyEvent): void;
}) {
  const colors = useColors();
  return (
    <TextInput
      accessibilityLabel={accessibilityLabel ?? placeholder}
      autoFocus={autoFocus}
      onKeyPress={onKeyPress}
      placeholder={placeholder}
      placeholderTextColor={colors.foregroundMuted}
      value={value}
      editable={!disabled}
      onChangeText={onChangeText}
      secureTextEntry={secure}
      multiline={multiline}
      autoCapitalize="none"
      autoCorrect={false}
      style={{
        color: colors.foreground,
        borderColor: error ? colors.statusDanger : focused ? colors.accent : colors.border,
        backgroundColor: colors.surface1,
        borderWidth: 1,
        borderRadius: 8,
        padding: 12,
        minHeight: minHeight ?? (multiline ? 90 : 44),
        textAlignVertical: "top",
      }}
    />
  );
}

export function Row({ children }: { children: ReactNode }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      {children}
    </View>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const colors = useColors();
  return (
    <View
      style={{ gap: 9, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 10 }}
    >
      {children}
    </View>
  );
}

/** 为 #rgb / #rrggbb / rgb() 颜色追加透明度；无法解析时返回原色。 */
export function tint(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (hex) {
    const value = hex[1]!;
    const full =
      value.length === 3
        ? value
            .split("")
            .map((c) => c + c)
            .join("")
        : value;
    const channel = (index: number) => parseInt(full.slice(index, index + 2), 16);
    return `rgba(${channel(0)}, ${channel(2)}, ${channel(4)}, ${alpha})`;
  }
  const rgb = /^rgba?\(([^,]+),([^,]+),([^,)]+)/i.exec(color.trim());
  return rgb ? `rgba(${rgb[1]!.trim()}, ${rgb[2]!.trim()}, ${rgb[3]!.trim()}, ${alpha})` : color;
}

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

export function toneColor(colors: PluginHostProps["theme"]["colors"], tone: Tone): string {
  if (tone === "accent") return colors.accent;
  if (tone === "success") return colors.statusSuccess;
  if (tone === "warning") return colors.statusWarning;
  if (tone === "danger") return colors.statusDanger;
  return colors.foregroundMuted;
}

/** 圆角标签，用于来源、状态和计数等短信息。 */
export function Chip({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  const colors = useColors();
  const color = toneColor(colors, tone);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 1,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: tone === "neutral" ? colors.border : tint(color, 0.35),
        backgroundColor: tone === "neutral" ? "transparent" : tint(color, 0.12),
      }}
    >
      <Text style={{ color, fontSize: 12, lineHeight: 18 }}>{children}</Text>
    </View>
  );
}

/** 即时生效的开关；与设置页开关的尺寸和配色一致。 */
export function Switch({
  value,
  onValueChange,
  label,
  disabled = false,
}: {
  value: boolean;
  onValueChange(next: boolean): void;
  label: string;
  disabled?: boolean;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled }}
      aria-checked={value}
      disabled={disabled}
      hitSlop={8}
      onPress={() => onValueChange(!value)}
      style={{ minHeight: 28, justifyContent: "center", opacity: disabled ? 0.45 : 1 }}
    >
      <View
        style={{
          width: 34,
          height: 20,
          borderRadius: 10,
          padding: 2,
          justifyContent: "center",
          backgroundColor: value ? colors.accent : colors.surface2,
          borderWidth: 1,
          borderColor: value ? colors.accent : colors.border,
        }}
      >
        <View
          style={{
            width: 14,
            height: 14,
            borderRadius: 7,
            backgroundColor: value ? colors.accentForeground : colors.foregroundMuted,
            alignSelf: value ? "flex-end" : "flex-start",
          }}
        />
      </View>
    </Pressable>
  );
}

export interface TabItem<T extends string> {
  id: T;
  label: string;
  /** 标签右侧的计数、徽标或状态点。 */
  accessory?: ReactNode;
}

/** 下划线样式的页内标签栏。 */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
}: {
  items: TabItem<T>[];
  value: T;
  onChange(next: T): void;
}) {
  const colors = useColors();
  return (
    <View
      accessibilityRole="tablist"
      style={{ flexDirection: "row", gap: 2, borderBottomWidth: 1, borderColor: colors.border }}
    >
      {items.map((item) => {
        const selected = item.id === value;
        return (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected }}
            onPress={() => onChange(item.id)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 14,
              paddingVertical: 9,
              marginBottom: -1,
              borderBottomWidth: 2,
              borderColor: selected ? colors.accent : "transparent",
            }}
          >
            <Text
              style={{
                color: selected ? colors.foreground : colors.foregroundMuted,
                fontSize: 14,
                lineHeight: 21,
                fontWeight: selected ? "500" : "400",
              }}
            >
              {item.label}
            </Text>
            {item.accessory}
          </Pressable>
        );
      })}
    </View>
  );
}
