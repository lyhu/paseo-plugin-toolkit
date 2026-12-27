import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * 过渡方案 A2（网页 DOM 注入「Fork对话」）定位到的 AI 回复：
 * `rowId` 为 Paseo 网页端时间线行的 `data-history-row-id`，`text` 为该回复的可见文本（用于兜底匹配）。
 * 上游提供回复操作接口后随 A2 一并移除；不传时行为与从最新进度分支完全一致。
 */
export const domReplyAnchorSchema = z.object({
  rowId: z.string().min(1).max(500),
  text: z.string().max(2_000).optional(),
});
export type DomReplyAnchor = z.output<typeof domReplyAnchorSchema>;

/**
 * 分支会话放在哪里，与原生分叉菜单的两项一致：
 * - `tab`：原工作区的新标签页（默认）；
 * - `workspace`：新建工作区——Git 项目切出新的 worktree，其他项目在同一目录新建工作区，
 *   不属于任何项目的会话放进宿主分配的独立目录。
 */
export const branchTargetSchema = z.enum(["tab", "workspace"]);
export type BranchTarget = z.output<typeof branchTargetSchema>;

/** 从指定会话的当前进度创建分支会话：同一 Provider 配置，继承全部可见消息；默认放在同一工作区。 */
export const createBranchChat = defineRpc({
  name: "branch-chat.create",
  input: z.object({
    sourceAgentId: z.string().min(1),
    /** 过渡方案 A2：只继承到该回复为止。 */
    domReplyAnchor: domReplyAnchorSchema.optional(),
    /** 不传时为 `tab`，与未区分目标时的行为一致。 */
    target: branchTargetSchema.optional(),
  }),
  output: z.object({
    agentId: z.string(),
    /** 分支会话所在的工作区；`target: "workspace"` 时为新建的工作区。 */
    workspaceId: z.string(),
    messageCount: z.number().int().nonnegative(),
  }),
});
