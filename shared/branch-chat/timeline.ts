import { z } from "zod";

/**
 * 分支对话（Branch chat）的时间线与元数据约定。
 *
 * Paseo 原生「分叉消息」把历史打包为 `chat_history` 文本附件，插件无法改写其呈现；
 * Toolkit 的「Fork对话」改为把继承的消息逐条写入新会话的时间线（插件条目），
 * 由插件渲染器按原生消息样式平铺显示，并在末尾放置「从聊天中继续」分隔线。
 */

/** Toolkit 在 Paseo 中的安装标识符，时间线插件条目以此识别归属。 */
export const BRANCH_PLUGIN_ID = "toolkit";

/** 单条继承消息：用户提问或助手回复。 */
export const BRANCH_MESSAGE_KIND = "branch-message";
export const BRANCH_MESSAGE_VERSION = 1;

/** 继承内容的分隔标记：顶部「更早消息未显示」提示或末尾「从聊天中继续」。 */
export const BRANCH_MARKER_KIND = "branch-marker";
export const BRANCH_MARKER_VERSION = 1;

/** 写在分支会话上的元数据键，记录来源会话与继承规模。 */
export const BRANCH_METADATA_KEY = "toolkit.branch";

export const branchRoleSchema = z.enum(["user", "assistant"]);
export type BranchRole = z.output<typeof branchRoleSchema>;

export const branchMessageDataSchema = z.object({
  branchId: z.string(),
  role: branchRoleSchema,
  text: z.string(),
  /** 原文超过单条时间线条目上限时为 true，显示内容仅为开头部分。 */
  truncated: z.boolean().optional(),
});
export type BranchMessageData = z.output<typeof branchMessageDataSchema>;

export const branchMarkerDataSchema = z.object({
  branchId: z.string(),
  variant: z.enum(["omitted", "continue"]),
  sourceAgentId: z.string(),
  sourceWorkspaceId: z.string().nullable(),
  sourceTitle: z.string().nullable(),
  /** 平铺显示的继承消息条数。 */
  shown: z.number().int().nonnegative(),
  /** 因数量上限未平铺显示的更早消息条数（模型上下文仍按预算包含）。 */
  omitted: z.number().int().nonnegative(),
});
export type BranchMarkerData = z.output<typeof branchMarkerDataSchema>;

export const branchMetadataSchema = z.object({
  version: z.literal(1),
  branchId: z.string(),
  sourceAgentId: z.string(),
  sourceTitle: z.string().nullable(),
  messageCount: z.number().int().nonnegative(),
  createdAt: z.string(),
});
export type BranchMetadata = z.output<typeof branchMetadataSchema>;
