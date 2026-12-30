import type { TitleJob, TitleResult, TitleSettings } from "../../../shared/session-title/contracts";
import { ProviderFailure } from "../../../shared/models/failure";
import { isSameTitle } from "../../../shared/session-title/title";
import type { ChatClient } from "../../models/chat-client";
import type { ModelStore } from "../../models/storage";
import { TITLE_MESSAGES, TitleFailureError, type TitleFailureStage } from "../errors";
import type { TitleFailureEvent } from "../failure-log";
import type { renameSession } from "../rename";
import type { TitleState, TitleStore } from "../storage";

/** 命名服务构造参数。 */
export type TitleServiceOptions = {
  store: TitleStore;
  models: Pick<ModelStore, "resolve">;
  settings(): Promise<TitleSettings>;
  rename?: typeof renameSession;
  client?: (workspaceId: string | null) => ChatClient;
  onFailure?: (failure: TitleFailureEvent) => void;
};

/** 写入或执行前用于乐观并发校验的会话快照字段。 */
export type ExpectedSession = {
  expectedTitle?: string | null;
  workspaceId?: string | null;
  archivedAt?: string | null;
};

/** 取得会话已确立的标题（优先显式记录，其次最近一次已应用的任务结果）。 */
export function establishedTitle(state: TitleState) {
  return (
    state.establishedTitle ??
    state.jobs.findLast((job) => job.result?.applied)?.result?.analysis.title ??
    (state.result?.applied ? state.result.analysis.title : null)
  );
}

/** 归档命名时是否只更新摘要而不覆盖现有标题。 */
export function preserveArchiveTitle(state: TitleState, title: string | null) {
  return state.protected || !!state.pendingManual || (!!title && establishedTitle(state) !== title);
}

/** 根据会话状态、触发来源与分析结果决定是仅写摘要、保持不变还是应用新标题。 */
export function titleDecision(state: TitleState, source: TitleJob["source"], result: TitleResult) {
  if (source !== "command" && state.protected) return "summary";
  if (source === "archive" && preserveArchiveTitle(state, result.previousTitle)) return "summary";
  if (source === "automatic" && establishedTitle(state) && !result.analysis.changed)
    return "summary";
  return isSameTitle(result.previousTitle, result.analysis.title) ? "unchanged" : "write";
}

/** 将未知错误转换为适合直接展示给用户的中文错误文案。 */
export function safeError(error: unknown) {
  if (error instanceof ProviderFailure && error.kind === "truncatedOutput")
    return TITLE_MESSAGES.truncated;
  if (error instanceof TitleFailureError) return error.message;
  return error instanceof Error && /^[\u3400-\u9fff]/u.test(error.message)
    ? error.message
    : TITLE_MESSAGES.modelFailed;
}

/** 将任务阶段映射为失败日志中的处理阶段。 */
export function titleStage(
  phase: TitleJob["phase"],
  fallback: TitleFailureStage,
): TitleFailureStage {
  switch (phase) {
    case "queued":
      return "archive";
    case "reading":
      return "reading";
    case "summarizing":
      return "summarizing";
    case "applying":
      return "applying";
    default:
      return fallback;
  }
}

/** 将命名错误映射为任务反馈标识；无法分类时返回 `undefined`。 */
export function errorFeedback(error: unknown): TitleJob["feedback"] {
  if (error instanceof ProviderFailure && error.kind === "timeout") return "timeout";
  if (error instanceof TitleFailureError) {
    switch (error.reason) {
      case "session.titleChanged":
      case "session.contentChanged":
      case "archive.changed":
        return "changed";
      case "config.model":
        return "config";
      case "history.empty":
        return "empty";
      case "paseo.writeFailed":
        return "write";
      case "model.invalidTitle":
        return "invalid";
    }
  }
  return undefined;
}

/** 提取首条用户消息作为 Paseo 默认临时标题的归一化片段。 */
export function extractProvisionalTitle(text: string): string | undefined {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
    ?.replace(/\s+/g, " ")
    .slice(0, 60)
    .trim();
}
