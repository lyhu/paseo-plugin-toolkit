import { useMemo } from "react";
import { Text, View } from "react-native";
import {
  SettingsCard,
  SettingsSection,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { tr } from "../../i18n";
import type { ChatViewSettings } from "../../../shared/chat-view/settings";

interface ChatTabProps {
  theme: PluginSurfaceProps["theme"];
  settings: ChatViewSettings;
  saving: boolean;
  saveError?: string;
  onUpdate: (next: Partial<ChatViewSettings>) => void;
}

export function ChatTab({ theme, settings, saving, saveError, onUpdate }: ChatTabProps) {
  const descriptionStyle = useMemo(
    () => ({ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 18 }),
    [theme.colors.foregroundMuted],
  );

  return (
    <View style={{ gap: 20 }}>
      <SettingsSection title={tr("对话渲染与交互增强")}>
        <SettingsCard>
          <SettingsSwitch
            label={`${tr("吸顶提问 (Sticky Questions)")} [Host]`}
            hint={tr("在长会话向上滚动时，将当前回答对应的用户提问固定在视口顶部。")}
            value={settings.stickyEnabled}
            disabled={saving}
            onValueChange={(val) => onUpdate({ stickyEnabled: val })}
          />

          <SettingsSwitch
            label={`${tr("只读消息保护")} [Host]`}
            hint={tr("在网页界面隐藏已发送消息的撤回/编辑操作，防止误触破坏会话历史。")}
            value={settings.readonlyMessagesEnabled}
            disabled={saving}
            onValueChange={(val) => onUpdate({ readonlyMessagesEnabled: val })}
          />
        </SettingsCard>

        <Text style={descriptionStyle}>
          {tr(
            "推理与工具调用的折叠、分组和摘要由 Paseo 原生“聊天显示”设置提供，Toolkit 不再重复渲染。",
          )}
        </Text>

        {saveError ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 13, marginTop: 4 }}>
            {saveError}
          </Text>
        ) : null}
      </SettingsSection>
    </View>
  );
}
