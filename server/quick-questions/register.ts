import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  canSendQuestionToStatus,
  cancelSummary,
  claimWorkspace,
  readSummary,
  removeCandidate,
  readWorkspace,
  readWorkspaceChanges,
  readSummaryChanges,
  workspaceVersion,
  summaryVersion,
  saveQuestions,
  saveSummarySettings,
  sendQuestion,
  startSummary,
} from "../../shared/quick-questions/contracts";
import { createStorage, publicWorkspace } from "./storage";
import { createJobs } from "./jobs";
import type { ModelStore } from "../models/storage";
import { LocalizedError } from "../../shared/core/i18n-core";
import { backgroundPaseo } from "../platform/paseo/host-client";

export function registerQuickQuestions(
  server: PluginServerContext,
  models: ModelStore,
  readFeatures: () => Promise<{ quickQuestionsEnabled: boolean }>,
) {
  const storage = createStorage();
  const jobs = createJobs();
  async function publicData(workspaceId: string) {
    return {
      ...publicWorkspace(storage.read(workspaceId)),
      syncToken: storage.version(workspaceId),
      featureEnabled: (await readFeatures()).quickQuestionsEnabled,
      model: models.read(workspaceId).effectiveModel,
    };
  }
  server.handle(claimWorkspace, async ({ workspaceId }, { paseo }) => {
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    return { claimed: workspace !== null };
  });
  server.handle(readWorkspace, ({ workspaceId }) => publicData(workspaceId));
  server.handle(readWorkspaceChanges, async ({ workspaceId, known }) => {
    const data = await publicData(workspaceId);
    return workspaceVersion(data) === known ? null : data;
  });
  server.handle(readSummaryChanges, ({ workspaceId, known }) => {
    const job = jobs.read(workspaceId);
    const unchanged = summaryVersion(job) === known;
    return { unchanged, job: unchanged ? null : job };
  });
  async function ensureFeatureEnabled() {
    if (!(await readFeatures()).quickQuestionsEnabled)
      throw new LocalizedError("quickQuestions.error.featureDisabled");
  }
  server.handle(saveQuestions, async ({ workspaceId, revision, questions, enabled }) => {
    await ensureFeatureEnabled();
    storage.save(workspaceId, revision, (current) => ({ ...current, questions, enabled }));
    return publicData(workspaceId);
  });
  server.handle(
    saveSummarySettings,
    async ({ workspaceId, revision, historyLimit, summaryPrompt }) => {
      await ensureFeatureEnabled();
      storage.save(workspaceId, revision, (current) => ({
        ...current,
        historyLimit,
        summaryPrompt: summaryPrompt ?? current.summaryPrompt,
      }));
      return publicData(workspaceId);
    },
  );
  server.handle(startSummary, async ({ workspaceId }, { paseo }) => {
    await ensureFeatureEnabled();
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    if (!workspace) throw new LocalizedError("quickQuestions.error.workspaceUnavailable");
    const settings = storage.read(workspaceId);
    // 总结在后台读取时间线，会比处理函数活得久，不能使用调用方作用域的 context.paseo。
    return jobs.start(
      backgroundPaseo(server, paseo),
      workspaceId,
      models.resolve(workspaceId),
      settings.historyLimit,
      settings.summaryPrompt,
    );
  });
  server.handle(removeCandidate, async ({ workspaceId, jobId, candidateId }) => {
    await ensureFeatureEnabled();
    return jobs.removeCandidate(workspaceId, jobId, candidateId);
  });
  server.handle(readSummary, ({ workspaceId }) => jobs.read(workspaceId));
  server.handle(cancelSummary, ({ workspaceId }) => ({ canceled: jobs.cancel(workspaceId) }));
  server.handle(sendQuestion, async ({ workspaceId, agentId, text }, { paseo }) => {
    await ensureFeatureEnabled();
    if (!storage.read(workspaceId).enabled)
      throw new LocalizedError("quickQuestions.error.featureDisabled");
    const agent = paseo.agents.ref(agentId);
    const result = await agent.refresh();
    if (!result || result.agent.workspaceId !== workspaceId)
      throw new LocalizedError("quickQuestions.error.conversationUnavailable");
    if (result.agent.archivedAt)
      throw new LocalizedError("quickQuestions.error.conversationArchived");
    if (!canSendQuestionToStatus(result.agent.status))
      throw new LocalizedError("quickQuestions.error.waitIdle");
    // 发送接口会按需恢复已关闭或出错结束的会话，无需提前 reload。
    await agent.send(text);
    return { sent: true };
  });
  return () => jobs.dispose();
}
