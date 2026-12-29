import { useEffect } from "react";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  botSettings,
  DEFAULT_BOT_DEFAULTS,
  type BotDefaults,
  type BotSettingsValues,
} from "../../../shared/bots/bot";
import { I18nProvider } from "../../bots/i18n";
import { NewBotDefaults } from "../../bots/NewBotDefaults";
import { InlineError, SettingsAnchor } from "../components";
import { ChatArchiveSettings } from "./bots-chat-archive";
import { ScopeBadge } from "../scope-badge";
import { useSettingsDoc } from "../use-settings-doc";
import type { BotStats } from "./bots-tab";

export interface BotDetailsState {
  stats: BotStats | null | "error";
  saving: boolean;
  failed: boolean;
}

export function botStats(values: BotSettingsValues): BotStats {
  return {
    bots: values.bots.length,
    routines: values.bots.reduce(
      (count, bot) => count + bot.routines.filter((routine) => routine.enabled).length,
      0,
    ),
    teams: values.groups?.length ?? 0,
  };
}

/**
 * 读取机器人设置文档：上报概况，并提供新建默认值编辑区。
 * 只在机器人启用且打开「机器人」分页时挂载，避免常驻读取完整的机器人文档。
 */
export function BotsDetails({
  theme,
  host,
  onState,
}: {
  theme: PluginSurfaceProps["theme"];
  host: PluginSurfaceProps["host"];
  onState: (state: BotDetailsState | null) => void;
}) {
  const doc = useSettingsDoc(botSettings);
  const values = doc.values;
  const stats = values ? botStats(values) : null;
  const key = stats ? `${stats.bots}:${stats.routines}:${stats.teams}` : "";
  useEffect(() => {
    onState({ stats: doc.loadError ? "error" : stats, saving: doc.saving, failed: !!doc.error });
    // 只在数量或读写状态变化时上报，避免每次渲染触发父组件更新。
  }, [key, doc.loadError, doc.saving, doc.error, onState]);
  useEffect(() => () => onState(null), [onState]);

  if (!values)
    return <InlineError theme={theme} message={doc.loadError} onRetry={() => void doc.reload()} />;
  const defaults: BotDefaults = values.defaults ?? DEFAULT_BOT_DEFAULTS;
  return (
    <SettingsAnchor id="bot-defaults" theme={theme}>
      <I18nProvider>
        <NewBotDefaults
          disabled={doc.saving}
          localHost={host}
          defaults={defaults}
          trailing={<ScopeBadge scope="host" />}
          onChange={(patch) => {
            void doc.update((current) => ({
              defaults: { ...(current.defaults ?? DEFAULT_BOT_DEFAULTS), ...patch },
            }));
          }}
        />
      </I18nProvider>
      <ChatArchiveSettings
        enabled={values.chatArchive?.transcripts !== false}
        disabled={doc.saving}
        onToggle={(transcripts) => {
          void doc.update(() => ({ chatArchive: { transcripts } }));
        }}
      />
      <InlineError
        theme={theme}
        message={doc.error}
        onRetry={doc.canRetry ? doc.retry : undefined}
      />
    </SettingsAnchor>
  );
}
