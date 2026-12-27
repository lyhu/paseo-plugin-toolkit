import { defineRpc } from "@getpaseo/plugin";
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

export const readComposerPrediction = defineRpc({
  name: "composer-prediction.read",
  input: agentScope,
  output: z.object({ prediction: composerPredictionSchema.nullable() }),
});

export const dismissComposerPrediction = defineRpc({
  name: "composer-prediction.dismiss",
  input: agentScope.extend({ sourceTurnId: z.string().min(1) }),
  output: z.object({ dismissed: z.boolean() }),
});
