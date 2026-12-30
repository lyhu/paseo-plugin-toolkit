/**
 * 提示词增强对外只暴露这份接口：RPC 契约、结果类型与构造器、一次运行入口。
 * 提示词拼装、策略推导、解析与规范化都是实现细节，测试也穿过 `runEnhancement`
 * 这个 seam（换一个 fake provider）来观察。
 */
export {
  ENHANCE_TARGET_CHARS,
  MAX_RAW_CHARS,
  previewEnhanceRpc,
  enhancePromptRpc,
  enhanceReasonSchema,
  enhanceRequestSchema,
  enhanceResultSchema,
  environmentProfileSchema,
  projectKindSchema,
} from "./contract";
export type {
  EnhanceFailureKind,
  EnhanceReason,
  EnhancePreview,
  EnhanceRequest,
  EnhanceResult,
  EnvironmentProfile,
  ProjectKind,
} from "./contract";
export type { EnhanceMessage } from "./prompt";
export { notAppliedResult } from "./result";
export { runEnhancement } from "./run";
export type { EnhanceProvider, EnhanceRunInput } from "./run";
