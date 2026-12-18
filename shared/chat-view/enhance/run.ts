import { ProviderFailure } from "../../models/failure";
import type { EnhanceReason, EnhanceResult, EnvironmentProfile } from "./contract";
import { normalizeRaw } from "./normalize";
import { parseEnhanceOutput } from "./parse";
import { buildEnhanceMessages, type EnhanceMessage } from "./prompt";
import { notAppliedResult } from "./result";

/** 外部世界接入的唯一 seam：替换它，核心逻辑无需改动。 */
export interface EnhanceProvider {
  complete(messages: EnhanceMessage[]): Promise<string>;
}

export interface EnhanceRunInput {
  raw: string;
  profile: EnvironmentProfile;
  provider: EnhanceProvider;
}

/** 跑一次增强：规范化原文 → 调模型 → 解析正文。所有失败都带原因返回，不抛异常。 */
export async function runEnhancement(input: EnhanceRunInput): Promise<EnhanceResult> {
  const original = normalizeRaw(input.raw);
  let completion: string;
  try {
    completion = await input.provider.complete(
      buildEnhanceMessages({ raw: original, profile: input.profile }),
    );
  } catch (error) {
    return notAppliedResult(original, describeFailure(error));
  }
  return parseEnhanceOutput(completion, original);
}

/** 把模型调用的失败归为可分类的原因；文案留到客户端按语言渲染。 */
function describeFailure(error: unknown): EnhanceReason {
  if (error instanceof ProviderFailure) {
    switch (error.kind) {
      case "http":
        return {
          code: "providerFailed",
          kind: "http",
          detail: error.detail,
          ...(error.status === undefined ? {} : { status: error.status }),
        };
      case "timeout":
        return { code: "providerFailed", kind: "timeout", detail: error.detail };
      case "truncatedOutput":
        return { code: "providerFailed", kind: "truncatedOutput", detail: error.detail };
      case "emptyResponse":
        return { code: "providerFailed", kind: "emptyResponse", detail: error.detail };
      case "invalidResponse":
        return { code: "providerFailed", kind: "invalidResponse", detail: error.detail };
      default:
        return { code: "providerFailed", detail: error.message };
    }
  }
  return { code: "providerFailed", detail: error instanceof Error ? error.message : String(error) };
}
