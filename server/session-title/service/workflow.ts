import { randomUUID } from "node:crypto";
import { isAgentBusy } from "../../../shared/core/paseo-helpers";
import type { TitleJob, TitleResult, TitleSettings } from "../../../shared/session-title/contracts";
import { validTitle } from "../../../shared/session-title/contracts";
import { createChatClient, type ChatClient } from "../../models/chat-client";
import type { ModelStore } from "../../models/storage";
import { raceAbort } from "../../platform/paseo/timeline";
import type { PaseoAgent, PaseoApi } from "../../platform/paseo/types";
import { checkCanceled, InvalidTitleError, TITLE_MESSAGES, TitleFailureError } from "../errors";
import { endpointLabel, type TitleTrace } from "../failure-log";
import { historyFingerprint, readConversation, unchangedSince, type History } from "../history";
import { analyzeConversation } from "../model";
import { renameSession } from "../rename";
import type { TitleStore } from "../storage";
import type { TitleJobStore } from "./jobs";
import {
  errorFeedback,
  preserveArchiveTitle,
  safeError,
  titleDecision,
  titleStage,
  type ExpectedSession,
} from "./policy";
import type { TitleRuntime } from "./runtime";

/** 负责会话核验、对话读取、LLM 生成、标题提交写入及统一任务执行流程。 */
export function createTitleWorkflow(deps: {
  store: TitleStore;
  models: Pick<ModelStore, "resolve">;
  settings(): Promise<TitleSettings>;
  rename?: typeof renameSession;
  client?: (workspaceId: string | null) => ChatClient;
  runtime: TitleRuntime;
  jobStore: TitleJobStore;
}) {
  const { store, runtime, jobStore } = deps;
  const performRename = deps.rename ?? renameSession;

  const abortable = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> =>
    raceAbort(promise, signal, () => new TitleFailureError("canceled", TITLE_MESSAGES.canceled));

  const ensureIdle = async (
    paseo: PaseoApi,
    id: string,
    allowArchived = false,
    signal?: AbortSignal,
  ) => {
    if (runtime.isBlocked(id))
      throw new TitleFailureError("session.deleting", TITLE_MESSAGES.deleting);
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
    if (deps.client) return deps.client(workspaceId);
    const config = deps.models.resolve(workspaceId ?? undefined);
    if (!config.baseUrl || !config.model)
      throw new TitleFailureError("config.model", TITLE_MESSAGES.missingModel);
    if (trace) {
      trace.model = config.model;
      trace.endpoint = endpointLabel(config.baseUrl);
    }
    return createChatClient(config);
  };

  async function verify(
    paseo: PaseoApi,
    id: string,
    expected: ExpectedSession,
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

  async function checkArchive(paseo: PaseoApi, id: string, signal?: AbortSignal) {
    const { archiveRequest: request, workspaceId } = store.read(id);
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
    return runtime.withLlmSlot(signal, async () => generateWithSlot());
    async function generateWithSlot() {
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
      const state = store.read(id);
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
    const settings = await deps.settings();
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
    const state = store.read(id);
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
        await performRename(id, title, signal);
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
          (actual.agent.workspaceId ?? null) !== result.workspaceId
        ) {
          job.result = { ...result, retryable: true };
          store.update(id, (v) => ({ ...v, result: job.result }));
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
    store.update(id, (v) => ({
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

  function runTitle(paseo: PaseoApi, id: string, job: TitleJob, expected: ExpectedSession = {}) {
    let reported = false;
    return runtime
      .enqueue(id, async (signal) => {
        const trace: TitleTrace = {};
        let currentSettings: TitleSettings | undefined;
        try {
          if (job.source === "archive") await checkArchive(paseo, id, signal);
          job.phase = "reading";
          currentSettings = await deps.settings();
          const state = store.read(id);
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
          store.update(id, (v) => ({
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
            ? runtime.isDisposed() && job.source === "archive"
              ? "queued"
              : "canceled"
            : "error";
          job.error = message;
          const feedback = errorFeedback(error);
          if (feedback !== undefined) job.feedback = feedback;
          if (!aborted) {
            reported = true;
            jobStore.report(
              jobStore.failure({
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
            store.update(id, (state) => ({ ...state, error: job.error }));
          }
        } finally {
          if (!(runtime.isDisposed() && job.source === "archive"))
            store.update(id, (state) => ({
              ...state,
              archiveRequest: state.archiveRequest?.jobId === job.id ? null : state.archiveRequest,
            }));
          jobStore.saveJob(id, job);
        }
      })
      .catch((error) => {
        job.phase = "error";
        job.error = TITLE_MESSAGES.storageFailed;
        jobStore.report(
          jobStore.failure({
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

  return {
    performRename,
    ensureIdle,
    verify,
    generate,
    commitTitle,
    runTitle,
  };
}

export type TitleWorkflow = ReturnType<typeof createTitleWorkflow>;
