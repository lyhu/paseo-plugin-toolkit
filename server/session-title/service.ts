import { isAgentBusy } from "../../shared/core/paseo-helpers";
import { randomUUID } from "node:crypto";
import type { PaseoApi, PaseoAgent } from "../platform/paseo/types";
import type { TitleJob, TitleResult, TitleSettings } from "../../shared/session-title/contracts";
import { validTitle, working } from "../../shared/session-title/contracts";
import { createChatClient, type ChatClient } from "../models/chat-client";
import type { ModelStore } from "../models/storage";
import {
  endpointLabel,
  failureCauses,
  titleFailureReason,
  type TitleFailureEvent,
  type TitleTrace,
} from "./failure-log";
import { analyzeConversation } from "./model";
import {
  checkCanceled,
  InvalidTitleError,
  TITLE_MESSAGES,
  TitleFailureError,
  type TitleFailureReason,
  type TitleFailureStage,
} from "./errors";
import { isSameTitle, validManualTitle } from "../../shared/session-title/title";
import { raceAbort } from "../platform/paseo/timeline";
import { historyFingerprint, readConversation, unchangedSince, type History } from "./history";
import { renameSession } from "./rename";
import type { TitleState, TitleStore } from "./storage";
import { ProviderFailure } from "../../shared/models/failure";

function establishedTitle(state: TitleState) {
  return (
    state.establishedTitle ??
    state.jobs.findLast((job) => job.result?.applied)?.result?.analysis.title ??
    (state.result?.applied ? state.result.analysis.title : null)
  );
}

function preserveArchiveTitle(state: TitleState, title: string | null) {
  return state.protected || !!state.pendingManual || (!!title && establishedTitle(state) !== title);
}

function titleDecision(state: TitleState, source: TitleJob["source"], result: TitleResult) {
  if (source !== "command" && state.protected) return "summary";
  if (source === "archive" && preserveArchiveTitle(state, result.previousTitle)) return "summary";
  if (source === "automatic" && establishedTitle(state) && !result.analysis.changed)
    return "summary";
  return isSameTitle(result.previousTitle, result.analysis.title) ? "unchanged" : "write";
}

function safeError(error: unknown) {
  if (error instanceof ProviderFailure && error.kind === "truncatedOutput")
    return TITLE_MESSAGES.truncated;
  if (error instanceof TitleFailureError) return error.message;
  return error instanceof Error && /^[\u3400-\u9fff]/u.test(error.message)
    ? error.message
    : TITLE_MESSAGES.modelFailed;
}

function titleStage(phase: TitleJob["phase"], fallback: TitleFailureStage): TitleFailureStage {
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
export function createTitleService(options: {
  store: TitleStore;
  models: Pick<ModelStore, "resolve">;
  settings(): Promise<TitleSettings>;
  rename?: typeof renameSession;
  client?: (workspaceId: string | null) => ChatClient;
  onFailure?: (failure: TitleFailureEvent) => void;
}) {
  const tasks = new Map<string, { controllers: Set<AbortController>; done: Promise<void> }>();
  const jobs = new Map<string, TitleJob>();
  const versions = new Map<string, number>();
  const recovering = new Set<string>();
  // 仅当前实例知道哪些 /clear 尚在等待原生归档。重启后仍从持久化记录核实。
  const pendingClears = new Map<string, ReturnType<typeof setTimeout>>();
  function stopWaiting(id: string) {
    clearTimeout(pendingClears.get(id));
    pendingClears.delete(id);
  }
  const MAX_TRACKED_ENTRIES = 512;
  function pruneMap<V>(map: Map<string, V>) {
    if (map.size <= MAX_TRACKED_ENTRIES) return;
    for (const key of map.keys()) {
      if (map.size <= MAX_TRACKED_ENTRIES) break;
      if (!tasks.has(key) && !recovering.has(key)) map.delete(key);
    }
  }
  function setTrackedJob(id: string, job: TitleJob) {
    jobs.delete(id);
    jobs.set(id, job);
    pruneMap(jobs);
  }
  function bumpVersion(id: string) {
    const next = (versions.get(id) ?? 0) + 1;
    versions.delete(id);
    versions.set(id, next);
    pruneMap(versions);
    return next;
  }
  const blocked = new Set<string>();
  const unblocked = new Set<string>();
  function isBlocked(id: string): boolean {
    if (blocked.has(id)) return true;
    if (unblocked.has(id)) return false;
    const deleting = Boolean(options.store.read(id).deleting);
    if (deleting) {
      blocked.add(id);
    } else {
      unblocked.add(id);
      if (unblocked.size > MAX_TRACKED_ENTRIES) {
        const oldest = unblocked.values().next().value;
        if (oldest !== undefined) unblocked.delete(oldest);
      }
    }
    return deleting;
  }
  function markBlocked(id: string) {
    unblocked.delete(id);
    blocked.add(id);
  }
  let clearedInterrupted = false;
  function clearInterruptedJobs(states: TitleState[]) {
    if (clearedInterrupted) return;
    clearedInterrupted = true;
    // 普通请求在插件重载后无法安全重放；只有可持久化的归档意图可以恢复。
    for (const state of states) {
      const id = state.agentId ?? state.result?.agentId;
      if (state.deleting && id) {
        markBlocked(id);
        continue;
      }
      if (!id || blocked.has(id) || tasks.has(id)) continue;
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
  let disposed = false;
  function report(failure: TitleFailureEvent) {
    try {
      options.onFailure?.(failure);
    } catch {
      // 诊断写入失败不能改变命名行为。
    }
  }
  function failure(input: {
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
  }): TitleFailureEvent {
    let state: ReturnType<TitleStore["read"]> | null = null;
    try {
      state = options.store.read(input.id);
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
  const MAX_STORED_JOBS = 50;
  function saveJob(id: string, job: TitleJob) {
    options.store.update(id, (state) => {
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
    setTrackedJob(id, job);
    saveJob(id, job);
    return job;
  }
  const invalidate = (id: string) => {
    if (isBlocked(id)) return;
    stopWaiting(id);
    bumpVersion(id);
    const active = tasks.get(id);
    if (active) for (const controller of active.controllers) controller.abort();
    const job = jobs.get(id) ?? options.store.read(id).jobs.at(-1);
    if (job && working(job)) {
      job.phase = "canceled";
      saveJob(id, job);
    }
  };
  const read = (id: string) => {
    const state = options.store.read(id);
    return {
      job: jobs.get(id) ?? state.jobs.at(-1) ?? null,
      history: state.jobs,
      result: state.result,
      protected: state.protected,
      rounds: state.rounds,
      error: state.error,
    };
  };
  const abortable = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> =>
    raceAbort(promise, signal, () => new TitleFailureError("canceled", TITLE_MESSAGES.canceled));
  const ensureIdle = async (
    paseo: PaseoApi,
    id: string,
    allowArchived = false,
    signal?: AbortSignal,
  ) => {
    if (isBlocked(id)) throw new TitleFailureError("session.deleting", TITLE_MESSAGES.deleting);
    const snapshot = await abortable(paseo.agents.ref(id).refresh(), signal).catch((error) => {
      if (error instanceof TitleFailureError) throw error;
      throw new TitleFailureError("session.unavailable", TITLE_MESSAGES.unavailable, {
        cause: error,
      });
    });
    if (signal) checkCanceled(signal);
    if (snapshot?.agent.id !== id)
      throw new TitleFailureError("session.unavailable", TITLE_MESSAGES.unavailable);
    if (isAgentBusy(snapshot.agent) || (!allowArchived && snapshot.agent.archivedAt))
      throw new TitleFailureError("session.busy", TITLE_MESSAGES.busy);
    return snapshot.agent;
  };
  const client = (workspaceId: string | null, trace?: TitleTrace) => {
    if (options.client) return options.client(workspaceId);
    const config = options.models.resolve(workspaceId ?? undefined);
    if (!config.baseUrl || !config.model)
      throw new TitleFailureError("config.model", TITLE_MESSAGES.missingModel);
    if (trace) {
      trace.model = config.model;
      trace.endpoint = endpointLabel(config.baseUrl);
    }
    return createChatClient(config);
  };
  function enqueue(
    id: string,
    work: (signal: AbortSignal, version: number) => Promise<void>,
    options?: { rejectOnCancel?: boolean },
  ) {
    if (isBlocked(id)) throw new TitleFailureError("session.deleting", TITLE_MESSAGES.deleting);
    const current = tasks.get(id);
    const prior = current?.done;
    const controllers = current?.controllers ?? new Set<AbortController>();
    const controller = new AbortController();
    controllers.add(controller);
    const version = versions.get(id) ?? 0;
    const done = Promise.resolve(prior)
      .catch(() => {})
      .then(async () => {
        if (disposed || controller.signal.aborted) {
          if (options?.rejectOnCancel) {
            throw new TitleFailureError(
              disposed ? "session.stopped" : "canceled",
              disposed ? TITLE_MESSAGES.stopped : TITLE_MESSAGES.canceled,
            );
          }
          return;
        }
        await work(controller.signal, version);
      })
      .finally(() => {
        controllers.delete(controller);
        const latest = tasks.get(id);
        if (latest && latest.controllers.size === 0 && latest.done === done) tasks.delete(id);
      });
    tasks.set(id, { controllers, done });
    return done;
  }
  type Expected = {
    expectedTitle?: string | null;
    workspaceId?: string | null;
    archivedAt?: string | null;
  };
  async function verify(
    paseo: PaseoApi,
    id: string,
    expected: Expected,
    signal: AbortSignal,
    allowArchived: boolean,
  ) {
    const agent = await ensureIdle(paseo, id, allowArchived, signal);
    checkCanceled(signal);
    if (
      (expected.workspaceId !== undefined &&
        (agent.workspaceId ?? null) !== expected.workspaceId) ||
      (expected.expectedTitle !== undefined && agent.title !== expected.expectedTitle) ||
      (expected.archivedAt !== undefined && (agent.archivedAt ?? null) !== expected.archivedAt)
    )
      throw new TitleFailureError("session.titleChanged", TITLE_MESSAGES.titleChanged);
    return agent;
  }
  async function generate(
    paseo: PaseoApi,
    id: string,
    signal: AbortSignal,
    settings: TitleSettings,
    job: TitleJob,
    agent: PaseoAgent,
    trace: TitleTrace,
    existingHistory?: History,
  ) {
    const workspaceId = agent.workspaceId ?? null;
    const archivedAt = agent.archivedAt ?? null;
    const previousTitle = agent.title;
    const history =
      existingHistory ?? (await readConversation(paseo.agents.ref(id).timeline, signal));
    await verify(
      paseo,
      id,
      { expectedTitle: previousTitle, workspaceId, archivedAt },
      signal,
      job.source !== "automatic",
    );
    const state = options.store.read(id);
    const prior = state.result;
    const previousSummary =
      prior &&
      prior.agentId === id &&
      prior.workspaceId === workspaceId &&
      prior.epoch === history.epoch &&
      prior.through <= history.through &&
      historyFingerprint(
        history.epoch,
        history.messages.filter((m) => m.seq <= prior.through),
      ) === prior.fingerprint
        ? prior.analysis.summary
        : undefined;
    const summaryOnly =
      job.source === "archive" && !!previousTitle && preserveArchiveTitle(state, previousTitle);
    trace.history = { messages: history.messages.length, through: history.through };
    job.phase = "summarizing";
    const analysis = await analyzeConversation({
      history,
      previousTitle,
      previousSummary,
      summaryOnly,
      maxLength: settings.maxLength,
      client: client(agent.workspaceId ?? null, trace),
      signal,
      progress: (completed, total) => {
        job.completed = completed;
        job.total = total;
      },
    });
    return {
      id: randomUUID(),
      agentId: id,
      workspaceId: agent.workspaceId ?? null,
      previousTitle,
      epoch: history.epoch,
      archivedAt,
      fingerprint: history.fingerprint,
      messages: history.messages.length,
      through: history.through,
      at: new Date().toISOString(),
      applied: false,
      analysis,
    } satisfies TitleResult;
  }
  async function checkArchive(paseo: PaseoApi, id: string, signal?: AbortSignal) {
    const { archiveRequest: request, workspaceId } = options.store.read(id);
    const agent = await ensureIdle(paseo, id, true, signal);
    if (
      !request ||
      workspaceId !== (agent.workspaceId ?? null) ||
      !agent.archivedAt ||
      agent.archivedAt !== request.archivedAt ||
      agent.title !== request.title ||
      (agent.lastUserMessageAt ?? null) !== request.lastUserMessageAt
    )
      throw new TitleFailureError("archive.changed", TITLE_MESSAGES.archivedChanged);
  }
  async function commitTitle(
    paseo: PaseoApi,
    job: TitleJob,
    result: TitleResult,
    signal: AbortSignal,
    retry = false,
  ) {
    const id = result.agentId;
    const timeline = paseo.agents.ref(id).timeline;
    // 快速路径：时间线自生成以来没有任何追加时，内容必然未变，无需再全量读取一遍历史。
    if (!(await unchangedSince(timeline, result.epoch ?? "", result.through, signal))) {
      const history = await readConversation(timeline, signal);
      if (history.fingerprint !== result.fingerprint)
        throw new TitleFailureError("session.contentChanged", TITLE_MESSAGES.contentChanged);
    }
    if (job.source === "archive" && !retry) await checkArchive(paseo, id, signal);
    const settings = await options.settings();
    await verify(
      paseo,
      id,
      {
        expectedTitle: result.previousTitle,
        workspaceId: result.workspaceId,
        archivedAt: result.archivedAt,
      },
      signal,
      job.source !== "automatic",
    );
    const state = options.store.read(id);
    if (
      retry &&
      (state.result?.id !== result.id ||
        state.jobs.at(-1)?.id !== job.id ||
        (state.protectionReason === "manual" && job.source !== "command"))
    )
      throw new TitleFailureError("session.changed", TITLE_MESSAGES.changed);
    if (
      job.source === "automatic" &&
      (!settings.enabled || state.rounds > settings.rounds || state.protected)
    ) {
      job.phase = "canceled";
      return false;
    }
    const decision = titleDecision(state, job.source, result);
    const title = result.analysis.title;
    if (decision !== "summary" && !validTitle(title, settings.maxLength))
      throw new InvalidTitleError(title, settings.maxLength);
    if (retry && decision !== "write")
      throw new TitleFailureError("session.changed", TITLE_MESSAGES.changed);
    if (decision === "write") {
      job.phase = "applying";
      try {
        await (options.rename ?? renameSession)(id, title, signal);
      } catch (error) {
        checkCanceled(signal);
        const actual = await paseo.agents
          .ref(id)
          .refresh()
          .catch(() => null);
        checkCanceled(signal);
        if (
          !actual ||
          actual.agent.title !== title ||
          actual.agent.workspaceId !== result.workspaceId
        ) {
          job.result = { ...result, retryable: true };
          options.store.update(id, (v) => ({ ...v, result: job.result }));
          throw error;
        }
      }
      await verify(
        paseo,
        id,
        { expectedTitle: title, workspaceId: result.workspaceId, archivedAt: result.archivedAt },
        signal,
        job.source !== "automatic",
      );
    } else job.feedback = decision;
    const applied = decision === "write";
    job.result = { ...result, applied, retryable: false };
    const finalTitle = applied ? title : result.previousTitle;
    options.store.update(id, (v) => ({
      ...v,
      title: finalTitle,
      result: job.result,
      error: null,
      establishedTitle: decision === "summary" ? v.establishedTitle : finalTitle,
      ...(job.source !== "automatic" && decision !== "summary"
        ? { protected: true, pendingManual: undefined, protectionReason: job.source }
        : {}),
    }));
    job.phase = "done";
    job.error = null;
    delete job.failure;
    return applied;
  }
  function runTitle(paseo: PaseoApi, id: string, job: TitleJob, expected: Expected = {}) {
    let reported = false;
    return enqueue(id, async (signal) => {
      const trace: TitleTrace = {};
      let currentSettings: TitleSettings | undefined;
      try {
        if (job.source === "archive") await checkArchive(paseo, id, signal);
        job.phase = "reading";
        currentSettings = await options.settings();
        const state = options.store.read(id);
        const request = state.archiveRequest;
        if (job.source === "archive" && request?.jobId !== job.id)
          throw new TitleFailureError("archive.changed", TITLE_MESSAGES.archivedChanged);
        const agent = await verify(
          paseo,
          id,
          job.source === "archive" && request
            ? {
                expectedTitle: request.title,
                workspaceId: state.workspaceId,
                archivedAt: request.archivedAt,
              }
            : expected,
          signal,
          true,
        );
        options.store.update(id, (v) => ({
          ...v,
          workspaceId: agent.workspaceId ?? null,
          archivedAt: agent.archivedAt ?? null,
        }));
        const result = await generate(paseo, id, signal, currentSettings, job, agent, trace);
        checkCanceled(signal);
        await commitTitle(paseo, job, result, signal);
      } catch (error) {
        const stage = titleStage(job.phase, "start");
        const aborted = signal.aborted;
        const message = aborted ? null : safeError(error);
        job.phase = aborted
          ? disposed && job.source === "archive"
            ? "queued"
            : "canceled"
          : "error";
        job.error = message;
        if (error instanceof ProviderFailure && error.kind === "timeout") job.feedback = "timeout";
        if (error instanceof TitleFailureError) {
          switch (error.reason) {
            case "session.titleChanged":
            case "session.contentChanged":
            case "archive.changed":
              job.feedback = "changed";
              break;
            case "config.model":
              job.feedback = "config";
              break;
            case "history.empty":
              job.feedback = "empty";
              break;
            case "paseo.writeFailed":
              job.feedback = "write";
              break;
            case "model.invalidTitle":
              job.feedback = "invalid";
              break;
          }
        }
        if (!aborted) {
          reported = true;
          report(
            failure({
              id,
              job,
              stage,
              error,
              message: message!,
              settings: currentSettings,
              trace,
              title:
                error instanceof InvalidTitleError
                  ? { source: "rejected", value: error.title }
                  : null,
            }),
          );
          options.store.update(id, (state) => ({ ...state, error: job.error }));
        }
      } finally {
        if (!(disposed && job.source === "archive"))
          options.store.update(id, (state) => ({
            ...state,
            archiveRequest: state.archiveRequest?.jobId === job.id ? null : state.archiveRequest,
          }));
        saveJob(id, job);
      }
    }).catch((error) => {
      job.phase = "error";
      job.error = TITLE_MESSAGES.storageFailed;
      report(
        failure({
          id,
          job,
          stage: "storage",
          error,
          message: job.error,
          secondary: reported,
        }),
      );
    });
  }
  async function recover(paseo: PaseoApi, onlyId?: string) {
    if (disposed) return { resumed: 0 };
    const states = onlyId ? [options.store.read(onlyId)] : options.store.list();
    if (!onlyId) clearInterruptedJobs(states);
    let resumed = 0;
    for (const state of states) {
      const id = state.agentId;
      if (
        !id ||
        !state.archiveRequest ||
        isBlocked(id) ||
        state.deleting ||
        tasks.has(id) ||
        recovering.has(id) ||
        pendingClears.has(id)
      )
        continue;
      const job = state.jobs.find((entry) => entry.id === state.archiveRequest!.jobId);
      if (!job) continue;
      recovering.add(id);
      let inspected = false;
      try {
        const agent = await ensureIdle(paseo, id, true);
        if (disposed || options.store.read(id).archiveRequest?.jobId !== job.id) continue;
        inspected = true;
        if (
          state.workspaceId !== (agent.workspaceId ?? null) ||
          !agent.archivedAt ||
          (state.archiveRequest.archivedAt &&
            state.archiveRequest.archivedAt !== agent.archivedAt) ||
          agent.title !== state.archiveRequest.title ||
          (agent.lastUserMessageAt ?? null) !== state.archiveRequest.lastUserMessageAt
        )
          throw new TitleFailureError("archive.unverified", TITLE_MESSAGES.archiveUnverified);
        options.store.update(id, (value) => ({
          ...value,
          archivedAt: agent.archivedAt ?? null,
          archiveRequest: value.archiveRequest
            ? { ...value.archiveRequest, archivedAt: agent.archivedAt ?? null }
            : null,
        }));
        job.phase = "queued";
        job.error = null;
        delete job.failure;
        setTrackedJob(id, job);
        saveJob(id, job);
        void runTitle(paseo, id, job);
        resumed++;
      } catch (error) {
        if (disposed || options.store.read(id).archiveRequest?.jobId !== job.id) continue;
        job.phase = "error";
        job.error = TITLE_MESSAGES.archiveUnverified;
        setTrackedJob(id, job);
        report(failure({ id, job, stage: "recover", error, message: job.error }));
        saveJob(id, job);
        options.store.update(id, (value) => ({
          ...value,
          archiveRequest: inspected ? null : value.archiveRequest,
          error: job.error,
        }));
      } finally {
        recovering.delete(id);
      }
    }
    return { resumed };
  }
  function launchArchiveTitle(paseo: PaseoApi, id: string, job: TitleJob) {
    // 启动 runTitle 前先持久化状态为 reading，避免晚到的 archive hook 重复启动或覆盖已完成状态。
    job.phase = "reading";
    setTrackedJob(id, job);
    saveJob(id, job);
    void runTitle(paseo, id, job);
  }
  return {
    async rename(
      paseo: PaseoApi,
      id: string,
      workspaceId: string,
      previousTitle: string | null,
      title: string,
    ) {
      if (!validManualTitle(title))
        throw new TitleFailureError("input.invalidTitle", TITLE_MESSAGES.invalidInputTitle);
      const agent = await ensureIdle(paseo, id, true);
      if (agent.workspaceId !== workspaceId || agent.title !== previousTitle)
        throw new TitleFailureError("session.titleChanged", TITLE_MESSAGES.titleOrWorkspaceChanged);
      invalidate(id);
      options.store.update(id, (state) => ({ ...state, archiveRequest: null }));
      await enqueue(
        id,
        async (signal) => {
          const current = await ensureIdle(paseo, id, true, signal);
          if (current.workspaceId !== workspaceId || current.title !== previousTitle)
            throw new TitleFailureError(
              "session.titleChanged",
              TITLE_MESSAGES.titleOrWorkspaceChanged,
            );
          checkCanceled(signal);
          const same = isSameTitle(previousTitle, title);
          if (!same) {
            try {
              await (options.rename ?? renameSession)(id, title, signal);
            } catch (error) {
              const actual = await paseo.agents
                .ref(id)
                .refresh()
                .catch(() => null);
              if (
                !actual ||
                actual.agent.workspaceId !== workspaceId ||
                actual.agent.title !== title
              ) {
                if (!actual)
                  options.store.update(id, (v) => ({
                    ...v,
                    pendingManual: { previousTitle, title, workspaceId },
                  }));
                else if (
                  actual.agent.title !== previousTitle ||
                  actual.agent.workspaceId !== workspaceId
                )
                  options.store.update(id, (v) => ({
                    ...v,
                    protected: true,
                    protectionReason: "external",
                  }));
                throw error;
              }
            }
          }
          await verify(
            paseo,
            id,
            { expectedTitle: same ? previousTitle : title, workspaceId },
            signal,
            true,
          );
          options.store.update(id, (state) => ({
            ...state,
            agentId: id,
            workspaceId,
            result: state.result?.retryable ? { ...state.result, retryable: false } : state.result,
            pendingManual: undefined,
            title: same ? previousTitle : title,
            protected: true,
            protectionReason: "manual",
            error: null,
          }));
        },
        { rejectOnCancel: true },
      );
      return { renamed: true };
    },
    async block(id: string) {
      invalidate(id);
      markBlocked(id);
      options.store.update(id, (state) => ({
        ...state,
        agentId: id,
        deleting: true,
        protected: true,
        archiveRequest: null,
      }));
      await tasks.get(id)?.done;
    },
    forget(id: string) {
      jobs.delete(id);
      versions.delete(id);
      options.store.remove(id);
      // Keep the process-local fence against late lifecycle events after deletion.
    },
    read,
    /** 按任务 ID 查找命名任务（内存中的当前任务优先，其次持久化历史）。 */
    job(id: string, jobId: string): TitleJob | null {
      const tracked = jobs.get(id);
      if (tracked?.id === jobId) return tracked;
      return options.store.read(id).jobs.find((entry) => entry.id === jobId) ?? null;
    },
    list(workspaceId: string) {
      const result = [];
      for (const state of options.store.summaries()) {
        if (state.workspaceId !== workspaceId || !state.agentId) continue;
        result.push(state);
      }
      return result
        .map((state) => {
          const agentId = state.agentId!;
          const tracked = jobs.get(agentId);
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
        .sort(
          (a, b) => (b.at ?? "").localeCompare(a.at ?? "") || a.agentId.localeCompare(b.agentId),
        );
    },
    created(id: string, title: string | null, workspaceId: string | null = null) {
      if (isBlocked(id)) return;
      options.store.update(id, (state) => ({
        ...state,
        agentId: id,
        workspaceId,
        observedCreation: true,
        title,
      }));
    },
    archived(id: string, at: string, paseo?: PaseoApi) {
      if (isBlocked(id)) return;
      const state = options.store.update(id, (value) => ({
        ...value,
        archivedAt: at,
        archiveRequest: value.archiveRequest
          ? { ...value.archiveRequest, archivedAt: value.archiveRequest.archivedAt ?? at }
          : null,
      }));
      stopWaiting(id);
      if (!state.archiveRequest) return invalidate(id);
      if (!paseo || disposed || recovering.has(id)) return;
      const tracked = jobs.get(id);
      if (
        tracked &&
        tracked.id === state.archiveRequest.jobId &&
        tracked.phase !== "queued" &&
        tracked.phase !== "error"
      )
        return;
      const job = state.jobs.find((entry) => entry.id === state.archiveRequest!.jobId);
      if (job?.phase === "queued" || job?.phase === "error") {
        job.phase = "queued";
        job.error = null;
        delete job.failure;
        launchArchiveTitle(paseo, id, job);
      }
    },
    invalidate,
    async automatic(paseo: PaseoApi, id: string) {
      try {
        if (isBlocked(id)) return;
        const settings = await options.settings();
        const initial = options.store.read(id);
        let staleArchiveJobId: string | null = null;
        if (initial.archiveRequest) {
          const tracked = jobs.get(id);
          const archiveJob =
            tracked?.id === initial.archiveRequest.jobId
              ? tracked
              : initial.jobs.find((entry) => entry.id === initial.archiveRequest!.jobId);
          // 归档失败且状态核对异常时会保留未确认意图；核实会话确实未归档后允许继续自动命名。
          if (
            !recovering.has(id) &&
            initial.archiveRequest.archivedAt === null &&
            archiveJob?.phase === "error"
          )
            staleArchiveJobId = initial.archiveRequest.jobId;
          else return;
        }
        if (!settings.enabled || initial.protected || initial.rounds >= settings.rounds || disposed)
          return;
        if (working(jobs.get(id)) && jobs.get(id)?.source === "command") return;
        // 旧会话无法仅凭文本可靠恢复完成与重试边界。
        if (!initial.observedCreation) return;
        await enqueue(id, async (signal, version) => {
          let job: TitleJob | undefined;
          const trace: TitleTrace = {};
          try {
            const state = options.store.read(id);
            if (state.rounds >= settings.rounds || state.protected) return;
            const agent = await ensureIdle(paseo, id, staleArchiveJobId !== null, signal);
            if (agent.archivedAt || agent.status !== "idle") return;
            if (staleArchiveJobId !== null) {
              options.store.update(id, (value) => ({
                ...value,
                archiveRequest:
                  value.archiveRequest?.jobId === staleArchiveJobId &&
                  value.archiveRequest.archivedAt === null
                    ? null
                    : value.archiveRequest,
              }));
            }
            const pending = state.pendingManual;
            if (pending) {
              const changed =
                agent.workspaceId !== pending.workspaceId || agent.title !== pending.previousTitle;
              options.store.update(id, (v) => ({
                ...v,
                pendingManual: undefined,
                ...(changed
                  ? {
                      protected: true,
                      protectionReason:
                        agent.title === pending.title ? ("manual" as const) : ("external" as const),
                    }
                  : {}),
              }));
              if (changed) return;
            }
            if (state.workspaceId !== null && state.workspaceId !== agent.workspaceId) return;
            const history = await readConversation(paseo.agents.ref(id).timeline, signal);
            if (state.epoch && state.epoch !== history.epoch) {
              options.store.update(id, (value) => ({
                ...value,
                protected: true,
                protectionReason: "history",
              }));
              return;
            }
            const users = history.messages.filter((message) => message.role === "user");
            const request = users.at(-1);
            if (
              !request ||
              request.key === state.lastRequest ||
              !history.messages.some(
                (message) => message.role === "assistant" && message.seq > request.seq,
              )
            )
              return;
            // 同时出现多个未见提问，可能是自动任务或漏记轮次：停止，不重置窗口。
            const previous =
              state.lastRequest === null
                ? -1
                : users.findIndex((message) => message.key === state.lastRequest);
            if ((state.lastRequest !== null && previous < 0) || users.length - previous - 1 !== 1) {
              options.store.update(id, (value) => ({
                ...value,
                protected: true,
                protectionReason: "rounds",
              }));
              return;
            }
            const provisional = users[0]!.text
              .split(/\r?\n/)
              .map((line) => line.trim())
              .find(Boolean)
              ?.replace(/\s+/g, " ")
              .slice(0, 60)
              .trim();
            const firstDefaultTitle = !agent.title?.trim() || agent.title === provisional;
            if (
              (!firstDefaultTitle && state.rounds === 0 && agent.title !== null) ||
              (state.rounds > 0 && agent.title !== state.title)
            ) {
              options.store.update(id, (value) => ({
                ...value,
                protected: true,
                protectionReason: "external",
              }));
              return;
            }
            options.store.update(id, (value) => ({
              ...value,
              workspaceId: agent.workspaceId ?? null,
              rounds: value.rounds + 1,
              epoch: history.epoch,
              lastRequest: request.key,
              title: agent.title,
              error: null,
            }));
            job = newJob(id, "automatic");
            const result = await generate(paseo, id, signal, settings, job, agent, trace, history);
            checkCanceled(signal);
            if (versions.get(id) !== undefined && versions.get(id) !== version) {
              job.phase = "canceled";
              return;
            }
            await commitTitle(paseo, job, result, signal);
          } catch (error) {
            const stage = job ? titleStage(job.phase, "automatic") : "automatic";
            const aborted = signal.aborted;
            const message = aborted ? null : safeError(error);
            if (job) {
              job.phase = aborted ? "canceled" : "error";
              job.error = message;
            }
            if (!aborted) {
              const rejected = error instanceof InvalidTitleError;
              report(
                failure({
                  id,
                  job: job ?? null,
                  stage,
                  error,
                  message: message!,
                  outcome: rejected ? "skipped" : "failed",
                  settings,
                  trace,
                  title: rejected ? { source: "rejected", value: error.title } : null,
                }),
              );
              options.store.update(id, (state) => ({ ...state, error: message }));
            }
          } finally {
            if (job) saveJob(id, job);
          }
        });
      } catch (error) {
        const message = safeError(error);
        report(failure({ id, stage: "automatic", error, message }));
        throw error;
      }
    },
    async start(paseo: PaseoApi, id: string, expected: Expected = {}) {
      try {
        if (isBlocked(id)) throw new TitleFailureError("session.deleting", TITLE_MESSAGES.deleting);
        if (disposed) throw new TitleFailureError("session.stopped", TITLE_MESSAGES.stopped);
        if (working(jobs.get(id)) && jobs.get(id)?.source !== "automatic") return jobs.get(id)!;
        invalidate(id);
        const job = newJob(id, "command");
        void runTitle(paseo, id, job, expected);
        return job;
      } catch (error) {
        const message = safeError(error);
        report(failure({ id, stage: "start", error, message }));
        throw error;
      }
    },
    async archive(paseo: PaseoApi, id: string) {
      if (disposed) throw new TitleFailureError("session.stopped", TITLE_MESSAGES.stopped);
      const initial = options.store.read(id);
      if (initial.archiveRequest) {
        await recover(paseo);
        return { archived: Boolean(options.store.read(id).archivedAt) };
      }
      const agent = await ensureIdle(paseo, id, true);
      if (agent.archivedAt) return { archived: true };
      if (options.store.read(id).archiveRequest) return { archived: false };
      recovering.add(id);
      invalidate(id);
      const job = newJob(id, "archive");
      options.store.update(id, (state) => ({
        ...state,
        workspaceId: agent.workspaceId ?? null,
        title: agent.title,
        archiveRequest: {
          jobId: job.id,
          title: agent.title,
          lastUserMessageAt: agent.lastUserMessageAt ?? null,
          archivedAt: null,
        },
      }));
      try {
        const archived = await paseo.agents.ref(id).archive();
        options.store.update(id, (state) => ({
          ...state,
          archivedAt: archived.archivedAt,
          archiveRequest: state.archiveRequest
            ? { ...state.archiveRequest, archivedAt: archived.archivedAt }
            : null,
        }));
        launchArchiveTitle(paseo, id, job);
        return { archived: true };
      } catch (error) {
        // 超时回执不能证明归档失败：只核对状态而不重复调用 archive()。
        let actual: PaseoAgent | undefined;
        try {
          actual = (await paseo.agents.ref(id).refresh())?.agent;
        } catch {
          /* 保留持久化意图以便恢复。 */
        }
        if (actual?.archivedAt) {
          options.store.update(id, (state) => ({
            ...state,
            archivedAt: actual.archivedAt ?? null,
            archiveRequest: state.archiveRequest
              ? { ...state.archiveRequest, archivedAt: actual.archivedAt ?? null }
              : null,
          }));
          launchArchiveTitle(paseo, id, job);
          return { archived: true };
        }
        job.phase = "error";
        job.error = TITLE_MESSAGES.archiveFailed;
        report(failure({ id, job, stage: "archive", error, message: job.error }));
        saveJob(id, job);
        options.store.update(id, (state) => ({
          ...state,
          archiveRequest: actual ? null : state.archiveRequest,
          error: job.error,
        }));
        throw new TitleFailureError("archive.failed", job.error, { cause: error });
      } finally {
        recovering.delete(id);
      }
    },
    async queueClear(paseo: PaseoApi, id: string) {
      if (disposed) throw new TitleFailureError("session.stopped", TITLE_MESSAGES.stopped);
      const agent = await ensureIdle(paseo, id);
      if (agent.archivedAt)
        throw new TitleFailureError("session.unavailable", TITLE_MESSAGES.unavailable);
      const initial = options.store.read(id);
      if (initial.archiveRequest) {
        const pending = initial.jobs.find((entry) => entry.id === initial.archiveRequest!.jobId);
        if (pending && working(pending)) return pending;
      }
      invalidate(id);
      // 原生 /clear 负责归档和跳转，此处只持久化命名任务。
      const job = newJob(id, "archive");
      options.store.update(id, (state) => ({
        ...state,
        workspaceId: agent.workspaceId ?? null,
        title: agent.title,
        archiveRequest: {
          jobId: job.id,
          title: agent.title,
          lastUserMessageAt: agent.lastUserMessageAt ?? null,
          archivedAt: null,
        },
      }));
      // 客户端断线或归档事件丢失时，等待期满只核实结果，不重放归档。
      const timer = setTimeout(() => {
        pendingClears.delete(id);
        void recover(paseo, id).catch((error) => console.warn("[toolkit] 归档状态核实失败", error));
      }, 120_000);
      timer.unref?.();
      pendingClears.set(id, timer);
      return job;
    },
    recover,
    cancel(id: string, jobId?: string) {
      if (isBlocked(id)) return false;
      const state = options.store.read(id);
      const current = jobs.get(id) ?? state.jobs.at(-1);
      // 仅允许撤销本次尚未归档的提交。
      if (jobId && (current?.id !== jobId || state.archiveRequest?.archivedAt)) return false;
      const active = tasks.has(id) || working(current);
      invalidate(id);
      options.store.update(id, (state) => ({ ...state, archiveRequest: null }));
      const job = jobs.get(id);
      if (job && working(job)) job.phase = "canceled";
      return active;
    },
    async apply(paseo: PaseoApi, id: string, resultId: string) {
      if (tasks.has(id))
        throw new TitleFailureError("session.processing", TITLE_MESSAGES.processing);
      const result = options.store.read(id).result;
      if (!result || result.id !== resultId)
        throw new TitleFailureError("session.changed", TITLE_MESSAGES.changed);
      if (result.applied) throw new TitleFailureError("title.applied", TITLE_MESSAGES.applied);
      const job = jobs.get(id) ?? options.store.read(id).jobs.at(-1);
      if (!job || job.phase !== "error" || job.result?.id !== result.id || !result.retryable)
        throw new TitleFailureError("session.changed", TITLE_MESSAGES.changed);
      let applied = false;
      await enqueue(
        id,
        async (signal) => {
          try {
            applied = await commitTitle(paseo, job, result, signal, true);
            if (applied) {
              job.feedback = undefined;
            }
            setTrackedJob(id, job);
            saveJob(id, job);
          } catch (error) {
            const aborted = signal.aborted;
            job.phase = aborted ? "canceled" : "error";
            job.error = aborted ? null : safeError(error);
            setTrackedJob(id, job);
            if (!aborted) {
              report(
                failure({
                  id,
                  job,
                  stage: "applying",
                  error,
                  message: job.error!,
                }),
              );
              options.store.update(id, (state) => ({ ...state, error: job.error }));
            }
            saveJob(id, job);
            throw error;
          }
        },
        { rejectOnCancel: true },
      );
      return { applied };
    },
    async dispose() {
      disposed = true;
      for (const id of pendingClears.keys()) stopWaiting(id);
      for (const task of tasks.values()) {
        for (const controller of task.controllers) controller.abort();
      }
      await Promise.allSettled([...tasks.values()].map((task) => task.done));
    },
    async settled(id: string) {
      await tasks.get(id)?.done;
    },
  };
}
