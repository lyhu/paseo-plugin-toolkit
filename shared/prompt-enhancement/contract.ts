import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const PROJECT_KINDS = [
  "frontend",
  "backend",
  "cli",
  "library",
  "monorepo",
  "docs",
  "unknown",
] as const;
export const projectKindSchema = z.enum(PROJECT_KINDS);
export type ProjectKind = z.output<typeof projectKindSchema>;

/**
 * 从磁盘读到的事实。探针不记录读不到的结论：缺少清单表示 `unknown`，不是猜测。
 * 结论由模型给出，这里只承载证据。
 */
export const environmentProfileSchema = z.object({
  root: z.string(),
  projectKind: projectKindSchema,
  languages: z.array(z.string()),
  packageManagers: z.array(z.string()),
  frameworks: z.array(z.string()),
  commands: z.object({
    build: z.string().optional(),
    test: z.string().optional(),
    lint: z.string().optional(),
    typecheck: z.string().optional(),
  }),
  conventions: z.array(z.string()),
  constraints: z.array(z.string()),
  hotspots: z.array(
    z.object({
      path: z.string(),
      reason: z.string(),
    }),
  ),
  references: z.array(
    z.object({
      path: z.string(),
      excerpt: z.string(),
    }),
  ),
});
export type EnvironmentProfile = z.output<typeof environmentProfileSchema>;

export const MAX_RAW_CHARS = 20_000;
/** 只给模型的软提示。解析出的正文整段交付，永不被截断。 */
export const ENHANCE_TARGET_CHARS = 800;

/** 模型调用失败里可以稳定分类的那几类；其余失败统一走 `providerFailed` 的默认文案。 */
export const enhanceFailureKindSchema = z.enum([
  "http",
  "timeout",
  "truncatedOutput",
  "emptyResponse",
  "invalidResponse",
]);
export type EnhanceFailureKind = z.output<typeof enhanceFailureKindSchema>;

/**
 * 未增强结果的机器可读原因。服务端只回传数据，文案由客户端按当前语言渲染，
 * 这样同一条原因在两端只有一处措辞。
 */
export const enhanceReasonSchema = z.discriminatedUnion("code", [
  z.object({ code: z.literal("previewExpired") }),
  z.object({ code: z.literal("disabled") }),
  z.object({ code: z.literal("notConfigured") }),
  z.object({ code: z.literal("workspaceUnavailable") }),
  z.object({ code: z.literal("noBody") }),
  z.object({ code: z.literal("equivalent") }),
  z.object({ code: z.literal("requestFailed"), detail: z.string() }),
  z.object({
    code: z.literal("providerFailed"),
    detail: z.string(),
    kind: enhanceFailureKindSchema.optional(),
    status: z.number().optional(),
  }),
]);
export type EnhanceReason = z.output<typeof enhanceReasonSchema>;

const previewSchema = z.object({
  model: z.string(),
  fingerprint: z.string(),
  profileBytes: z.number(),
  references: z.array(z.object({ path: z.string(), bytes: z.number() })),
  /** 存在但未作为摘录发送的说明文档（链接、特殊文件、读取时被替换或为空）。 */
  skipped: z.array(z.string()).default([]),
});
export type EnhancePreview = z.output<typeof previewSchema>;
export const previewEnhanceRpc = defineRpc({
  name: "chat-view.enhance.preview",
  input: z.object({ workspaceId: z.string().min(1).optional() }),
  output: previewSchema,
});

export const enhanceRequestSchema = z.object({
  preview: z
    .object({
      fingerprint: z.string().length(64),
      exclude: z.array(z.string()).max(8),
      draftOnly: z.boolean(),
    })
    .optional(),
  raw: z.string().min(1).max(MAX_RAW_CHARS),
  /** 输入框属于运行中的 Agent 时存在。 */
  agentId: z.string().min(1).optional(),
  /** 草稿与新建工作区输入框没有工作区；此时使用主机默认模型。 */
  workspaceId: z.string().min(1).optional(),
});
export type EnhanceRequest = z.output<typeof enhanceRequestSchema>;

export const enhanceResultSchema = z.union([
  z.object({ enhanced: z.string(), applied: z.literal(true) }),
  z.object({ enhanced: z.string(), applied: z.literal(false), reason: enhanceReasonSchema }),
]);
export type EnhanceResult = z.output<typeof enhanceResultSchema>;

export const enhancePromptRpc = defineRpc({
  name: "chat-view.enhance.prompt",
  input: enhanceRequestSchema,
  output: enhanceResultSchema,
});
