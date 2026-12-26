import type { EnhanceReason } from "../../../shared/chat-view/enhance";
import { t, type SupportedLocale } from "../../../shared/chat-view/i18n";

/** 客户端唯一的增强文案出口：结果原因 → 当前语言的一句话。 */
export function enhanceReasonMessage(locale: SupportedLocale, reason: EnhanceReason): string {
  switch (reason.code) {
    case "previewExpired":
      return t(locale, "enhance.expired");
    case "disabled":
      return t(locale, "enhance.reason.disabled");
    case "notConfigured":
      return t(locale, "enhance.reason.notConfigured");
    case "workspaceUnavailable":
      return t(locale, "enhance.reason.workspaceUnavailable");
    case "noBody":
      return t(locale, "enhance.reason.noBody");
    case "equivalent":
      return t(locale, "enhance.reason.equivalent");
    case "requestFailed":
      return reason.detail.trim()
        ? reason.detail
        : t(locale, "enhance.reason.providerFailed", { detail: reason.detail });
    case "providerFailed":
      switch (reason.kind) {
        case "http":
          return t(locale, "enhance.failure.http", {
            status: reason.status ?? "?",
            detail: reason.detail,
          });
        case "timeout":
          return t(locale, "enhance.failure.timeout", { ms: reason.detail });
        case "truncatedOutput":
          return t(locale, "enhance.failure.truncatedOutput");
        case "emptyResponse":
          return t(locale, "enhance.failure.emptyResponse");
        case "invalidResponse":
          return t(locale, "enhance.failure.invalidResponse");
        default:
          return t(locale, "enhance.reason.providerFailed", { detail: reason.detail });
      }
  }
}
