import type { TitleJob } from "../../../shared/session-title/contracts";
import { working } from "../../../shared/session-title/contracts";
import type { PaseoAgent, PaseoApi } from "../../platform/paseo/types";
import { TITLE_MESSAGES, TitleFailureError } from "../errors";
import type { TitleStore } from "../storage";
import type { TitleJobStore } from "./jobs";
import type { TitleRuntime } from "./runtime";
import type { TitleWorkflow } from "./workflow";

/** 负责归档命名、`/clear` 排队等待与插件重启后的归档意图核实恢复。 */
export function createArchiveTitleController(deps: {
  store: TitleStore;
  runtime: TitleRuntime;
  jobStore: TitleJobStore;
  workflow: TitleWorkflow;
}) {
  const { store, runtime, jobStore, workflow } = deps;

  function launchArchiveTitle(paseo: PaseoApi, id: string, job: TitleJob) {
    // 启动 runTitle 前先持久化状态为 reading，避免晚到的 archive hook 重复启动或覆盖已完成状态。
    job.phase = "reading";
    runtime.setTrackedJob(id, job);
    jobStore.saveJob(id, job);
    void workflow.runTitle(paseo, id, job);
  }

  async function recover(paseo: PaseoApi, onlyId?: string) {
    if (runtime.isDisposed()) return { resumed: 0 };
    const states = onlyId ? [store.read(onlyId)] : store.list();
    if (!onlyId) jobStore.clearInterruptedJobs(states);
    let resumed = 0;
    for (const state of states) {
      const id = state.agentId;
      if (
        !id ||
        !state.archiveRequest ||
        runtime.isBlocked(id) ||
        state.deleting ||
        runtime.tasks.has(id) ||
        runtime.recovering.has(id) ||
        runtime.pendingClears.has(id)
      )
        continue;
      const job = state.jobs.find((entry) => entry.id === state.archiveRequest!.jobId);
      if (!job) continue;
      runtime.recovering.add(id);
      let inspected = false;
      try {
        const agent = await workflow.ensureIdle(paseo, id, true);
        if (runtime.isDisposed() || store.read(id).archiveRequest?.jobId !== job.id) continue;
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
        store.update(id, (value) => ({
          ...value,
          archivedAt: agent.archivedAt ?? null,
          archiveRequest: value.archiveRequest
            ? { ...value.archiveRequest, archivedAt: agent.archivedAt ?? null }
            : null,
        }));
        job.phase = "queued";
        job.error = null;
        delete job.failure;
        runtime.setTrackedJob(id, job);
        jobStore.saveJob(id, job);
        void workflow.runTitle(paseo, id, job);
        resumed++;
      } catch (error) {
        if (runtime.isDisposed() || store.read(id).archiveRequest?.jobId !== job.id) continue;
        job.phase = "error";
        job.error = TITLE_MESSAGES.archiveUnverified;
        runtime.setTrackedJob(id, job);
        jobStore.report(jobStore.failure({ id, job, stage: "recover", error, message: job.error }));
        jobStore.saveJob(id, job);
        store.update(id, (value) => ({
          ...value,
          archiveRequest: inspected ? null : value.archiveRequest,
          error: job.error,
        }));
      } finally {
        runtime.recovering.delete(id);
      }
    }
    return { resumed };
  }

  function archived(id: string, at: string, paseo?: PaseoApi) {
    if (runtime.isBlocked(id)) return;
    const state = store.update(id, (value) => ({
      ...value,
      archivedAt: at,
      archiveRequest: value.archiveRequest
        ? { ...value.archiveRequest, archivedAt: value.archiveRequest.archivedAt ?? at }
        : null,
    }));
    runtime.stopWaiting(id);
    if (!state.archiveRequest) return jobStore.invalidate(id);
    if (!paseo || runtime.isDisposed() || runtime.recovering.has(id)) return;
    const tracked = runtime.jobs.get(id);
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
  }

  async function archive(paseo: PaseoApi, id: string) {
    if (runtime.isDisposed())
      throw new TitleFailureError("session.stopped", TITLE_MESSAGES.stopped);
    const initial = store.read(id);
    if (initial.archiveRequest) {
      await recover(paseo);
      return { archived: Boolean(store.read(id).archivedAt) };
    }
    const agent = await workflow.ensureIdle(paseo, id, true);
    if (agent.archivedAt) return { archived: true };
    if (store.read(id).archiveRequest) return { archived: false };
    runtime.recovering.add(id);
    jobStore.invalidate(id);
    const job = jobStore.newJob(id, "archive");
    store.update(id, (state) => ({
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
      const archivedResult = await paseo.agents.ref(id).archive();
      store.update(id, (state) => ({
        ...state,
        archivedAt: archivedResult.archivedAt,
        archiveRequest: state.archiveRequest
          ? { ...state.archiveRequest, archivedAt: archivedResult.archivedAt }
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
        store.update(id, (state) => ({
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
      jobStore.report(jobStore.failure({ id, job, stage: "archive", error, message: job.error }));
      jobStore.saveJob(id, job);
      store.update(id, (state) => ({
        ...state,
        archiveRequest: actual ? null : state.archiveRequest,
        error: job.error,
      }));
      throw new TitleFailureError("archive.failed", job.error, { cause: error });
    } finally {
      runtime.recovering.delete(id);
    }
  }

  async function queueClear(paseo: PaseoApi, id: string) {
    if (runtime.isDisposed())
      throw new TitleFailureError("session.stopped", TITLE_MESSAGES.stopped);
    const agent = await workflow.ensureIdle(paseo, id);
    if (agent.archivedAt)
      throw new TitleFailureError("session.unavailable", TITLE_MESSAGES.unavailable);
    const scheduleVerify = () =>
      runtime.scheduleClearWait(id, () => {
        void recover(paseo, id).catch((error) => console.warn("[toolkit] 归档状态核实失败", error));
      });
    const initial = store.read(id);
    if (initial.archiveRequest) {
      const pending = initial.jobs.find((entry) => entry.id === initial.archiveRequest!.jobId);
      if (pending && working(pending)) {
        if (initial.archiveRequest.archivedAt === null && !runtime.pendingClears.has(id)) {
          scheduleVerify();
        }
        return pending;
      }
    }
    jobStore.invalidate(id);
    // 原生 /clear 负责归档和跳转，此处只持久化命名任务。
    const job = jobStore.newJob(id, "archive");
    store.update(id, (state) => ({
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
    scheduleVerify();
    return job;
  }

  return {
    recover,
    archived,
    archive,
    queueClear,
  };
}
