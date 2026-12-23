import { View } from "react-native";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import type { ChatViewSettings } from "../../../shared/settings/plugin";
import { tr } from "../../i18n";

interface SystemTabProps {
  theme: PluginSurfaceProps["theme"];
  host: PluginSurfaceProps["host"];
  chatSettings: {
    botsEnabled: boolean;
    quickQuestionsEnabled: boolean;
    saving: boolean;
  };
  onUpdateChatSettings: (next: Partial<ChatViewSettings>) => void;
}

export function SystemTab({ chatSettings, onUpdateChatSettings }: SystemTabProps) {
  return (
    <View style={{ gap: 20 }}>
      <SettingsSection title={tr("机器人")}>
        <SettingsCard>
          <SettingsSwitch
            label={`${tr("启用机器人")} [Host]`}
            hint={tr("控制机器人对话、例程和工具。")}
            value={chatSettings.botsEnabled}
            disabled={chatSettings.saving}
            onValueChange={(botsEnabled) => onUpdateChatSettings({ botsEnabled })}
          />
        </SettingsCard>
      </SettingsSection>

      {/* 快捷提问库 */}
      <SettingsSection title={tr("快捷提问库 (Quick Questions)")}>
        <SettingsCard>
          <SettingsSwitch
            label={`${tr("启用快捷提问浮层与话术库")} [Host]`}
            hint={tr("在输入框提供工作区话术浮层、手动维护常用提问、历史总结推荐。")}
            value={chatSettings.quickQuestionsEnabled}
            disabled={chatSettings.saving}
            onValueChange={(val) => onUpdateChatSettings({ quickQuestionsEnabled: val })}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
