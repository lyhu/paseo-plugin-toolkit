import { z } from "zod";

/**
 * 机器人会话存档（v2）。
 *
 * - 归属账本 `index.json`：记录每个机器人拥有哪些 Paseo Agent，以及它们是否仍出现在
 *   Paseo 列表中。Paseo 移除项目后会话只是从列表中「脱离」，按 id 仍能读取完整时间线，
 *   因此账本是第一道兜底。
 * - 正文副本 `transcripts/<chatId>.json`：只保留用户与助手的正文（不含推理、工具调用与
 *   附件原始数据），在 Paseo 也读不到该会话时只读展示。
 */
export const StoredChatMessageSchema = z.object({
  id: z.string().min(1).max(300),
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  at: z.string().nullable().optional(),
  /** Paseo 时间线序号：只读视图沿用在线会话的行键，书签仍能对应。 */
  seq: z.number().int().nonnegative().optional(),
  turnId: z.string().max(300).optional(),
});

export type StoredChatMessage = z.infer<typeof StoredChatMessageSchema>;

/**
 * - `listed`：Paseo 列表仍返回该会话（进行中或已归档）。
 * - `detached`：项目或工作区被移除，列表不再返回，但按 id 仍能读取 Paseo 时间线。
 * - `gone`：Paseo 也读不到，只剩本地正文副本。
 */
export const ChatPresenceSchema = z.enum(["listed", "detached", "gone"]);
export type ChatPresence = z.infer<typeof ChatPresenceSchema>;

export const TranscriptStateSchema = z.enum(["none", "partial", "complete"]);
export type TranscriptState = z.infer<typeof TranscriptStateSchema>;

export const TranscriptInfoSchema = z.object({
  state: TranscriptStateSchema,
  capturedAt: z.string().nullable(),
  /** 抓取时 Paseo 报告的最近活动时间；之后再有活动就需要补齐。 */
  activityAt: z.string().nullable(),
  /** 超过上限时丢弃了最早的消息。 */
  truncated: z.boolean(),
});

export type TranscriptInfo = z.infer<typeof TranscriptInfoSchema>;

export const EMPTY_TRANSCRIPT_INFO: TranscriptInfo = {
  state: "none",
  capturedAt: null,
  activityAt: null,
  truncated: false,
};

export const StoredBotChatMetaSchema = z.object({
  id: z.string().min(1).max(300),
  botId: z.string().min(1).max(200),
  title: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archivedAt: z.string().nullable().optional(),
  workspaceId: z.string().nullable().optional(),
  provider: z.string().optional(),
  cwd: z.string().optional(),
  lastUserMessageAt: z.string().nullable().optional(),
  lastActivityAt: z.string().nullable().optional(),
  status: z.string().optional(),
  /** 最后一条消息的短预览，便于列表展示。 */
  preview: z.string().optional(),
  presence: ChatPresenceSchema.default("listed"),
  /** 最近一次出现在 Paseo 列表中的时间。 */
  lastSeenAt: z.string().nullable().default(null),
  /** 最近一次按 id 探测的时间，与 `probeStreak` 一起决定退避。 */
  lastProbedAt: z.string().nullable().default(null),
  probeStreak: z.number().int().nonnegative().default(0),
  messageCount: z.number().int().nonnegative().default(0),
  transcript: TranscriptInfoSchema.default(EMPTY_TRANSCRIPT_INFO),
});

export type StoredBotChatMeta = z.infer<typeof StoredBotChatMetaSchema>;

export const StoredBotChatSchema = StoredBotChatMetaSchema.extend({
  messages: z.array(StoredChatMessageSchema),
});

export type StoredBotChat = z.infer<typeof StoredBotChatSchema>;

/** `chats/<botId>/index.json`。 */
export const ChatLedgerSchema = z.object({
  version: z.literal(2),
  chats: z.array(StoredBotChatMetaSchema),
});

export type ChatLedger = z.infer<typeof ChatLedgerSchema>;

/** `chats/<botId>/transcripts/<chatId>.json`：自带元数据，账本损坏时可据此重建。 */
export const ChatTranscriptSchema = z.object({
  version: z.literal(2),
  chat: StoredBotChatMetaSchema,
  messages: z.array(StoredChatMessageSchema),
});

export type ChatTranscript = z.infer<typeof ChatTranscriptSchema>;

/** v1 未发布格式：`$PASEO_HOME/toolkit/bots/chats/<botId>.json`，启动时迁移到 v2。 */
export const LegacyChatDocumentSchema = z.object({
  version: z.literal(1),
  chats: z.array(
    z
      .object({
        id: z.string().min(1).max(300),
        title: z.string().nullable(),
        createdAt: z.string(),
        updatedAt: z.string(),
        messages: z.array(StoredChatMessageSchema),
      })
      .passthrough(),
  ),
});

/** 一次性导入脚本留下的待合并文件：`chats/<botId>/pending-import.json`。 */
export const PendingImportSchema = z.object({
  version: z.literal(1),
  chats: z.array(
    z.object({
      id: z.string().min(1).max(300),
      title: z.string().nullable().optional(),
      provider: z.string().optional(),
      cwd: z.string().optional(),
      workspaceId: z.string().nullable().optional(),
      createdAt: z.string(),
      updatedAt: z.string(),
      archivedAt: z.string().nullable().optional(),
      lastUserMessageAt: z.string().nullable().optional(),
      lastActivityAt: z.string().nullable().optional(),
    }),
  ),
});

export type PendingImport = z.infer<typeof PendingImportSchema>;

/** 存档的整体统计，供机器人诊断展示。 */
export const ChatArchiveStatsSchema = z.object({
  enabled: z.boolean(),
  bots: z.number().int().nonnegative(),
  chats: z.number().int().nonnegative(),
  detached: z.number().int().nonnegative(),
  gone: z.number().int().nonnegative(),
  transcripts: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  corrupt: z.number().int().nonnegative(),
  lastError: z.string().nullable(),
});

export type ChatArchiveStats = z.infer<typeof ChatArchiveStatsSchema>;

/** 会话存档目录名，位于机器人数据目录 `$PASEO_HOME/plugin-data/toolkit-bots/` 下。 */
export const BOT_CHATS_FOLDER = "chats";
/** v1 的旧目录（相对 `$PASEO_HOME`）。 */
export const LEGACY_BOT_CHATS_DIR = ["toolkit", "bots", "chats"] as const;
