import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { SettingsRow, SettingsSection } from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { tr } from "../platform/i18n";
import type { FeatureMeta, FeatureStatus } from "./features";
import { ScopeBadge } from "./scope-badge";
import type { SettingsScope } from "./types";

type Theme = PluginSurfaceProps["theme"];

// ---------------------------------------------------------------- 锚点：跳转后滚动定位并短暂高亮

export interface AnchorRegistry {
  register(id: string, y: number): void;
  highlighted: string | null;
}

export const AnchorContext = createContext<AnchorRegistry | null>(null);

/** 分区锚点：上报自身在分页根节点内的纵向位置，被跳转定位时短暂高亮边框。 */
export function SettingsAnchor({
  id,
  theme,
  children,
}: {
  id: string;
  theme: Theme;
  children: ReactNode;
}) {
  const registry = useContext(AnchorContext);
  const active = registry?.highlighted === id;
  return (
    <View
      testID={`settings-anchor-${id}`}
      onLayout={(event) => registry?.register(id, event.nativeEvent.layout.y)}
      style={{
        borderRadius: 8,
        borderWidth: 1,
        borderColor: active ? (theme.colors.accent ?? theme.colors.border) : "transparent",
        margin: -1,
      }}
    >
      {children}
    </View>
  );
}

/** 带作用域徽标的设置分区。一个分区只放同一作用域的设置。 */
export function Section({
  id,
  title,
  scope,
  info,
  theme,
  children,
}: {
  id: string;
  title: string;
  scope?: SettingsScope;
  info?: string;
  theme: Theme;
  children: ReactNode;
}) {
  return (
    <SettingsAnchor id={id} theme={theme}>
      <SettingsSection
        title={title}
        info={info}
        trailing={scope ? <ScopeBadge scope={scope} /> : undefined}
      >
        {children}
      </SettingsSection>
    </SettingsAnchor>
  );
}

// ---------------------------------------------------------------- 基础控件

/** 紧凑开关，用于概览矩阵等需要和状态标签同行显示的位置。 */
export function MiniSwitch({
  value,
  disabled,
  label,
  theme,
  onValueChange,
}: {
  value: boolean;
  disabled?: boolean;
  label: string;
  theme: Theme;
  onValueChange(next: boolean): void;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: !!disabled }}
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
          backgroundColor: value ? (theme.colors.accent ?? "#3b82f6") : theme.colors.surface2,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
        }}
      >
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 8,
            backgroundColor: "#ffffff",
            alignSelf: value ? "flex-end" : "flex-start",
          }}
        />
      </View>
    </Pressable>
  );
}

const STATUS_STYLE: Record<FeatureStatus, { label: string; color: string; bg: string }> = {
  enabled: { label: "已启用", color: "#10b981", bg: "rgba(16, 185, 129, 0.12)" },
  disabled: { label: "已停用", color: "#9ca3af", bg: "rgba(156, 163, 175, 0.12)" },
  needsSetup: { label: "需要配置", color: "#f59e0b", bg: "rgba(245, 158, 11, 0.14)" },
  unsupported: { label: "不支持此平台", color: "#9ca3af", bg: "rgba(156, 163, 175, 0.08)" },
  blocked: { label: "需先启用上级功能", color: "#9ca3af", bg: "rgba(156, 163, 175, 0.08)" },
  error: { label: "读取失败", color: "#ef4444", bg: "rgba(239, 68, 68, 0.12)" },
  loading: { label: "读取中", color: "#9ca3af", bg: "rgba(156, 163, 175, 0.08)" },
};

export function StatusChip({ status }: { status: FeatureStatus }) {
  const style = STATUS_STYLE[status];
  return (
    <View
      testID={`status-${status}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 12,
        backgroundColor: style.bg,
      }}
    >
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: style.color }} />
      <Text style={{ fontSize: 12, fontWeight: "500", color: style.color }}>{tr(style.label)}</Text>
    </View>
  );
}

/** 概览矩阵中的一行：标题 + 作用域 + 描述 | 状态 + 快捷开关 + 跳转。 */
export function FeatureRow({
  meta,
  status,
  value,
  disabled,
  hint,
  theme,
  onToggle,
  onOpen,
}: {
  meta: FeatureMeta;
  status: FeatureStatus;
  value: boolean;
  disabled: boolean;
  hint?: string;
  theme: Theme;
  onToggle(next: boolean): void;
  onOpen(): void;
}) {
  return (
    <View
      testID={`feature-row-${meta.id}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 6,
        backgroundColor: theme.colors.surface1,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.border,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("打开 {0} 设置", { "0": tr(meta.title) })}
        onPress={onOpen}
        style={{ flex: 1, gap: 4 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Text style={{ fontSize: 14, fontWeight: "500", color: theme.colors.foreground }}>
            {tr(meta.title)}
          </Text>
          <ScopeBadge scope={meta.scope} />
        </View>
        <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted, lineHeight: 17 }}>
          {hint ?? tr(meta.description)}
        </Text>
      </Pressable>
      {status === "error" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("打开 {0} 设置", { "0": tr(meta.title) })}
          onPress={onOpen}
        >
          <StatusChip status={status} />
        </Pressable>
      ) : (
        <StatusChip status={status} />
      )}
      <MiniSwitch
        value={value}
        disabled={disabled}
        label={tr(meta.title)}
        theme={theme}
        onValueChange={onToggle}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("打开 {0} 设置", { "0": tr(meta.title) })}
        onPress={onOpen}
        hitSlop={8}
      >
        <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}

/** 依赖或补充说明行，可带跳转操作。 */
export function NoteRow({
  icon,
  text,
  tone = "muted",
  actionLabel,
  onPress,
  theme,
}: {
  icon: string;
  text: string;
  tone?: "muted" | "warning";
  actionLabel?: string;
  onPress?: () => void;
  theme: Theme;
}) {
  const color = tone === "warning" ? "#f59e0b" : theme.colors.foregroundMuted;
  const accent = theme.colors.accent ?? theme.colors.foreground;
  const body = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
      <Icon name={icon} size={14} color={color} />
      <Text style={{ fontSize: 12, color, lineHeight: 17, flex: 1 }}>{text}</Text>
      {actionLabel ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Text style={{ fontSize: 12, fontWeight: "500", color: accent }}>{actionLabel}</Text>
          <Icon name="ArrowRight" size={12} color={accent} />
        </View>
      ) : null}
    </View>
  );
  const style = {
    flexDirection: "row" as const,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 6,
    borderRadius: 6,
    backgroundColor: tone === "warning" ? "rgba(245, 158, 11, 0.08)" : theme.colors.surface1,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  };
  return onPress ? (
    <Pressable accessibilityRole="button" onPress={onPress} style={style}>
      {body}
    </Pressable>
  ) : (
    <View style={style}>{body}</View>
  );
}

/** 共享模型依赖提示：未配置时以警示色提示并提供跳转。 */
export function ModelDependency({
  configured,
  optional,
  theme,
  onConfigure,
}: {
  configured: boolean | null | "error";
  optional?: boolean;
  theme: Theme;
  onConfigure(): void;
}) {
  const missing = configured === false;
  const text =
    configured === "error"
      ? tr("模型配置读取失败")
      : configured === null
        ? tr("正在读取模型配置…")
        : missing
          ? optional
            ? tr("历史总结依赖 AI 模型，当前 Host 尚未配置")
            : tr("依赖 AI 模型，当前 Host 尚未配置")
          : optional
            ? tr("历史总结使用 AI 模型")
            : tr("依赖 AI 模型");
  return (
    <NoteRow
      icon={missing ? "TriangleAlert" : "Bot"}
      text={text}
      tone={missing || configured === "error" ? "warning" : "muted"}
      actionLabel={missing ? tr("去配置") : tr("AI 模型配置")}
      onPress={onConfigure}
      theme={theme}
    />
  );
}

export function InlineError({
  message,
  theme,
  onRetry,
}: {
  message: string | null;
  theme: Theme;
  onRetry?: () => void;
}) {
  if (!message) return null;
  return (
    <View style={{ gap: 6, marginTop: 6 }}>
      <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{message}</Text>
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          style={{ alignSelf: "flex-start", paddingVertical: 6 }}
        >
          <Text style={{ color: theme.colors.foreground }}>{tr("重试")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 整数输入框：失焦或回车时校验范围，非法输入回退到当前值。 */
export function NumberField({
  label,
  value,
  min = 1,
  max,
  disabled,
  theme,
  hint,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max: number;
  disabled: boolean;
  theme: Theme;
  hint?: string;
  onChange: (val: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (parsed >= min && parsed <= max) {
        setDraft(String(parsed));
        if (parsed !== value) onChange(parsed);
        return;
      }
    }
    setDraft(String(value));
  };

  return (
    <SettingsRow label={label} hint={hint}>
      <View style={{ width: 100 }}>
        <TextInput
          value={draft}
          editable={!disabled}
          keyboardType="numeric"
          onChangeText={setDraft}
          onBlur={commit}
          onSubmitEditing={commit}
          style={{
            color: theme.colors.foreground,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 6,
            paddingHorizontal: 10,
            paddingVertical: 6,
            fontSize: 14,
            textAlign: "center",
            backgroundColor: disabled ? theme.colors.surface2 : "transparent",
            opacity: disabled ? 0.6 : 1,
          }}
        />
      </View>
    </SettingsRow>
  );
}
