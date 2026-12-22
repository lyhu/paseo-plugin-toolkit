import { paletteModeSchema, displayModeSchema } from "../compact/settings";
import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const languageModeSchema = z.enum(["auto", "zh-CN", "en-US"]);
export type LanguageMode = z.output<typeof languageModeSchema>;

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
