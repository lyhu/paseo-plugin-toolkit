import { useEffect, useRef } from "react";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  botSettings,
  DEFAULT_BOT_DEFAULTS,
  type BotDefaults,
  type BotSettingsValues,
} from "../../../shared/bots/bot";
import { I18nProvider } from "../../bots/i18n";
import { NewBotDefaults } from "../../bots/NewBotDefaults";
import { SettingsAnchor } from "../components";
import { ScopeBadge } from "../scope-badge";
import { useSettingsDoc } from "../use-settings-doc";
import type { BotStats } from "./bots-tab";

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
  onStats,
}: {
  theme: PluginSurfaceProps["theme"];
  host: PluginSurfaceProps["host"];
  onStats: (stats: BotStats | null) => void;
}) {
  const doc = useSettingsDoc(botSettings);
  const values = doc.values;
  const onStatsRef = useRef(onStats);
  onStatsRef.current = onStats;
  const stats = values ? botStats(values) : null;
  const key = stats ? `${stats.bots}:${stats.routines}:${stats.teams}` : "";
  useEffect(() => {
    onStatsRef.current(stats);
    // 只在数量变化时上报，避免每次渲染触发父组件更新。
  }, [key]);
  useEffect(() => () => onStatsRef.current(null), []);

  if (!values) return null;
  const defaults: BotDefaults = values.defaults ?? DEFAULT_BOT_DEFAULTS;
  return (
    <SettingsAnchor id="bot-defaults" theme={theme}>
      <I18nProvider>
        <NewBotDefaults
          localHost={host}
          defaults={defaults}
          trailing={<ScopeBadge scope="host" />}
          onChange={(patch) => {
            void doc.update({ defaults: { ...defaults, ...patch } });
          }}
        />
      </I18nProvider>
    </SettingsAnchor>
  );
}
