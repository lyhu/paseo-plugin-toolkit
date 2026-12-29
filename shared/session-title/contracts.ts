import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { validManualTitle } from "./title";
export { titleLength, validTitle } from "./title";
import { z } from "zod";

export const sessionTitleSettings = defineSettings({
  id: "session-title",
  scope: "host",
  version: 1,
  schema: z.object({
    enabled: z.boolean().default(true),
    rounds: z.number().int().min(1).max(20).default(5),
    maxLength: z.number().int().min(1).max(100).default(30),
  }),
});
export type TitleSettings = z.output<typeof sessionTitleSettings.schema>;
/** 会话列表置顶会话的上限；超出时丢弃最早置顶的会话。 */
export const MAX_PINNED_SESSIONS = 500;
/**
 * 「会话列表」面板的置顶会话，按 Host 保存（与项目、工作区置顶一样跨设备共享）。
 * 会话 ID 在 Host 内唯一，因此不按工作区分组；越靠前越晚置顶。
 */
export const sessionPinSettings = defineSettings({
  id: "session-pins",
  scope: "host",
  version: 1,
  schema: z.object({
    agentIds: z.array(z.string().min(1).max(512)).max(MAX_PINNED_SESSIONS).default([]),
  }),
});
export const analysisSchema = z.object({
  summary: z.string().trim().min(1).max(12000),
  title: z.string().trim().min(1).max(400),
  changed: z.boolean(),
  reason: z.string().trim().min(1).max(2000),
});
export type Analysis = z.infer<typeof analysisSchema>;
export const resultSchema = z.object({
  id: z.string(),
  agentId: z.string(),
  workspaceId: z.string().nullable(),
  previousTitle: z.string().nullable(),
  fingerprint: z.string(),
  messages: z.number().int(),
  through: z.number().int(),
  at: z.string(),
  epoch: z.string().optional(),
  archivedAt: z.string().nullable().optional(),
  retryable: z.boolean().optional(),
  applied: z.boolean().default(false),
  analysis: analysisSchema,
});
export type TitleResult = z.infer<typeof resultSchema>;
const feedbackSchema = z.enum([
  "unchanged",
  "summary",
  "changed",
  "empty",
  "config",
  "timeout",
  "write",
  "invalid",
]);
/** 根因链中的一环（已脱敏、截断）。 */
export const failureCauseSchema = z.object({ name: z.string(), message: z.string() });
export type TitleFailureCause = z.infer<typeof failureCauseSchema>;
/** 失败任务的精简诊断，随任务持久化；完整记录按 id 从失败日志读取。 */
const jobFailureSchema = z.object({
  id: z.string(),
  reason: z.string(),
  stage: z.string(),
  causes: z.array(failureCauseSchema).max(5).default([]),
});
export const jobSchema = z.object({
  id: z.string(),
  source: z.enum(["automatic", "command", "archive"]).default("command"),
  phase: z.enum(["queued", "reading", "summarizing", "applying", "done", "error", "canceled"]),
  at: z.string().optional(),
  feedback: feedbackSchema.optional(),
  completed: z.number(),
  total: z.number(),
  error: z.string().nullable(),
  failure: jobFailureSchema.optional(),
  result: resultSchema.nullable(),
});
export type TitleJob = z.infer<typeof jobSchema>;
export function isWorkingPhase(phase?: TitleJob["phase"] | null) {
  return (
    phase === "queued" || phase === "reading" || phase === "summarizing" || phase === "applying"
  );
}
export function working(job: TitleJob | null | undefined) {
  return isWorkingPhase(job?.phase);
}
const scope = z.object({ agentId: z.string().min(1) });
const workspaceScope = scope.extend({ workspaceId: z.string().min(1) });
export const renameTitle = defineRpc({
  name: "session-title.rename",
  input: workspaceScope.extend({
    previousTitle: z.string().nullable(),
    title: z
      .string()
      .refine(validManualTitle)
      .transform((value) => value.trim()),
  }),
  output: z.object({ renamed: z.boolean() }),
});
export const deleteSession = defineRpc({
  name: "session-title.delete",
  input: workspaceScope.extend({
    previousTitle: z.string().nullable(),
    confirmed: z.literal(true),
  }),
  output: z.object({ deleted: z.boolean() }),
});
export const startTitle = defineRpc({
  name: "session-title.start",
  input: scope.extend({
    expectedTitle: z.string().nullable().optional(),
    workspaceId: z.string().nullable().optional(),
  }),
  output: jobSchema,
});
export const readTitle = defineRpc({
  name: "session-title.read",
  input: scope,
  output: z.object({
    job: jobSchema.nullable(),
    result: resultSchema.nullable(),
    protected: z.boolean(),
    rounds: z.number().int(),
    history: z.array(jobSchema).default([]),
    error: z.string().nullable(),
  }),
});
export const cancelTitle = defineRpc({
  name: "session-title.cancel",
  input: scope.extend({ jobId: z.string().optional() }),
  output: z.object({ canceled: z.boolean() }),
});
export const applyTitle = defineRpc({
  name: "session-title.apply",
  input: scope.extend({ resultId: z.string() }),
  output: z.object({ applied: z.boolean() }),
});
export const archiveTitle = defineRpc({
  name: "session-title.archive",
  input: scope,
  output: z.object({ archived: z.boolean() }),
});
export const queueClearTitle = defineRpc({
  name: "session-title.queue-clear",
  input: scope,
  output: jobSchema,
});
export const countSessionTurns = defineRpc({
  name: "session-title.turns",
  input: scope.extend({ workspaceId: z.string().min(1) }),
  output: z.object({ count: z.number().int().nonnegative().nullable() }),
});
export const resumeTitles = defineRpc({
  name: "session-title.resume",
  input: z.object({}),
  output: z.object({ resumed: z.number() }),
});
export const listTitles = defineRpc({
  name: "session-title.list",
  input: z.object({ workspaceId: z.string().min(1) }),
  output: z.array(
    z.object({
      agentId: z.string(),
      title: z.string().nullable(),
      archived: z.boolean(),
      runs: z.number(),
      at: z.string().nullable(),
      phase: jobSchema.shape.phase.nullable(),
      jobId: z.string().optional(),
      source: jobSchema.shape.source.optional(),
      feedback: feedbackSchema.optional(),
      /** 失败任务的脱敏文案。 */
      error: z.string().nullable().optional(),
      /** 失败日志记录 ID，用于「查看原因」。 */
      failureId: z.string().optional(),
    }),
  ),
});
export const titleFailureDetailSchema = z.object({
  agentId: z.string(),
  jobId: z.string(),
  failureId: z.string().nullable(),
  at: z.string().nullable(),
  source: jobSchema.shape.source,
  stage: z.string().nullable(),
  reason: z.string().nullable(),
  message: z.string().nullable(),
  causes: z.array(failureCauseSchema),
  advice: z.string(),
  durationMs: z.number().nullable(),
  model: z.string().nullable(),
  endpoint: z.string().nullable(),
  plugin: z.string().nullable(),
  platform: z.string().nullable(),
  logFile: z.string(),
  /** 失败日志中是否找到对应完整记录（轮转后可能找不到）。 */
  logged: z.boolean(),
  /** 供「复制诊断信息」使用的脱敏 JSON。 */
  diagnostic: z.string(),
});
export type TitleFailureDetail = z.infer<typeof titleFailureDetailSchema>;
/** 读取一次命名失败的详细原因。 */
export const readTitleFailure = defineRpc({
  name: "session-title.failure",
  input: scope.extend({ jobId: z.string().min(1) }),
  output: titleFailureDetailSchema,
});
