import type { PluginClientContext } from "@getpaseo/plugin/client";
import { subscribeLocale } from "../../platform/i18n";
import { createAgentPills } from "../../platform/feature/agent-pills";
import type { FeatureDomain } from "../../platform/feature/domain";
import { cleanupStickyMessages } from "./StickyBar";
import { createStickyPill } from "./pill";

/**
 * 吸顶栏由 `useStickyMessage` 在发现视口时自行挂载，全局关闭时通过卸载所有 pill 并调用
 * `cleanupStickyMessages()` 彻底拆除；重新打开时无需额外全局注册，pill 会自动重新挂载。
 */
export function createStickyDomain(client: PluginClientContext): FeatureDomain<"stickyEnabled"> {
  const pills = createAgentPills((agent) => createStickyPill(client, agent));
  // pill 标题在注册时固定，切换语言时需重建。
  const unsubscribeLocale = subscribeLocale(() => pills.refresh());
  return {
    settingKey: "stickyEnabled",
    setEnabled(enabled) {
      if (!enabled) cleanupStickyMessages();
      pills.setEnabled(enabled);
    },
    registerAgent: (agent) => pills.registerAgent(agent),
    unregisterAgent: (agentId) => pills.unregisterAgent(agentId),
    dispose() {
      unsubscribeLocale();
      cleanupStickyMessages();
      pills.dispose();
    },
  };
}
