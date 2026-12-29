import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * 输入框预测文本的最大长度。预测应是一句简短的用户消息，且覆盖层只能显示输入框高度内的几行；
 * 超过上限的结果会被整体丢弃而不是截断，避免把半句话写成草稿。
 */
export const PREDICTION_MAX_LENGTH = 500;

export const composerPredictionSchema = z.object({
  text: z.string().trim().min(1).max(PREDICTION_MAX_LENGTH),
  sourceTurnId: z.string().min(1),
  generatedAt: z.string(),
});
export type ComposerPrediction = z.infer<typeof composerPredictionSchema>;

const agentScope = z.object({ agentId: z.string().min(1) });

/**
 * 订阅某个 Agent 的输入框预测：订阅时立即推送当前值，之后每次生成、忽略或失效都推送最新值
 * （`null` 表示没有可显示的预测）。由服务端推送，客户端无需轮询。
 */
export const watchComposerPrediction = defineSubscription({
  name: "composer-prediction.watch",
  input: agentScope,
  event: z.object({ prediction: composerPredictionSchema.nullable() }),
});

/**
 * 丢弃一条预测。`reason` 用于本机效果统计：`accepted` 按 Tab 接受，`dismissed` 按 Esc 忽略，
 * `typed` 用户直接输入覆盖了提示；缺省时只丢弃不计数（兼容旧客户端）。
 */
export const dismissComposerPrediction = defineRpc({
  name: "composer-prediction.dismiss",
  input: agentScope.extend({
    sourceTurnId: z.string().min(1),
    reason: z.enum(["accepted", "dismissed", "typed"]).optional(),
  }),
  output: z.object({ dismissed: z.boolean() }),
});

/**
 * 主动预判的结果：
 * - generated：已生成，通过 {@link watchComposerPrediction} 推送到输入框覆盖层；
 * - abstained：模型认为没有把握，主动不预测；failed：模型调用失败；
 * - busy：会话仍在运行；disabled：输入框预测已停用；unconfigured：未配置共用模型；
 * - no-context：当前会话还没有可用于预测的已完成轮次或文本。
 */
export const predictionRequestStatusSchema = z.enum([
  "generated",
  "abstained",
  "failed",
  "busy",
  "disabled",
  "unconfigured",
  "no-context",
]);
export type PredictionRequestStatus = z.infer<typeof predictionRequestStatusSchema>;

/**
 * 主动预判：用户点击输入框上方的「意图预判」按钮，针对该 Agent 最近一轮立即重新生成预测。
 * 等待生成结束后返回结果；预测本身仍经订阅推送，不在此返回正文。
 */
export const requestComposerPrediction = defineRpc({
  name: "composer-prediction.request",
  input: agentScope,
  output: z.object({ status: predictionRequestStatusSchema }),
});

const workspaceScope = z.object({ workspaceId: z.string().min(1) });

/**
 * 新建 Agent 草稿输入框的归属确认：多个 Host 都会加载插件，只有拥有该工作区的 Host
 * 才在草稿输入框上方挂载「意图预判」按钮。
 */
export const claimDraftPredictionWorkspace = defineRpc({
  name: "composer-prediction.draft.claim",
  input: workspaceScope,
  output: z.object({ claimed: z.boolean() }),
});

/**
 * 草稿输入框的主动预判：草稿还没有会话，改为根据该工作区最近的用户历史提问，
 * 预测新会话最可能发送的第一条消息。生成成功时直接返回正文，由客户端写入草稿（不发送）。
 * 不会返回 `busy`。
 */
export const requestDraftPrediction = defineRpc({
  name: "composer-prediction.draft.request",
  input: workspaceScope,
  output: z.object({
    status: predictionRequestStatusSchema,
    text: z.string().max(PREDICTION_MAX_LENGTH).optional(),
  }),
});

/** 客户端首次把某条预测显示出来时上报；同一条预测在服务端只计一次。 */
export const markComposerPredictionShown = defineRpc({
  name: "composer-prediction.shown",
  input: agentScope.extend({ sourceTurnId: z.string().min(1) }),
  output: z.object({ recorded: z.boolean() }),
});

const counter = z.number().int().nonnegative();

/**
 * 输入框预测的本机效果统计：只有次数，不含任何会话文本，保存在当前 Host。
 * - generated / abstained / failed：模型给出预测 / 主动不预测（含无效、过长、重复）/ 调用失败。
 * - shown / accepted / dismissed / typed：显示 / Tab 接受 / Esc 忽略 / 直接输入覆盖。
 * - sentUnchanged / sentEdited / sentReplaced：接受后下一条发送的消息与预测相同 / 修改过 / 基本重写。
 */
export const predictionStatsSchema = z.object({
  since: z.string(),
  generated: counter,
  abstained: counter,
  failed: counter,
  shown: counter,
  accepted: counter,
  dismissed: counter,
  typed: counter,
  sentUnchanged: counter,
  sentEdited: counter,
  sentReplaced: counter,
});
export type PredictionStats = z.infer<typeof predictionStatsSchema>;
export type PredictionStatKey = Exclude<keyof PredictionStats, "since">;

export const readComposerPredictionStats = defineRpc({
  name: "composer-prediction.stats.read",
  input: z.object({}),
  output: predictionStatsSchema,
});

export const resetComposerPredictionStats = defineRpc({
  name: "composer-prediction.stats.reset",
  input: z.object({}),
  output: predictionStatsSchema,
});
