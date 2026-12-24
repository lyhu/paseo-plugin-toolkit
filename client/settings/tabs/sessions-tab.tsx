import { View } from "react-native";
import { SettingsCard, SettingsRow, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import type { TitleSettings } from "../../../shared/session-title/contracts";
import type { ToolkitSettings } from "../../../shared/settings/plugin";
import { tr } from "../../i18n";
import { InlineError, ModelDependency, NumberField, Section } from "../components";
import { featureMeta } from "../features";

interface SessionsTabProps {
  theme: PluginSurfaceProps["theme"];
  sessionTitle: TitleSettings;
  sessionTitleSaving: boolean;
  sessionTitleError: string | null;
  sessionListEnabled: boolean;
  toolkitSaving: boolean;
  toolkitError: string | null;
  modelConfigured: boolean | null;
  onUpdateSessionTitle: (next: Partial<TitleSettings>) => void;
  onUpdateToolkit: (next: Partial<ToolkitSettings>) => void;
  onOpenModels: () => void;
}

/** 会话：智能命名参数与会话列表面板开关。 */
export function SessionsTab({
  theme,
  sessionTitle,
  sessionTitleSaving,
  sessionTitleError,
  sessionListEnabled,
  toolkitSaving,
  toolkitError,
  modelConfigured,
  onUpdateSessionTitle,
  onUpdateToolkit,
  onOpenModels,
}: SessionsTabProps) {
  const list = featureMeta("sessionList");
  return (
    <View style={{ gap: 20 }}>
      <Section id="sessionTitle" title={tr("会话智能命名")} scope="host" theme={theme}>
        <SettingsCard>
          <SettingsSwitch
            testID="switch-sessionTitle"
            label={tr("自动命名新会话")}
            hint={tr("仅对能够确认轮次的新会话生效；人工重命名后自动停止覆盖。")}
            value={sessionTitle.enabled}
            disabled={sessionTitleSaving}
            onValueChange={(enabled) => onUpdateSessionTitle({ enabled })}
          />
          <NumberField
            label={tr("自动判断轮数（1–20）")}
            hint={tr("在前几轮会话中逐步总结提炼标题；关闭自动命名时不可编辑。")}
            value={sessionTitle.rounds}
            max={20}
            disabled={sessionTitleSaving || !sessionTitle.enabled}
            theme={theme}
            onChange={(rounds) => onUpdateSessionTitle({ rounds })}
          />
          <NumberField
            label={tr("标题最大字符数（1–100）")}
            hint={tr("适用于自动命名、手动生成和归档命名。")}
            value={sessionTitle.maxLength}
            max={100}
            disabled={sessionTitleSaving}
            theme={theme}
            onChange={(maxLength) => onUpdateSessionTitle({ maxLength })}
          />
          <SettingsRow
            label={tr("/session-title 命令")}
            hint={tr("在会话中手动生成标题；属于手动操作，始终可用，不受自动命名开关影响。")}
          />
        </SettingsCard>
        <ModelDependency configured={modelConfigured} theme={theme} onConfigure={onOpenModels} />
        <InlineError message={sessionTitleError} theme={theme} />
      </Section>

      <Section id="sessionList" title={tr("会话列表")} scope="host" theme={theme}>
        <SettingsCard>
          <SettingsSwitch
            testID="switch-sessionList"
            label={tr(list.title)}
            hint={tr(
              "Explorer 中的会话列表与命令中心入口，含重命名与永久删除；关闭后这些入口一并隐藏。",
            )}
            value={sessionListEnabled}
            disabled={toolkitSaving}
            onValueChange={(sessionListEnabled) => onUpdateToolkit({ sessionListEnabled })}
          />
        </SettingsCard>
        <InlineError message={toolkitError} theme={theme} />
      </Section>
    </View>
  );
}
