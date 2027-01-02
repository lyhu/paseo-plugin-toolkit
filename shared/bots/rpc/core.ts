import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { BotSchema } from "../bot";

export const BotId = z.string().regex(/^[a-z0-9-]+$/);
/** "MEMORY.md" or a topic file such as "projects.md" (stored under memory/). */
export const MemoryFileName = z.string().regex(/^[A-Za-z0-9 ._-]+\.md$/);
export const SkillName = z
  .string()
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/)
  .refine((id) => id !== "." && id !== "..", "Invalid skill name");

/**
 * Creates (if needed) the Bots project folder and this bot's folder inside it.
 * `root` backs the Bots project, `path` the bot's workspace.
 */
export const ensureBotHomeRpc = defineRpc({
  name: "bots.ensure-home",
  input: z.object({ botId: BotId }),
  output: z.object({ root: z.string(), path: z.string() }),
});

/** 删除 Bot 前的影响说明：本机会留下哪些数据、Paseo 里有多少会话。 */
export const botDataSummaryRpc = defineRpc({
  name: "bots.data.summary",
  input: z.object({ botId: BotId }),
  output: z.object({
    folder: z.string(),
    folderExists: z.boolean(),
    files: z.number(),
    bytes: z.number(),
    partial: z.boolean(),
    archivedChats: z.number(),
    journal: z.boolean(),
    chats: z.number().nullable(),
    running: z.number().nullable(),
  }),
});

/** 把已删除 Bot 的本机数据移入回收站；Bot 仍存在或有会话在运行时拒绝。 */
export const botDataCleanupRpc = defineRpc({
  name: "bots.data.cleanup",
  input: z.object({ botId: BotId }),
  output: z.object({
    trash: z.string().nullable(),
    moved: z.array(z.enum(["folder", "journal", "chats"])),
  }),
});

/**
 * Bots 输入框发消息前调用：会话开始后人设/常驻指令或记忆被改过时，返回要加在消息前的
 * 上下文更新；没有变化或不是 Bot 会话时为 null。
 * `defer` 为 true 时只读取不推进账本，并在 `token` 中返回确认凭据，客户端发送成功后须调用
 * {@link chatContextNoteAckRpc}；不传 `defer` 保持旧语义（立即推进账本、不返回 token）。
 */
export const chatContextNoteRpc = defineRpc({
  name: "bots.chat.context-note",
  input: z.object({
    agentId: z.string().min(1).max(200),
    defer: z.boolean().optional(),
  }),
  output: z.object({ note: z.string().nullable(), token: z.string().nullable().optional() }),
});

/** 客户端确认带上下文更新的消息已成功发出后调用，按 token 推进账本（幂等）。 */
export const chatContextNoteAckRpc = defineRpc({
  name: "bots.chat.context-note.ack",
  input: z.object({
    agentId: z.string().min(1).max(200),
    token: z.string().min(1).max(100),
  }),
  output: z.object({ acked: z.boolean() }),
});

/** Sent by the app on start so the daemon side can run routines. */
export const helloRpc = defineRpc({
  name: "bots.hello",
  input: z.object({}),
  output: z.object({ scheduler: z.boolean() }),
});

const PromptSectionSchema = z.object({ title: z.string(), text: z.string() });

/** The bot's system prompt as it would be sent now, with its memory and skills; `message` (a new chat's first) picks its playbooks. */
export const systemPromptRpc = defineRpc({
  name: "bots.system-prompt",
  input: z.object({
    bot: BotSchema,
    local: z.boolean(),
    message: z.string().max(100_000).optional(),
  }),
  output: z.object({ systemPrompt: z.string(), sections: z.array(PromptSectionSchema) }),
});
