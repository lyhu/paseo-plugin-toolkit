import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerQuickQuestions } from "./server/quick-questions/register";
import { registerModels } from "./server/models/register";
import { createModelStore } from "./server/models/storage";
import { chatViewSettings } from "./shared/chat-view/settings";
import { registerEnhance } from "./server/chat-view/enhance";
import { LocalizedError } from "./shared/chat-view/i18n";
import { registerProjectTree } from "./server/project-tree/register";
import { registerWorkbenchAI } from "./server/workbench/register-ai";
import { registerWorkbenchState } from "./server/workbench/state";
import { registerWorkbenchSearch } from "./server/workbench/search";
import { memoryContext } from "./shared/workbench/state";
import { registerSessionTitle } from "./server/session-title/register";
import { registerEditorHighlight } from "./server/editor-highlight/register";
import registerBots from "./server/bots/register";

export default function contribute(server: PluginServerContext) {
  const disposeHighlight = registerEditorHighlight(server);
  const workbench = registerWorkbenchState(server);
  registerProjectTree(server, workbench);
  const disposeSearch = registerWorkbenchSearch(server);
  const disposeAI = registerWorkbenchAI(server, {
    readContext: async (scope) => memoryContext(workbench.read().memories, scope ?? "personal"),
  });
  const models = createModelStore();
  registerModels(server, models);
  const disposeTitles = registerSessionTitle(server, models, disposeSearch.removeSession);
  const settings = server.registerSettings(chatViewSettings);
  const readFeatures = async () => {
    const state = await settings.read();
    if (state.status !== "ready") throw new LocalizedError("settings.error.unavailable");
    return state.values;
  };
  registerEnhance(server, readFeatures, models);
  const disposeQuestions = registerQuickQuestions(server, models, readFeatures);
  const disposeBots = registerBots(server, settings);
  return async () => {
    await disposeBots();
    await disposeHighlight();
    await disposeTitles();
    disposeQuestions();
    disposeSearch();
    await disposeAI();
  };
}
