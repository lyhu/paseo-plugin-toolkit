import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { tr } from "../platform/i18n";
import type { TabSummary } from "./features";
import type { SettingsTabId, SettingsTabMeta } from "./types";

export const SETTINGS_TABS: readonly SettingsTabMeta[] = [
  {
    id: "overview",
    labelKey: "概览",
    iconName: "LayoutDashboard",
    descriptionKey: "全部功能的状态与快捷开关",
  },
  {
    id: "conversation",
    labelKey: "对话与输入",
    iconName: "MessageSquare",
    descriptionKey: "对话显示、输入框工具与文件预览",
  },
  {
    id: "sessions",
    labelKey: "会话",
    iconName: "MessagesSquare",
    descriptionKey: "会话智能命名与会话列表",
  },
  {
    id: "workbench",
    labelKey: "工作台",
    iconName: "FolderGit2",
    descriptionKey: "跨 Host 工作台与本设备侧栏偏好",
  },
  {
    id: "bots",
    labelKey: "机器人",
    iconName: "Bot",
    descriptionKey: "机器人启用与新建默认值",
  },
  {
    id: "models",
    labelKey: "AI 模型",
    iconName: "Sparkles",
    descriptionKey: "Host 默认模型与工作区覆盖",
  },
  {
    id: "general",
    labelKey: "通用",
    iconName: "Settings2",
    descriptionKey: "界面语言、维护与诊断",
  },
];

interface SettingsNavProps {
  activeTab: SettingsTabId;
  onSelectTab: (tab: SettingsTabId) => void;
  compact: boolean;
  theme: PluginSurfaceProps["theme"];
  summaries?: Partial<Record<SettingsTabId, TabSummary | null>>;
}

const ATTENTION_COLOR = { warning: "#f59e0b", error: "#ef4444" } as const;

/** 导航指示：需要处理时显示琥珀 / 红色圆点，否则显示「已启用数/总数」。 */
function SummaryIndicator({
  summary,
  theme,
}: {
  summary: TabSummary | null | undefined;
  theme: PluginSurfaceProps["theme"];
}) {
  if (!summary) return null;
  if (summary.attention) {
    return (
      <View
        testID={`nav-attention-${summary.attention}`}
        style={{
          width: 7,
          height: 7,
          borderRadius: 4,
          marginLeft: 6,
          backgroundColor: ATTENTION_COLOR[summary.attention],
        }}
      />
    );
  }
  if (summary.total === 0) return null;
  return (
    <Text style={{ fontSize: 11, marginLeft: 6, color: theme.colors.foregroundMuted }}>
      {`${summary.enabled}/${summary.total}`}
    </Text>
  );
}

export function SettingsNav({
  activeTab,
  onSelectTab,
  compact,
  theme,
  summaries,
}: SettingsNavProps) {
  if (compact) {
    return (
      <View
        style={{
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8, gap: 8 }}
        >
          {SETTINGS_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <Pressable
                key={tab.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
                onPress={() => onSelectTab(tab.id)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 16,
                  backgroundColor: isActive ? theme.colors.surface2 : "transparent",
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: isActive ? theme.colors.border : "transparent",
                }}
              >
                <Icon
                  name={tab.iconName}
                  size={14}
                  color={
                    isActive
                      ? (theme.colors.accent ?? theme.colors.foreground)
                      : theme.colors.foregroundMuted
                  }
                />
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: isActive ? "600" : "400",
                    color: isActive ? theme.colors.foreground : theme.colors.foregroundMuted,
                  }}
                >
                  {tr(tab.labelKey)}
                </Text>
                <SummaryIndicator summary={summaries?.[tab.id]} theme={theme} />
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  return (
    <View
      style={{
        width: 172,
        borderRightWidth: StyleSheet.hairlineWidth,
        borderRightColor: theme.colors.border,
        paddingVertical: 12,
        paddingHorizontal: 8,
        gap: 4,
      }}
    >
      {SETTINGS_TABS.map((tab) => {
        const isActive = activeTab === tab.id;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            testID={`settings-tab-${tab.id}`}
            onPress={() => onSelectTab(tab.id)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 6,
              backgroundColor: isActive ? theme.colors.surface2 : "transparent",
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
              <Icon
                name={tab.iconName}
                size={16}
                color={
                  isActive
                    ? (theme.colors.accent ?? theme.colors.foreground)
                    : theme.colors.foregroundMuted
                }
              />
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 13,
                  fontWeight: isActive ? "600" : "400",
                  color: isActive ? theme.colors.foreground : theme.colors.foregroundMuted,
                }}
              >
                {tr(tab.labelKey)}
              </Text>
            </View>
            <SummaryIndicator summary={summaries?.[tab.id]} theme={theme} />
          </Pressable>
        );
      })}
    </View>
  );
}
