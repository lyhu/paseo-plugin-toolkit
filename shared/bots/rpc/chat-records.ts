import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import {
  ChatArchiveStatsSchema,
  StoredBotChatMetaSchema,
  StoredChatMessageSchema,
} from "../chat-records";
import { BotId } from "./core";

/**
 * 读取某个机器人的会话账本：先与 Paseo 对账（最多等待片刻），再返回账本。
 * `reconciling` 为真表示对账仍在后台进行，客户端稍后再取一次即可看到补齐结果。
 */
export const botChatRecordsRpc = defineRpc({
  name: "bots.chats.records",
  input: z.object({ botId: BotId }),
  output: z.object({
    chats: z.array(StoredBotChatMetaSchema),
    reconciling: z.boolean().optional(),
  }),
});

/** 读取一条会话的账本条目；`messages` 为真时一并返回本地正文副本。 */
export const botChatRecordRpc = defineRpc({
  name: "bots.chats.record",
  input: z.object({
    botId: BotId,
    chatId: z.string().min(1).max(300),
    messages: z.boolean().optional(),
  }),
  output: z.object({
    chat: StoredBotChatMetaSchema.nullable(),
    messages: z.array(StoredChatMessageSchema).nullable(),
  }),
});

/** 会话存档统计（机器人诊断）。 */
export const botChatArchiveStatsRpc = defineRpc({
  name: "bots.chats.archive-stats",
  input: z.object({}),
  output: ChatArchiveStatsSchema,
});

/** 清除本机全部正文副本（账本保留，会话仍可按 id 从 Paseo 读取）。 */
export const botChatTranscriptsPurgeRpc = defineRpc({
  name: "bots.chats.purge-transcripts",
  input: z.object({}),
  output: z.object({ removed: z.number().int().nonnegative() }),
});
