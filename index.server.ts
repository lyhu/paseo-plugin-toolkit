import { cleanupAll } from "./shared/cleanup";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerQuickQuestions } from "./server/quick-questions/register";
import { registerModels } from "./server/models/register";
import { createModelStore } from "./server/models/storage";
import { toolkitSettings } from "./shared/settings/plugin";
import { registerEnhance } from "./server/chat-view/enhance";
import { LocalizedError } from "./shared/i18n-core";
import { registerProjectTree } from "./server/project-tree/register";
import { registerWorkbenchAI } from "./server/workbench/register-ai";
import { registerWorkbenchState } from "./server/workbench/state";
import { registerWorkbenchSearch } from "./server/workbench/search";
import { memoryContext } from "./shared/workbench/state";
import { registerSessionTitle } from "./server/session-title/register";
import registerBots from "./server/bots/register";
import { registerBranchChat } from "./server/branch-chat/register";
import { registerDshPlanModeMetadataCleanup } from "./server/dsh-plan-mode/cleanup";
import { registerComposerPrediction } from "./server/composer-prediction/register";
import type { PaseoApi } from "./server/paseo-types";
import { hostPaseo } from "./server/paseo/host-client";

export default function contribute(server: PluginServerContext) {
  let latestPaseo: PaseoApi | null = null;
  const hostApiListeners = new Set<(paseo: PaseoApi) => void>();
  const shareHostApi = (paseo: PaseoApi) => {
    if (paseo === latestPaseo) return;
    latestPaseo = paseo;
    for (const listener of hostApiListeners) listener(paseo);
  };
  const subscribeHostApi = (listener: (paseo: PaseoApi) => void) => {
    hostApiListeners.add(listener);
    if (latestPaseo) listener(latestPaseo);
    return () => {
      hostApiListeners.delete(listener);
    };
  };
  // Paseo 0.23+ 直接提供插件自身的长期客户端；处理函数上下文里的 `paseo` 只在本次调用内有效，
  // 绝不能共享给 Bots 的后台任务。旧宿主没有长期客户端时，才退回共享处理函数收到的 API。
  const longLived = hostPaseo(server);
  if (longLived) shareHostApi(longLived);
  // 共享任意 RPC / 生命周期钩子收到的宿主 Paseo API，避免 Bots 独立建立冗余连接。
  const sharedServer: PluginServerContext = {
    ...server,
    handle: ((contract: unknown, handler: (...args: unknown[]) => unknown) =>
      server.handle(
        contract as never,
        ((input: unknown, context: { paseo?: PaseoApi }) => {
          if (!longLived && context?.paseo) shareHostApi(context.paseo);
          return handler(input, context);
        }) as never,
      )) as PluginServerContext["handle"],
    addHook: ((name: unknown, handler: (...args: unknown[]) => unknown) =>
      server.addHook(
        name as never,
        ((event: unknown, context: { paseo?: PaseoApi }) => {
          if (!longLived && context?.paseo) shareHostApi(context.paseo);
          return handler(event, context);
        }) as never,
      )) as PluginServerContext["addHook"],
  };

  const workbench = registerWorkbenchState(sharedServer);
  registerProjectTree(sharedServer, workbench);
  const disposeSearch = registerWorkbenchSearch(sharedServer);
  const disposeAI = registerWorkbenchAI(sharedServer, {
    readContext: async (scope) => memoryContext(workbench.read().memories, scope ?? "personal"),
  });
  const models = createModelStore();
  registerModels(sharedServer, models);
  registerBranchChat(sharedServer);
  const disposeDshPlanMode = registerDshPlanModeMetadataCleanup(sharedServer);
  const disposeTitles = registerSessionTitle(sharedServer, models, disposeSearch.removeSession);
  const settings = sharedServer.registerSettings(toolkitSettings);
  const readFeatures = async () => {
    const state = await settings.read();
    if (state.status !== "ready") throw new LocalizedError("settings.error.unavailable");
    return state.values;
  };
  registerEnhance(sharedServer, readFeatures, models);
  const disposePredictions = registerComposerPrediction(
    sharedServer,
    models,
    readFeatures,
    (listener) =>
      settings.subscribe((state) => {
        listener(state.status === "ready" ? state.values.composerPredictionEnabled : false);
      }),
  );
  const disposeQuestions = registerQuickQuestions(sharedServer, models, readFeatures);
  const disposeBots = registerBots(sharedServer, settings, { subscribeHostApi });
  return () =>
    cleanupAll(
      disposeBots,
      disposeTitles,
      disposeQuestions,
      disposePredictions,
      disposeSearch,
      disposeAI,
      disposeDshPlanMode,
      () => hostApiListeners.clear(),
    );
}
