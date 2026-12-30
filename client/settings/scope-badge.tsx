import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { tr } from "../platform/i18n";
import type { SettingsScope } from "./types";

interface ScopeBadgeProps {
  scope: SettingsScope;
  theme?: PluginSurfaceProps["theme"];
}

const scopeConfig: Record<
  SettingsScope,
  { label: string; hint: string; bg: string; text: string }
> = {
  host: {
    label: "Host",
    hint: "保存在当前 Host，连接该 Host 的设备共享",
    bg: "rgba(59, 130, 246, 0.12)",
    text: "#3b82f6",
  },
  device: {
    label: "本设备",
    hint: "只保存在本设备",
    bg: "rgba(16, 185, 129, 0.12)",
    text: "#10b981",
  },
  workspace: {
    label: "工作区",
    hint: "按工作区分别保存",
    bg: "rgba(245, 158, 11, 0.12)",
    text: "#f59e0b",
  },
  hostWorkspace: {
    label: "Host 默认 · 可按工作区覆盖",
    hint: "Host 保存默认值，单个工作区可以覆盖",
    bg: "rgba(139, 92, 246, 0.12)",
    text: "#8b5cf6",
  },
};

/** 配置作用域徽标；放在分区标题右侧，说明该分区设置保存在哪里。 */
export function ScopeBadge({ scope }: ScopeBadgeProps) {
  const cfg = scopeConfig[scope];
  const style = useMemo(
    () => ({
      backgroundColor: cfg.bg,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: "rgba(255, 255, 255, 0.08)",
      alignSelf: "flex-start" as const,
    }),
    [cfg.bg],
  );
  const textStyle = useMemo(
    () => ({ color: cfg.text, fontSize: 10, fontWeight: "600" as const, lineHeight: 14 }),
    [cfg.text],
  );
  return (
    <View style={style} accessibilityLabel={tr(cfg.hint)}>
      <Text style={textStyle}>{tr(cfg.label)}</Text>
    </View>
  );
}
