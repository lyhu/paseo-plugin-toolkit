import { working } from "../../shared/session-title/contracts";
import type { PaseoApi } from "../platform/paseo/types";
import { TITLE_MESSAGES, TitleFailureError } from "./errors";
import { createArchiveTitleController } from "./service/archive";
import { createTitleJobStore } from "./service/jobs";
import { createTitleOperations } from "./service/operations";
import { safeError, type ExpectedSession, type TitleServiceOptions } from "./service/policy";
import { createTitleRuntime } from "./service/runtime";
import { createTitleWorkflow } from "./service/workflow";

/** 组装并暴露会话标题命名服务的全部公开接口。 */
export function createTitleService(options: TitleServiceOptions) {
  const { store } = options;
  const runtime = createTitleRuntime(store);
  const jobStore = createTitleJobStore({
    store,
    runtime,
    onFailure: options.onFailure,
  });
  const workflow = createTitleWorkflow({
    store,
    models: options.models,
    settings: options.settings,
    rename: options.rename,
    client: options.client,
    runtime,
    jobStore,
  });
  const operations = createTitleOperations({
    store,
    settings: options.settings,
    runtime,
    jobStore,
    workflow,
  });
  const archive = createArchiveTitleController({
    store,
    runtime,
    jobStore,
    workflow,
  });

  return {
    rename: operations.rename,
    async block(id: string) {
      jobStore.invalidate(id);
      runtime.markBlocked(id);
      store.update(id, (state) => ({
        ...state,
        agentId: id,
        deleting: true,
        protected: true,
        archiveRequest: null,
      }));
      await runtime.tasks.get(id)?.done;
    },
    forget(id: string) {
      runtime.forget(id);
      store.remove(id);
      // 保留进程内删除封禁标记，防止删除后晚到的生命周期事件回写。
    },
    read: jobStore.read,
    job: jobStore.findJob,
    list: jobStore.list,
    created(id: string, title: string | null, workspaceId: string | null = null) {
      if (runtime.isBlocked(id)) return;
      store.update(id, (state) => ({
        ...state,
        agentId: id,
        workspaceId,
        observedCreation: true,
        title,
      }));
    },
    archived: archive.archived,
    invalidate: jobStore.invalidate,
    automatic: operations.automatic,
    async start(paseo: PaseoApi, id: string, expected: ExpectedSession = {}) {
      try {
        if (runtime.isBlocked(id))
          throw new TitleFailureError("session.deleting", TITLE_MESSAGES.deleting);
        if (runtime.isDisposed())
          throw new TitleFailureError("session.stopped", TITLE_MESSAGES.stopped);
        if (working(runtime.jobs.get(id)) && runtime.jobs.get(id)?.source !== "automatic")
          return runtime.jobs.get(id)!;
        jobStore.invalidate(id);
        const job = jobStore.newJob(id, "command");
        void workflow.runTitle(paseo, id, job, expected);
        return job;
      } catch (error) {
        const message = safeError(error);
        jobStore.report(jobStore.failure({ id, stage: "start", error, message }));
        throw error;
      }
    },
    archive: archive.archive,
    queueClear: archive.queueClear,
    recover: archive.recover,
    cancel(id: string, jobId?: string) {
      if (runtime.isBlocked(id)) return false;
      const state = store.read(id);
      const current = runtime.jobs.get(id) ?? state.jobs.at(-1);
      // 仅允许撤销本次尚未归档的提交。
      if (jobId && (current?.id !== jobId || state.archiveRequest?.archivedAt)) return false;
      const active = runtime.tasks.has(id) || working(current);
      jobStore.invalidate(id);
      store.update(id, (value) => ({ ...value, archiveRequest: null }));
      return active;
    },
    apply: operations.apply,
    dispose: runtime.dispose,
    async settled(id: string) {
      await runtime.tasks.get(id)?.done;
    },
  };
}
