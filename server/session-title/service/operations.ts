import type { TitleJob, TitleSettings } from "../../../shared/session-title/contracts";
import { working } from "../../../shared/session-title/contracts";
import { isSameTitle, validManualTitle } from "../../../shared/session-title/title";
import type { PaseoApi } from "../../platform/paseo/types";
import { checkCanceled, InvalidTitleError, TITLE_MESSAGES, TitleFailureError } from "../errors";
import type { TitleTrace } from "../failure-log";
import { readConversation } from "../history";
import type { TitleStore } from "../storage";
import type { TitleJobStore } from "./jobs";
import { extractProvisionalTitle, safeError, titleStage } from "./policy";
import type { TitleRuntime } from "./runtime";
import type { TitleWorkflow } from "./workflow";

/** 负责手动重命名、自动轮次命名触发与失败结果重试应用。 */
export function createTitleOperations(deps: {
  store: TitleStore;
  settings(): Promise<TitleSettings>;
  runtime: TitleRuntime;
  jobStore: TitleJobStore;
  workflow: TitleWorkflow;
}) {
  const { store, runtime, jobStore, workflow } = deps;

  async function rename(
    paseo: PaseoApi,
    id: string,
    workspaceId: string,
    previousTitle: string | null,
    title: string,
  ) {
    if (!validManualTitle(title))
      throw new TitleFailureError("input.invalidTitle", TITLE_MESSAGES.invalidInputTitle);
    const agent = await workflow.ensureIdle(paseo, id, true);
    if (agent.workspaceId !== workspaceId || agent.title !== previousTitle)
      throw new TitleFailureError("session.titleChanged", TITLE_MESSAGES.titleOrWorkspaceChanged);
    jobStore.invalidate(id);
    store.update(id, (state) => ({ ...state, archiveRequest: null }));
    await runtime.enqueue(
      id,
      async (signal) => {
        const current = await workflow.ensureIdle(paseo, id, true, signal);
        if (current.workspaceId !== workspaceId || current.title !== previousTitle)
          throw new TitleFailureError(
            "session.titleChanged",
            TITLE_MESSAGES.titleOrWorkspaceChanged,
          );
        checkCanceled(signal);
        const same = isSameTitle(previousTitle, title);
        if (!same) {
          try {
            await workflow.performRename(id, title, signal);
          } catch (error) {
            checkCanceled(signal);
            const actual = await paseo.agents
              .ref(id)
              .refresh()
              .catch(() => null);
            checkCanceled(signal);
            if (
              !actual ||
              actual.agent.workspaceId !== workspaceId ||
              actual.agent.title !== title
            ) {
              if (!actual)
                store.update(id, (v) => ({
                  ...v,
                  pendingManual: { previousTitle, title, workspaceId },
                }));
              else if (
                actual.agent.title !== previousTitle ||
                actual.agent.workspaceId !== workspaceId
              )
                store.update(id, (v) => ({
                  ...v,
                  protected: true,
                  protectionReason: "external",
                }));
              throw error;
            }
          }
        }
        await workflow.verify(
          paseo,
          id,
          { expectedTitle: same ? previousTitle : title, workspaceId },
          signal,
          true,
        );
        store.update(id, (state) => ({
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
  }

  async function automatic(paseo: PaseoApi, id: string) {
    try {
      if (runtime.isBlocked(id)) return;
      const settings = await deps.settings();
      const initial = store.read(id);
      let staleArchiveJobId: string | null = null;
      if (initial.archiveRequest) {
        const tracked = runtime.jobs.get(id);
        const archiveJob =
          tracked?.id === initial.archiveRequest.jobId
            ? tracked
            : initial.jobs.find((entry) => entry.id === initial.archiveRequest!.jobId);
        // 归档失败且状态核对异常时会保留未确认意图；核实会话确实未归档后允许继续自动命名。
        if (
          !runtime.recovering.has(id) &&
          initial.archiveRequest.archivedAt === null &&
          archiveJob?.phase === "error"
        )
          staleArchiveJobId = initial.archiveRequest.jobId;
        else return;
      }
      if (
        !settings.enabled ||
        initial.protected ||
        initial.rounds >= settings.rounds ||
        runtime.isDisposed()
      )
        return;
      if (working(runtime.jobs.get(id)) && runtime.jobs.get(id)?.source === "command") return;
      // 旧会话无法仅凭文本可靠恢复完成与重试边界。
      if (!initial.observedCreation) return;
      await runtime.enqueue(id, async (signal, version) => {
        let job: TitleJob | undefined;
        const trace: TitleTrace = {};
        try {
          const state = store.read(id);
          if (state.rounds >= settings.rounds || state.protected) return;
          const agent = await workflow.ensureIdle(paseo, id, staleArchiveJobId !== null, signal);
          if (agent.archivedAt || agent.status !== "idle") return;
          if (staleArchiveJobId !== null) {
            store.update(id, (value) => ({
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
            store.update(id, (v) => ({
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
            store.update(id, (value) => ({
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
            store.update(id, (value) => ({
              ...value,
              protected: true,
              protectionReason: "rounds",
            }));
            return;
          }
          const provisional = extractProvisionalTitle(users[0]!.text);
          const firstDefaultTitle = !agent.title?.trim() || agent.title === provisional;
          if (
            (!firstDefaultTitle && state.rounds === 0 && agent.title !== null) ||
            (state.rounds > 0 && agent.title !== state.title)
          ) {
            store.update(id, (value) => ({
              ...value,
              protected: true,
              protectionReason: "external",
            }));
            return;
          }
          store.update(id, (value) => ({
            ...value,
            workspaceId: agent.workspaceId ?? null,
            rounds: value.rounds + 1,
            epoch: history.epoch,
            lastRequest: request.key,
            title: agent.title,
            error: null,
          }));
          job = jobStore.newJob(id, "automatic");
          const result = await workflow.generate(
            paseo,
            id,
            signal,
            settings,
            job,
            agent,
            trace,
            history,
          );
          checkCanceled(signal);
          if (runtime.versions.get(id) !== undefined && runtime.versions.get(id) !== version) {
            job.phase = "canceled";
            return;
          }
          await workflow.commitTitle(paseo, job, result, signal);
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
            jobStore.report(
              jobStore.failure({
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
            store.update(id, (state) => ({ ...state, error: message }));
          }
        } finally {
          if (job) jobStore.saveJob(id, job);
        }
      });
    } catch (error) {
      const message = safeError(error);
      jobStore.report(jobStore.failure({ id, stage: "automatic", error, message }));
      throw error;
    }
  }

  async function apply(paseo: PaseoApi, id: string, resultId: string) {
    if (runtime.tasks.has(id))
      throw new TitleFailureError("session.processing", TITLE_MESSAGES.processing);
    const result = store.read(id).result;
    if (!result || result.id !== resultId)
      throw new TitleFailureError("session.changed", TITLE_MESSAGES.changed);
    if (result.applied) throw new TitleFailureError("title.applied", TITLE_MESSAGES.applied);
    const job = runtime.jobs.get(id) ?? store.read(id).jobs.at(-1);
    if (!job || job.phase !== "error" || job.result?.id !== result.id || !result.retryable)
      throw new TitleFailureError("session.changed", TITLE_MESSAGES.changed);
    let applied = false;
    await runtime.enqueue(
      id,
      async (signal) => {
        try {
          applied = await workflow.commitTitle(paseo, job, result, signal, true);
          if (applied) {
            job.feedback = undefined;
          }
          runtime.setTrackedJob(id, job);
          jobStore.saveJob(id, job);
        } catch (error) {
          const aborted = signal.aborted;
          job.phase = aborted ? "canceled" : "error";
          job.error = aborted ? null : safeError(error);
          runtime.setTrackedJob(id, job);
          if (!aborted) {
            jobStore.report(
              jobStore.failure({
                id,
                job,
                stage: "applying",
                error,
                message: job.error!,
              }),
            );
            store.update(id, (state) => ({ ...state, error: job.error }));
          }
          jobStore.saveJob(id, job);
          throw error;
        }
      },
      { rejectOnCancel: true },
    );
    return { applied };
  }

  return { rename, automatic, apply };
}
