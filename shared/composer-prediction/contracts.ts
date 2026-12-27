import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** 输入框预测文本的最大长度；与 Codex 一致，只接受单条用户消息建议。 */
export const PREDICTION_MAX_LENGTH = 4000;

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

export const dismissComposerPrediction = defineRpc({
  name: "composer-prediction.dismiss",
  input: agentScope.extend({ sourceTurnId: z.string().min(1) }),
  output: z.object({ dismissed: z.boolean() }),
});
