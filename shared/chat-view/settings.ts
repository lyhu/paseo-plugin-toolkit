import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const languageModeSchema = z.enum(["auto", "zh-CN", "en-US"]);
export type LanguageMode = z.output<typeof languageModeSchema>;

export const chatViewSettings = defineSettings({
  id: "chat-view-display",
  scope: "host",
  version: 6,
  schema: z.object({
    quickQuestionsEnabled: z.boolean().default(true),
    stickyEnabled: z.boolean().default(true),
    readonlyMessagesEnabled: z.boolean().default(true),
    // Off until a model endpoint is configured: an unconfigured button must not look actionable.
    enhanceEnabled: z.boolean().default(false),
    language: languageModeSchema.default("zh-CN"),
  }),
  // v6 drops the Mermaid and compact-activity switches, now native in Paseo 0.18; unknown keys
  // in stored values are stripped by the schema.
  migrate: (values) => values,
});

export type ChatViewSettings = z.output<typeof chatViewSettings.schema>;
