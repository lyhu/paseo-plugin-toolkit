import { displayModeSchema, paletteModeSchema } from "../../../shared/compact/settings";
import { Text, View } from "react-native";
import {
  SettingsCard,
  SettingsSection,
  SettingsSwitch,
  SettingsSelect,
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
          <SettingsSwitch
            label={tr("紧凑活动 [Host]")}
            hint={tr("按轮折叠推理与工具调用，关闭后使用 Paseo 原生显示。")}
            disabled={saving}
            value={settings.compactEnabled}
            onValueChange={(compactEnabled) => onUpdate({ compactEnabled })}
          />
          {settings.compactEnabled && (
            <>
              <SettingsSelect
                label={tr("活动显示方式")}
                disabled={saving}
                value={settings.compactDisplayMode}
                options={[
                  { value: "folded", label: tr("按轮折叠") },
                  { value: "detailed", label: tr("逐条展示") },
                ]}
                onValueChange={(value) => {
                  const parsed = displayModeSchema.safeParse(value);
                  if (parsed.success) onUpdate({ compactDisplayMode: parsed.data });
                }}
              />
              <SettingsSelect
                label={tr("活动配色")}
                disabled={saving}
                value={settings.compactPalette}
                options={[
                  { value: "vivid", label: tr("鲜明") },
                  { value: "soft", label: tr("柔和") },
                  { value: "high_contrast", label: tr("高对比度") },
                ]}
                onValueChange={(value) => {
                  const parsed = paletteModeSchema.safeParse(value);
                  if (parsed.success) onUpdate({ compactPalette: parsed.data });
                }}
              />
            </>
          )}
        </SettingsCard>
        {saveError ? (
          <Text style={{ color: theme.colors.statusDanger, fontSize: 13, marginTop: 4 }}>
            {saveError}
          </Text>
        ) : null}
      </SettingsSection>
    </View>
  );
}
