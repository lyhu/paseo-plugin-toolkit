import type { EnhanceReason, EnhanceResult } from "./contract";

/** 未增强（失败或等价）的统一结果：原文不动，并带上机器可读的原因。 */
export function notAppliedResult(raw: string, reason: EnhanceReason): EnhanceResult {
  return { enhanced: raw, applied: false, reason };
}
