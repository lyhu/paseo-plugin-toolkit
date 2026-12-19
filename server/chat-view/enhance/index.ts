import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import {
  enhancePromptRpc,
  notAppliedResult,
  runEnhancement,
  type EnvironmentProfile,
} from "../../../shared/chat-view/enhance";
import type { ChatViewSettings } from "../../../shared/chat-view/settings";
import { collectEnvironmentProfile } from "./probe";
import { createProvider } from "./provider";

import type { ModelStore } from "../../models/storage";

const EMPTY_PROFILE: EnvironmentProfile = {
  root: "",
  projectKind: "unknown",
  languages: [],
  packageManagers: [],
  frameworks: [],
  commands: {},
  conventions: [],
  constraints: [],
  hotspots: [],
  references: [],
};

export function registerEnhance(
  server: PluginServerContext,
  readSettings: () => Promise<ChatViewSettings>,
  models: ModelStore,
): void {
  server.handle(enhancePromptRpc, async (input, context) => {
    const settings = await readSettings();
    if (!settings.enhanceEnabled) return notAppliedResult(input.raw, { code: "disabled" });
    // 输入框可能是草稿或新建工作区页面，它们没有可查询的 agent，也拿不到工作区上下文。
    // 只有已知工作区才采集项目画像并走工作区模型覆盖；其余仍用插件自己配置的默认模型。
    const { baseUrl, apiKey, model } = models.resolve(input.workspaceId);
    if (!baseUrl || !model) return notAppliedResult(input.raw, { code: "notConfigured" });
    let profile = EMPTY_PROFILE;
    if (input.workspaceId) {
      const root = await resolveRoot(context, input.workspaceId);
      if (root === undefined) return notAppliedResult(input.raw, { code: "workspaceUnavailable" });
      profile = await collectEnvironmentProfile(root);
    }
    return runEnhancement({
      raw: input.raw,
      profile,
      provider: createProvider({ baseUrl, apiKey, model }),
    });
  });
}

/** 工作区查不到（或刷新失败）时返回 undefined，由调用方转成机器可读原因。 */
async function resolveRoot(
  context: PluginHandlerContext,
  workspaceId: string,
): Promise<string | undefined> {
  try {
    const workspace = await context.paseo.workspaces.ref(workspaceId).refresh();
    return workspace?.workspaceDirectory;
  } catch {
    return undefined;
  }
}
