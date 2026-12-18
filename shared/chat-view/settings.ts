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
    quickQuestionsEnabled: z.boolean().default(true),
    compactEnabled: z.boolean().default(false),
    compactDisplayMode: displayModeSchema.default("folded"),
    compactPalette: paletteModeSchema.default("vivid"),
    stickyEnabled: z.boolean().default(true),
    readonlyMessagesEnabled: z.boolean().default(true),
    // Off until a model endpoint is configured: an unconfigured button must not look actionable.
    enhanceEnabled: z.boolean().default(false),
    language: languageModeSchema.default("zh-CN"),
  }),
  migrate: (values) => values,
});

export type ChatViewSettings = z.output<typeof chatViewSettings.schema>;
