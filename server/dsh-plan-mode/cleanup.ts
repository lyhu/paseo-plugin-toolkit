import type { JsonValue } from "@getpaseo/protocol/agent-types";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { DSH_PLAN_MODE_DEFAULT_APPLIED } from "../../shared/dsh-plan-mode/constants";

/**
 * 草稿 metadata 会随创建原样存到新 Agent 上。默认关闭的标记只是草稿期的内部记录，
 * 创建前从 metadata 中删掉，避免留在新对话里。
 */
export function withoutDshPlanModeDefaultMarker(
  metadata: Readonly<Record<string, JsonValue>> | undefined,
): Record<string, JsonValue> | undefined {
  if (!metadata || !(DSH_PLAN_MODE_DEFAULT_APPLIED in metadata)) return undefined;
  const { [DSH_PLAN_MODE_DEFAULT_APPLIED]: _marker, ...rest } = metadata;
  return rest;
}

export function registerDshPlanModeMetadataCleanup(server: PluginServerContext) {
  return server.addHook("agent.create.before", async ({ request }) => {
    const metadata = withoutDshPlanModeDefaultMarker(request.metadata);
    if (!metadata) return;
    return { ...request, metadata };
  });
}
