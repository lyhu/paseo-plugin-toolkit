import type {
  TitleFailureCause,
  TitleFailureDetail,
  TitleJob,
} from "../../shared/session-title/contracts";
import { titleFailureAdvice } from "./errors";
import { redactSecrets } from "./failure-log";

const MAX_DIAGNOSTIC = 60 * 1024;

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/** 从日志记录的 error 描述（已脱敏）还原根因链，用于任务内没有精简根因的旧记录。 */
function recordCauses(error: unknown): TitleFailureCause[] {
  const causes: TitleFailureCause[] = [];
  let current = error as Record<string, unknown> | null | undefined;
  while (current && typeof current === "object" && causes.length < 5) {
    const message = stringOrNull(current.message) ?? stringOrNull(current.value);
    if (message) causes.push({ name: stringOrNull(current.name) ?? "Error", message });
    current = current.cause as Record<string, unknown> | null | undefined;
  }
  return causes;
}

/**
 * 组合会话列表「查看原因」弹窗所需的详情：任务内的精简根因优先，
 * 失败日志里的完整记录（模型、端点、耗时等）作为补充；日志已轮转时仍可展示摘要。
 */
export function buildFailureDetail(input: {
  agentId: string;
  job: TitleJob;
  record: Record<string, unknown> | null;
  logFile: string;
}): TitleFailureDetail {
  const { agentId, job, record, logFile } = input;
  const context = (record?.context ?? {}) as Record<string, unknown>;
  const causes = job.failure?.causes.length
    ? job.failure.causes
    : recordCauses(record?.error).map((cause) => ({
        ...cause,
        message: redactSecrets(cause.message),
      }));
  const reason = job.failure?.reason ?? stringOrNull(record?.reason);
  const durationMs = typeof record?.durationMs === "number" ? record.durationMs : null;
  const rawMessage = job.error ?? stringOrNull(record?.message);
  const message = rawMessage !== null ? redactSecrets(rawMessage) : null;
  const summary = {
    agentId,
    jobId: job.id,
    failureId: job.failure?.id ?? null,
    source: job.source,
    phase: job.phase,
    stage: job.failure?.stage ?? stringOrNull(record?.stage),
    reason,
    message,
    causes,
    at: job.at ?? null,
  };
  let diagnostic = redactSecrets(JSON.stringify(record ?? summary, null, 2));
  if (diagnostic.length > MAX_DIAGNOSTIC) diagnostic = `${diagnostic.slice(0, MAX_DIAGNOSTIC)}…`;
  return {
    agentId,
    jobId: job.id,
    failureId: job.failure?.id ?? null,
    at: stringOrNull(record?.at) ?? job.at ?? null,
    source: job.source,
    stage: job.failure?.stage ?? stringOrNull(record?.stage),
    reason,
    message,
    causes,
    advice: titleFailureAdvice(reason, causes),
    durationMs,
    model: stringOrNull(context.model),
    endpoint: stringOrNull(context.endpoint),
    plugin: stringOrNull(record?.plugin),
    platform: stringOrNull(record?.platform),
    logFile,
    logged: record !== null,
    diagnostic,
  };
}
