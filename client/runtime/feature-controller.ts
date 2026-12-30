import type { PaseoAgent } from "../platform/paseo/types";
import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { toolkitSettings, type ToolkitSettings } from "../../shared/settings/plugin";
import { createEnhanceDomain } from "../prompt-enhancement";
import type { FeatureDomain } from "../platform/feature/domain";
import { createReadonlyDomain } from "../chat-view/readonly";
import { createStickyDomain } from "../chat-view/sticky";
import { createCompactActivity } from "../compact/register";
import { setLocalePreference } from "../platform/i18n";
import { scheduleVisiblePoll } from "../platform/web/visibility";

type SwitchKey = "stickyEnabled" | "readonlyMessagesEnabled";

/** 对宿主设置对象做字段级浅比较，避免 60s 对账轮询无变更时重复 fan-out。 */
function settingsEqual(a: ToolkitSettings, b: ToolkitSettings): boolean {
  const keysA = Object.keys(a) as Array<keyof ToolkitSettings>;
  const keysB = Object.keys(b) as Array<keyof ToolkitSettings>;
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

export { createSerialQueue, type LifecycleTask } from "./serial-queue";

function isPromiseLike(value: unknown): value is PromiseLike<void> {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as PromiseLike<void>).then === "function"
  );
}

/**
 * 全局插件特性控制器：统一拥有宿主设置读取/轮询、语言状态写入与各领域开关 fan-out。
 * 每个领域声明自己读取的开关字段以及 attach/detach/agent 回调，新增特性只需注册到 `domains`。
 */
export function createFeatureController(
  client: PluginClientContext,
  onSettingsChange: (values: ToolkitSettings) => void,
) {
  const compact = createCompactActivity(client);
  const enhance = createEnhanceDomain(client);
  const domains: FeatureDomain<SwitchKey>[] = [createStickyDomain(client), createReadonlyDomain()];
  const registeredAgents = new Set<string>();
  let cancelPoll: (() => void) | undefined;
  let stopped = false;
  let generation = 0;
  let lastApplied: ToolkitSettings | undefined;

  function apply(values: ToolkitSettings) {
    if (stopped) return;
    generation += 1;
    if (lastApplied && settingsEqual(lastApplied, values)) return;
    lastApplied = { ...values };
    onSettingsChange(values);
    compact.apply(values.compactEnabled ? values.compactDisplayMode : undefined);
    // 运行时语言唯一写入点：其它模块均从 `client/platform/i18n` 读取或订阅。
    setLocalePreference(values.language);
    for (const domain of domains) domain.setEnabled(values[domain.settingKey]);
    enhance.setEnabled(values.enhanceEnabled, values.stickyEnabled);
  }

  // 设置页 Hook 可立即推动当前窗口更新；轮询覆盖无 composer 挂载的归档对话或其他客户端变更。
  async function refresh() {
    const started = generation;
    try {
      const result = await client.rpc(settingsRpc(toolkitSettings.id).read, {});
      if (!stopped && generation === started) {
        const parsed =
          result.status === "ready" ? toolkitSettings.schema.safeParse(result.values) : undefined;
        if (parsed?.success) {
          if (!lastApplied || !settingsEqual(lastApplied, parsed.data)) apply(parsed.data);
        } else if (!lastApplied) {
          // 设置无效时按默认值运行，避免按设置挂载的贡献点永不注册；修复后由设置页或轮询覆盖。
          apply(toolkitSettings.schema.parse({}));
        }
      }
    } catch {
      // 宿主断开时保留当前状态，错误提示由设置页负责。
    } finally {
      if (!stopped)
        cancelPoll = scheduleVisiblePoll(() => {
          void refresh();
        }, 60_000);
    }
  }
  void refresh();

  return {
    apply,
    registerAgent(agent: PaseoAgent) {
      if (stopped) return;
      registeredAgents.add(agent.id);
      for (const domain of domains) domain.registerAgent?.(agent);
      enhance.registerAgent?.(agent);
    },
    unregisterAgent(agentId: string) {
      if (stopped) return;
      registeredAgents.delete(agentId);
      for (const domain of domains) domain.unregisterAgent?.(agentId);
      enhance.unregisterAgent?.(agentId);
    },
    resetAgents() {
      if (stopped || registeredAgents.size === 0) return;
      const staleIds = Array.from(registeredAgents);
      registeredAgents.clear();
      for (const agentId of staleIds) {
        for (const domain of domains) domain.unregisterAgent?.(agentId);
        enhance.unregisterAgent?.(agentId);
      }
    },
    cleanup() {
      if (stopped) return;
      stopped = true;
      registeredAgents.clear();
      compact.dispose();
      cancelPoll?.();
      cancelPoll = undefined;
      const pending: Array<PromiseLike<unknown>> = [];
      const enhancement = enhance.dispose();
      if (isPromiseLike(enhancement)) pending.push(enhancement);
      for (const domain of domains) {
        const result = domain.dispose() as unknown;
        if (isPromiseLike(result)) pending.push(result);
      }
      return pending.length ? Promise.all(pending).then(() => undefined) : undefined;
    },
  };
}
