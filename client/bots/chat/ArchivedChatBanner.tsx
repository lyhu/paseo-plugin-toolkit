import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import type { StoredBotChatMeta } from "../../../shared/bots/chat-records";
import { useT } from "../i18n";
import { ui } from "../../ui/typography";

/**
 * 只读会话顶部的说明条：
 * - `detached`：项目或工作区已在 Paseo 中移除，仍按 id 读取 Paseo 的完整历史；
 * - `gone`：Paseo 也读不到，展示 Toolkit 保存的本地正文副本。
 */
export function ArchivedChatBanner({
  theme,
  mode,
  chat,
  onCopyTranscript,
}: {
  theme: PluginTheme;
  mode: "detached" | "gone";
  chat: StoredBotChatMeta;
  onCopyTranscript?(): void;
}) {
  const tr = useT();
  const { colors } = theme;
  const partial =
    mode === "gone" && (chat.transcript.state !== "complete" || chat.transcript.truncated);
  return (
    <View
      testID="toolkit-bot-archived-chat"
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        marginHorizontal: 16,
        marginTop: 12,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <Icon name="Archive" size={15} color={colors.foregroundMuted} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ color: colors.foreground, fontSize: ui(13), fontWeight: "600" }}>
          {mode === "detached" ? tr("Detached from Paseo's lists") : tr("Saved locally by Toolkit")}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: ui(12), lineHeight: ui(17) }}>
          {mode === "detached"
            ? tr(
                "This chat's project or workspace was removed in Paseo. Its full history still comes from Paseo, read-only.",
              )
            : tr(
                "Paseo can no longer provide this chat. This read-only transcript is Toolkit's local copy of the messages.",
              )}
        </Text>
        {partial ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: ui(12) }}>
            {tr("Only part of this chat was saved.")}
          </Text>
        ) : null}
      </View>
      {onCopyTranscript ? (
        <Pressable
          accessibilityRole="button"
          onPress={onCopyTranscript}
          style={({ pressed }) => ({
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: pressed ? colors.surface2 : "transparent",
          })}
        >
          <Text style={{ color: colors.foreground, fontSize: ui(12) }}>
            {tr("Copy transcript")}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
