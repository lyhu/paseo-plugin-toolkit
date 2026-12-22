import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { displayModeSchema, paletteModeSchema } from "../compact/settings";

export const languageModeSchema = z.enum(["auto", "zh-CN", "en-US"]);
export type LanguageMode = z.output<typeof languageModeSchema>;

/**
 * 全局插件宿主设置。保留历史 id `chat-view-display` 以兼容用户已保存在宿主磁盘上的配置。
 */
export const chatViewSettings = defineSettings({
  id: "chat-view-display",
  scope: "host",
  version: 7,
  schema: z.object({
    botsEnabled: z.boolean().default(true),
    quickQuestionsEnabled: z.boolean().default(true),
    compactEnabled: z.boolean().default(true),
    compactDisplayMode: displayModeSchema.default("folded"),
    compactPalette: paletteModeSchema.default("vivid"),
    stickyEnabled: z.boolean().default(true),
    readonlyMessagesEnabled: z.boolean().default(true),
    enhanceEnabled: z.boolean().default(true),
    language: languageModeSchema.default("zh-CN"),
  }),
  migrate: (values) => values,
});

export type ChatViewSettings = z.output<typeof chatViewSettings.schema>;

export const pluginSettings = chatViewSettings;
export type PluginSettings = ChatViewSettings;
