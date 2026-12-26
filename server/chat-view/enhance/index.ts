import { createHash } from "node:crypto";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import {
  previewEnhanceRpc,
  enhancePromptRpc,
  notAppliedResult,
  runEnhancement,
  type EnvironmentProfile,
} from "../../../shared/chat-view/enhance";
import type { ToolkitSettings } from "../../../shared/settings/plugin";
import { skippedReferences } from "./manifest";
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
  readSettings: () => Promise<ToolkitSettings>,
  models: ModelStore,
): void {
  async function prepare(context: PluginHandlerContext, workspaceId?: string) {
    if (!(await readSettings()).enhanceEnabled) return { code: "disabled" } as const;
    const provider = models.resolve(workspaceId);
    if (!provider.baseUrl || !provider.model) return { code: "notConfigured" } as const;
    const root = workspaceId ? await resolveRoot(context, workspaceId) : undefined;
    if (workspaceId && root === undefined) return { code: "workspaceUnavailable" } as const;
    const profile = root ? await collectEnvironmentProfile(root) : EMPTY_PROFILE;
    // Git 变更路径随 Agent 写文件频繁变化，不计入指纹，发送时使用当时的工作区状态。
    // 模型、项目事实和文档摘录仍须与预览一致。
    const fingerprint = () => {
      const { hotspots: _, ...stable } = profile;
      return createHash("sha256")
        .update(JSON.stringify([workspaceId, provider.baseUrl, provider.model, stable]))
        .digest("hex");
    };
    return { profile, provider, fingerprint, root };
  }

  server.handle(previewEnhanceRpc, async (input, context) => {
    const prepared = await prepare(context, input.workspaceId);
    if (prepared.code) throw new Error(prepared.code);
    const { references, ...facts } = prepared.profile;
    return {
      fingerprint: prepared.fingerprint(),
      model: prepared.provider.model,
      profileBytes: input.workspaceId ? Buffer.byteLength(JSON.stringify(facts)) : 0,
      references: references.map(({ path, excerpt }) => ({
        path,
        bytes: Buffer.byteLength(excerpt),
      })),
      skipped: prepared.root ? await skippedReferences(prepared.root, references) : [],
    };
  });

  server.handle(enhancePromptRpc, async (input, context) => {
    const prepared = await prepare(context, input.workspaceId);
    if (prepared.code) return notAppliedResult(input.raw, { code: prepared.code });
    const { baseUrl, apiKey, model } = prepared.provider;
    let { profile } = prepared;
    const { preview } = input;
    if (preview) {
      if (preview.fingerprint !== prepared.fingerprint())
        return notAppliedResult(input.raw, { code: "previewExpired" });
      const references = profile.references.filter(({ path }) => !preview.exclude.includes(path));
      profile = preview.draftOnly
        ? EMPTY_PROFILE
        : { ...(preview.exclude.includes("profile") ? EMPTY_PROFILE : profile), references };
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
