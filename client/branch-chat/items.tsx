import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { BranchMarkerData, BranchMessageData } from "../../shared/branch-chat/timeline";
import { tr, useLocale } from "../platform/i18n";

/**
 * 继承消息：样式对齐 Paseo 原生消息——用户消息为右对齐气泡，助手回复为全宽 Markdown 正文，
 * 让分支会话中的历史看起来就是此前的对话轮次，而不是附件或卡片。
 */
export function BranchMessageItem({ item, theme }: PluginTimelineItemProps<BranchMessageData>) {
  useLocale();
  const { colors } = theme;
  const fontSize = theme.fontSize?.content ?? 15;
  const { role, text, truncated } = item.data;
  const notice = truncated ? (
    <Text
      style={{ color: colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 12, marginTop: 6 }}
    >
      {tr("内容过长，仅显示开头部分")}
    </Text>
  ) : null;
  if (role === "user") {
    return (
      <View
        testID="branch-message-user"
        style={{ alignItems: "flex-end", paddingVertical: 4, paddingLeft: 48 }}
      >
        <View
          style={{
            maxWidth: "100%",
            backgroundColor: colors.surface2,
            borderRadius: 16,
            borderTopRightRadius: 4,
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          <Text
            selectable
            style={{ color: colors.foreground, fontSize, lineHeight: fontSize * 1.5 }}
          >
            {text}
          </Text>
          {notice}
        </View>
      </View>
    );
  }
  return (
    <View testID="branch-message-assistant" style={{ paddingVertical: 4 }}>
      <Markdown>{text}</Markdown>
      {notice}
    </View>
  );
}

/**
 * 继承内容的边界：末尾为「从聊天中继续」分隔线（可点回来源会话），
 * 顶部在消息过多时提示更早的消息未平铺显示。
 */
export function BranchMarkerItem({
  item,
  theme,
  onOpenSource,
}: PluginTimelineItemProps<BranchMarkerData> & {
  onOpenSource?: (data: BranchMarkerData) => void;
}) {
  useLocale();
  const { colors } = theme;
  const data = item.data;
  const fontSize = theme.fontSize?.sm ?? 13;
  const line = <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />;
  if (data.variant === "omitted") {
    return (
      <View testID="branch-marker-omitted" style={{ alignItems: "center", paddingVertical: 8 }}>
        <Text style={{ color: colors.foregroundMuted, fontSize }}>
          {tr("更早的 {0} 条消息未显示，模型仍可参考", { 0: data.omitted })}
        </Text>
      </View>
    );
  }
  const canOpen = Boolean(onOpenSource && data.sourceWorkspaceId);
  const label = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12 }}>
      <Icon name="Split" size={14} color={colors.foregroundMuted} />
      <Text style={{ color: colors.foregroundMuted, fontSize }}>{tr("从聊天中继续")}</Text>
    </View>
  );
  return (
    <View
      testID="branch-marker-continue"
      style={{ flexDirection: "row", alignItems: "center", paddingVertical: 16 }}
    >
      {line}
      {canOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("打开原对话")}
          onPress={() => onOpenSource?.(data)}
        >
          {label}
        </Pressable>
      ) : (
        label
      )}
      {line}
    </View>
  );
}
