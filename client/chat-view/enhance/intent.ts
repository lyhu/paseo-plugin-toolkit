import { MAX_RAW_CHARS, type EnhanceRequest } from "../../../shared/chat-view/enhance";
import { t, type SupportedLocale } from "../../../shared/chat-view/i18n";
import { enhanceReasonMessage } from "./present";
import type { EnhanceScope, EnhanceSession } from "./session";

/** 两个入口的意图：按钮拿输入框当前文本，`/enhance` 拿命令参数。 */
export type EnhanceIntent = { kind: "button"; prompt: string } | { kind: "slash"; args: string };

export type EnhanceProblem = "empty" | "tooLong";

/** 两条入口共用的输入校验：空文本或超过上限。 */
export function enhanceProblem(text: string): EnhanceProblem | undefined {
  if (!text.trim()) return "empty";
  if (text.length > MAX_RAW_CHARS) return "tooLong";
  return undefined;
}

/** 校验问题的唯一措辞处；按钮用它做超长提示，斜杠命令用它报错。 */
export function enhanceProblemMessage(locale: SupportedLocale, problem: EnhanceProblem): string {
  return problem === "tooLong"
    ? t(locale, "enhance.tooLongInput", { limit: MAX_RAW_CHARS })
    : t(locale, "enhance.commandUsage");
}

export type EnhanceNoticeLevel = "info" | "error";

export interface EnhanceSubmitOptions {
  session: EnhanceSession;
  locale: SupportedLocale;
  scope?: EnhanceScope;
  preview?: EnhanceRequest["preview"];
  /** 提示出口：按钮用 toast；斜杠命令用可用的 toast，没有时抛出。 */
  notify(level: EnhanceNoticeLevel, message: string): void;
  /** 真正发起请求前的等待；`/enhance` 用它等宿主清空输入框。 */
  beforeRun?: () => Promise<void>;
}

/**
 * 按钮与 `/enhance` 的唯一编排入口：校验 → 发起增强 → 把结果翻成提示。
 * 成功时不提示（输入框本身已经变了），按钮继续编辑造成的 stale 也保持静默。
 */
export async function submitEnhanceIntent(
  intent: EnhanceIntent,
  options: EnhanceSubmitOptions,
): Promise<void> {
  const { locale } = options;
  const text = intent.kind === "slash" ? intent.args.trim() : intent.prompt;
  const problem = enhanceProblem(text);
  if (problem) {
    options.notify("error", enhanceProblemMessage(locale, problem));
    return;
  }
  await options.beforeRun?.();
  const outcome = await options.session.run({
    request: text,
    ...(options.preview ? { preview: options.preview } : {}),
    ...(intent.kind === "slash" ? { before: text } : {}),
    ...(options.scope ? { scope: options.scope } : {}),
  });
  switch (outcome.kind) {
    case "applied":
      return;
    case "stale":
      // 按钮入口下用户继续编辑是正常取舍，保持静默；斜杠命令已经把文本清掉，要明确告知。
      if (intent.kind === "slash") options.notify("error", t(locale, "enhance.staleNotice"));
      return;
    case "notApplied":
      options.notify(
        outcome.reason.code === "equivalent" ? "info" : "error",
        enhanceReasonMessage(locale, outcome.reason),
      );
      return;
  }
}
