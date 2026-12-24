import type { PaseoAgent } from "../paseo-types";
import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { chatViewSettings, type ChatViewSettings } from "../../shared/settings/plugin";
import { createEnhanceDomain } from "../chat-view/enhance";
import type { FeatureDomain } from "../chat-view/feature";
import { createReadonlyDomain } from "../chat-view/readonly";
import { createStickyDomain } from "../chat-view/sticky";
import { createCompactActivity } from "../compact/register";
import { setLocalePreference } from "../i18n";
import { scheduleVisiblePoll } from "../web/visibility";

type SwitchKey = "stickyEnabled" | "readonlyMessagesEnabled";

/** 对宿主设置对象做字段级浅比较，避免 60s 对账轮询无变更时重复 fan-out。 */
function settingsEqual(a: ChatViewSettings, b: ChatViewSettings): boolean {
  const keysA = Object.keys(a) as Array<keyof ChatViewSettings>;
  const keysB = Object.keys(b) as Array<keyof ChatViewSettings>;
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

export type LifecycleTask = () => void | Promise<void>;

function isPromiseLike(value: unknown): value is PromiseLike<void> {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as PromiseLike<void>).then === "function"
  );
}

/**
 * 串行生命周期队列：空闲时同步启动任务前缀，若返回 Promise 则严格等待其 settle 后再执行下一项。
 * 这样既能保证异步清理与重新注册绝不交错，又不会给纯同步切换引入额外的微任务延迟。
 */
export function createSerialQueue() {
  let busy = false;
  const pending: LifecycleTask[] = [];
  let idleWaiters: Array<() => void> = [];

  const finishIdle = () => {
    busy = false;
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  };

  const drain = () => {
    while (pending.length > 0) {
      const next = pending.shift()!;
      busy = true;
      let result: void | Promise<void>;
      try {
        result = next();
      } catch (error) {
        console.error("[Toolkit] Serialized lifecycle task failed", error);
        continue;
      }
      if (isPromiseLike(result)) {
        result.then(
          () => drain(),
          (error) => {
            console.error("[Toolkit] Serialized lifecycle task failed", error);
            drain();
          },
        );
        return;
      }
    }
    finishIdle();
  };

  return {
    enqueue(task: LifecycleTask): void {
      pending.push(task);
      if (!busy) drain();
    },
    flush(): Promise<void> {
      if (!busy && pending.length === 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        idleWaiters.push(resolve);
      });
    },
  };
}

/**
 * 全局插件特性控制器：统一拥有宿主设置读取/轮询、语言状态写入与各领域开关 fan-out。
 * 每个领域声明自己读取的开关字段以及 attach/detach/agent 回调，新增特性只需注册到 `domains`。
 */
export function createFeatureController(
  client: PluginClientContext,
  onSettingsChange: (values: ChatViewSettings) => void,
) {
  const compact = createCompactActivity(client);
  const enhance = createEnhanceDomain(client);
  const domains: FeatureDomain<SwitchKey>[] = [createStickyDomain(client), createReadonlyDomain()];
  let cancelPoll: (() => void) | undefined;
  let stopped = false;
  let generation = 0;
  let lastApplied: ChatViewSettings | undefined;

  function apply(values: ChatViewSettings) {
    if (stopped) return;
    generation += 1;
    if (lastApplied && settingsEqual(lastApplied, values)) return;
    lastApplied = { ...values };
    onSettingsChange(values);
    compact.apply(values.compactEnabled ? values.compactDisplayMode : undefined);
    // 运行时语言唯一写入点：其它模块均从 `client/i18n` 读取或订阅。
    setLocalePreference(values.language);
    for (const domain of domains) domain.setEnabled(values[domain.settingKey]);
    enhance.setEnabled(values.enhanceEnabled, values.stickyEnabled);
  }

  // 设置页 Hook 可立即推动当前窗口更新；轮询覆盖无 composer 挂载的归档对话或其他客户端变更。
  async function refresh() {
    const started = generation;
    try {
      const result = await client.rpc(settingsRpc(chatViewSettings.id).read, {});
      if (!stopped && generation === started && result.status === "ready") {
        const parsed = chatViewSettings.schema.safeParse(result.values);
        if (parsed.success && (!lastApplied || !settingsEqual(lastApplied, parsed.data))) {
          apply(parsed.data);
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
      for (const domain of domains) domain.registerAgent?.(agent);
      enhance.registerAgent?.(agent);
    },
    unregisterAgent(agentId: string) {
      if (stopped) return;
      for (const domain of domains) domain.unregisterAgent?.(agentId);
      enhance.unregisterAgent?.(agentId);
    },
    cleanup() {
      if (stopped) return;
      stopped = true;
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
