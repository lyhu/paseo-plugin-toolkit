import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { displayModeSchema, paletteModeSchema } from "../compact/settings";

export const languageModeSchema = z.enum(["auto", "zh-CN", "en-US"]);
export type LanguageMode = z.output<typeof languageModeSchema>;

/**
 * Toolkit 全局宿主设置：集中保存各功能的启用开关与少量全局偏好。
 *
 * 保留历史 id `chat-view-display` 与既有字段名，以兼容用户已保存在宿主磁盘上的配置；
 * 新增字段只追加并提供默认值，迁移保持恒等，由 zod 默认值补齐缺失字段。
 * - v8：新增运行中边框、Markdown 查找预览、会话列表面板、归档新建四个开关（默认开启，
 *   与升级前行为一致）；机器人默认改为关闭（只影响尚未保存过该字段的配置）。
 * - v9：新增过渡方案 A2「Fork对话」开关（默认开启，仅桌面与浏览器），上游提供回复操作接口后关闭并移除。
 * - v10：新增「DSH 计划模式默认关闭」开关（默认开启）。
 * - v11：新增「输入框预测」开关（默认开启，依赖共享 AI 模型，仅桌面与浏览器）。
 * - v12：新增「主机印章」开关（默认开启，仅桌面与浏览器）。
 */
export const toolkitSettings = defineSettings({
  id: "chat-view-display",
  scope: "host",
  version: 12,
  schema: z.object({
    botsEnabled: z.boolean().default(false),
    quickQuestionsEnabled: z.boolean().default(true),
    composerPredictionEnabled: z.boolean().default(true),
    compactEnabled: z.boolean().default(true),
    compactDisplayMode: displayModeSchema.default("folded"),
    compactPalette: paletteModeSchema.default("vivid"),
    stickyEnabled: z.boolean().default(true),
    readonlyMessagesEnabled: z.boolean().default(true),
    enhanceEnabled: z.boolean().default(true),
    runningBorderEnabled: z.boolean().default(true),
    hostSealEnabled: z.boolean().default(true),
    markdownFindEnabled: z.boolean().default(true),
    sessionListEnabled: z.boolean().default(true),
    archiveNewEnabled: z.boolean().default(true),
    branchFromReplyEnabled: z.boolean().default(true),
    dshPlanModeDefaultOffEnabled: z.boolean().default(true),
    language: languageModeSchema.default("zh-CN"),
  }),
  migrate: (values) => values,
});

export type ToolkitSettings = z.output<typeof toolkitSettings.schema>;

/** Toolkit 全局设置中的布尔开关字段。 */
export type ToolkitSwitchKey = {
  [K in keyof ToolkitSettings]: ToolkitSettings[K] extends boolean ? K : never;
}[keyof ToolkitSettings];

/** @deprecated 历史名称，请使用 {@link toolkitSettings}。 */
export const chatViewSettings = toolkitSettings;
/** @deprecated 历史名称，请使用 {@link ToolkitSettings}。 */
export type ChatViewSettings = ToolkitSettings;

export const pluginSettings = toolkitSettings;
export type PluginSettings = ToolkitSettings;
