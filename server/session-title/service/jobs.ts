import { randomUUID } from "node:crypto";
import type { TitleJob, TitleSettings } from "../../../shared/session-title/contracts";
import { working } from "../../../shared/session-title/contracts";
import { TITLE_MESSAGES, type TitleFailureReason, type TitleFailureStage } from "../errors";
import {
  failureCauses,
  titleFailureReason,
  type TitleFailureEvent,
  type TitleTrace,
} from "../failure-log";
import type { TitleState, TitleStore } from "../storage";
import type { TitleRuntime } from "./runtime";

const MAX_STORED_JOBS = 50;

export type FailureInput = {
  id: string;
  job?: TitleJob | null;
  stage: TitleFailureStage;
  error: unknown;
  message: string;
  outcome?: "failed" | "skipped";
  secondary?: boolean;
  settings?: TitleSettings;
  trace?: TitleTrace;
  reason?: TitleFailureReason;
  title?: TitleFailureEvent["title"];
};

/** 负责任务记录持久化、失败事件构建与上报、中断任务清理及列表查询。 */
export function createTitleJobStore(deps: {
  store: TitleStore;
  runtime: TitleRuntime;
  onFailure?: (failure: TitleFailureEvent) => void;
}) {
  const { store, runtime } = deps;
  let clearedInterrupted = false;

  function report(event: TitleFailureEvent) {
    try {
      deps.onFailure?.(event);
    } catch {
      // 诊断写入失败不能改变命名行为。
    }
  }

  function failure(input: FailureInput): TitleFailureEvent {
    let state: ReturnType<TitleStore["read"]> | null = null;
    try {
      state = store.read(input.id);
    } catch {
      // 即使会话文档读不到，也保留这次失败。
    }
    // 用户可见的任务失败记下日志 ID 与精简根因，供会话列表「查看原因」使用。
    const failureId = randomUUID();
    if (input.job && !input.secondary) {
      input.job.failure = {
        id: failureId,
        reason: input.reason ?? titleFailureReason(input.error),
        stage: input.stage,
        causes: failureCauses(input.error),
      };
    }
    return {
      failureId,
      agentId: input.id,
      workspaceId: state?.workspaceId ?? state?.result?.workspaceId ?? null,
      job: input.job ?? null,
      stage: input.stage,
      reason: input.reason,
      error: input.error,
      message: input.message,
      outcome: input.outcome,
      secondary: input.secondary,
      durationMs: (() => {
        if (!input.job?.at) return undefined;
        const parsed = Date.parse(input.job.at);
        return Number.isFinite(parsed) ? Math.max(0, Date.now() - parsed) : undefined;
      })(),
      settings: input.settings,
      rounds: state?.rounds,
      title: input.title ?? null,
      trace: input.trace,
    };
  }

  function saveJob(id: string, job: TitleJob) {
    store.update(id, (state) => {
      const nextJobs = state.jobs.some((entry) => entry.id === job.id)
        ? state.jobs.map((entry) => (entry.id === job.id ? job : entry))
        : [...state.jobs, job];
      return {
        ...state,
        agentId: id,
        archiveRequest:
          job.phase === "canceled" && state.archiveRequest?.jobId === job.id
            ? null
            : state.archiveRequest,
        jobs: nextJobs.length > MAX_STORED_JOBS ? nextJobs.slice(-MAX_STORED_JOBS) : nextJobs,
      };
    });
  }

  function newJob(id: string, source: TitleJob["source"]): TitleJob {
    const job: TitleJob = {
      id: randomUUID(),
      source,
      at: new Date().toISOString(),
      phase: source === "archive" ? "queued" : "reading",
      completed: 0,
      total: 0,
      error: null,
      result: null,
    };
    runtime.setTrackedJob(id, job);
    saveJob(id, job);
    return job;
  }

  function clearInterruptedJobs(states: TitleState[]) {
    if (clearedInterrupted) return;
    clearedInterrupted = true;
    // 普通请求在插件重载后无法安全重放；只有可持久化的归档意图可以恢复。
    for (const state of states) {
      const id = state.agentId ?? state.result?.agentId;
      if (state.deleting && id) {
        runtime.markBlocked(id);
        continue;
      }
      if (!id || runtime.blocked.has(id) || runtime.tasks.has(id)) continue;
      for (const job of state.jobs)
        if (working(job) && state.archiveRequest?.jobId !== job.id) {
          job.phase = "error";
          job.error = TITLE_MESSAGES.interrupted;
          report(
            failure({
              id,
              job,
              stage: "startup",
              error: null,
              message: job.error,
              reason: "job.interrupted",
            }),
          );
          saveJob(id, job);
        }
    }
  }

  function invalidate(id: string) {
    if (runtime.isBlocked(id)) return;
    runtime.stopWaiting(id);
    runtime.bumpVersion(id);
    runtime.abortTask(id);
    const job = runtime.jobs.get(id) ?? store.read(id).jobs.at(-1);
    if (job && working(job)) {
      job.phase = "canceled";
      saveJob(id, job);
    }
  }

  function read(id: string) {
    const state = store.read(id);
    return {
      job: runtime.jobs.get(id) ?? state.jobs.at(-1) ?? null,
      history: state.jobs,
      result: state.result,
      protected: state.protected,
      rounds: state.rounds,
      error: state.error,
    };
  }

  /** 按任务 ID 查找命名任务（内存中的当前任务优先，其次持久化历史）。 */
  function findJob(id: string, jobId: string): TitleJob | null {
    const tracked = runtime.jobs.get(id);
    if (tracked?.id === jobId) return tracked;
    return store.read(id).jobs.find((entry) => entry.id === jobId) ?? null;
  }

  function list(workspaceId: string) {
    const result = [];
    for (const state of store.summaries()) {
      if (state.workspaceId !== workspaceId || !state.agentId) continue;
      result.push(state);
    }
    return result
      .map((state) => {
        const agentId = state.agentId!;
        const tracked = runtime.jobs.get(agentId);
        const job = tracked ?? state.lastJob;
        return {
          agentId,
          title: state.title,
          archived: state.archived,
          runs: state.runs,
          at: job?.at ?? state.resultAt ?? null,
          phase: job?.phase ?? null,
          jobId: job?.id,
          feedback: job?.feedback,
          source: job?.source,
          error: job?.phase === "error" ? (job.error ?? null) : null,
          failureId:
            job?.phase === "error"
              ? tracked
                ? tracked.failure?.id
                : state.lastJob?.failureId
              : undefined,
        };
      })
      .sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "") || a.agentId.localeCompare(b.agentId));
  }

  return {
    report,
    failure,
    saveJob,
    newJob,
    clearInterruptedJobs,
    invalidate,
    read,
    findJob,
    list,
  };
}

export type TitleJobStore = ReturnType<typeof createTitleJobStore>;
