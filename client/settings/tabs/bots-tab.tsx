import type { ReactNode } from "react";
import { View } from "react-native";
import { SettingsAction, SettingsCard, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { tr } from "../../i18n";
import { InlineError, NoteRow, Section } from "../components";
import { featureMeta } from "../features";

export interface BotStats {
  bots: number;
  routines: number;
  teams: number;
}

interface BotsTabProps {
  theme: PluginSurfaceProps["theme"];
  enabled: boolean;
  onRetry?: () => void;
  saving: boolean;
  error: string | null;
  /** 启用时的机器人概况；`null` 表示读取中。 */
  stats: BotStats | null | "error";
  onToggle: (next: boolean) => void;
  onOpenBots?: () => void;
  /** 新建机器人默认值编辑区（仅启用时渲染）。 */
  defaults?: ReactNode;
}

export function botStatsText(stats: BotStats): string {
  return tr("{0} 个机器人 · {1} 个启用中的例程 · {2} 个团队", {
    "0": stats.bots,
    "1": stats.routines,
    "2": stats.teams,
  });
}

/** 机器人：Host 级总开关、概况与新建默认值。 */
export function BotsTab({
  theme,
  enabled,
  onRetry,
  saving,
  error,
  stats,
  onToggle,
  onOpenBots,
  defaults,
}: BotsTabProps) {
  const meta = featureMeta("bots");
  return (
    <View style={{ gap: 20 }}>
      <Section id="bots" title={tr("机器人")} scope="host" theme={theme}>
        <SettingsCard>
          <SettingsSwitch
            testID="switch-bots"
            label={tr("启用机器人")}
            hint={tr(meta.description)}
            value={enabled}
            disabled={saving}
            onValueChange={onToggle}
          />
          {enabled ? (
            <SettingsAction
              testID="open-bots"
              label={tr("概况")}
              hint={
                stats === "error" ? tr("读取失败") : stats ? botStatsText(stats) : tr("正在读取…")
              }
              actionLabel={tr("打开机器人")}
              disabled={!onOpenBots}
              onPress={() => onOpenBots?.()}
            />
          ) : null}
        </SettingsCard>
        <NoteRow
          icon="Info"
          text={
            enabled
              ? tr(
                  "关闭后将隐藏机器人入口并停止例程调度等后台服务；聊天记录与记忆文件保留在 Host。",
                )
              : tr(
                  "机器人默认关闭。开启后在侧栏活动栏显示机器人入口，并在 Host 上启动例程调度等后台服务。",
                )
          }
          theme={theme}
        />
        <InlineError onRetry={onRetry} message={error} theme={theme} />
      </Section>
      {enabled ? defaults : null}
    </View>
  );
}
