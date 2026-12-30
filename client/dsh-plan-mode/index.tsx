import { useEffect, useRef } from "react";
import type { PluginClientContext, PluginComposer } from "@getpaseo/plugin/client";
import { useComposer } from "@getpaseo/plugin/client";
import {
  DSH_PLAN_MODE_DEFAULT_APPLIED,
  DSH_PLAN_MODE_OPTION,
} from "../../shared/dsh-plan-mode/constants";

type PlanModeDefaultInput = Pick<PluginComposer, "context" | "agent">;

/**
 * 对一个输入框应执行的默认值处理：
 * - `none`：不处理；
 * - `mark`：Plan mode 本就关闭，只记下「已处理」，之后用户手动打开也不再干预；
 * - `turn-off`：Plan mode 被「上次使用」带回为开启，改回关闭并记下「已处理」。
 */
export type DshPlanModeDefaultAction = "none" | "mark" | "turn-off";

/** provider ID 中含独立的 `dsh` 片段（如 `dsh-pi`、`paseo-dsh-direct`）即视为 DSH。 */
export function isDshProvider(provider: string | null | undefined): boolean {
  if (!provider) return false;
  return provider
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .includes("dsh");
}

/**
 * 决定这个输入框是否需要把 DSH 的 Plan mode 从「上次使用」带回来的开启状态改回关闭。
 *
 * - 只处理 DSH provider 的草稿 / New workspace，不碰运行中 Agent 与其他 provider；
 * - 每个草稿对每个 DSH provider 只判断一次：第一次见到时无论 Plan mode 是否开启都会记下标记，
 *   这样用户之后手动打开 Plan mode 不会被当成「上次使用」的默认值再改回去；
 * - 只认布尔值 `true` 的 `planMode`（DSH 的 provider 控件键）。
 */
export function dshPlanModeDefaultAction(input: PlanModeDefaultInput): DshPlanModeDefaultAction {
  const { provider, options, metadata } = input.agent;
  if (input.context === "agent" || !provider || !isDshProvider(provider)) return "none";
  const marker = metadata[DSH_PLAN_MODE_DEFAULT_APPLIED];
  // `true` 为早期版本写下的标记（不区分 provider），同样视为已处理。
  if (marker === true || marker === provider) return "none";
  return options[DSH_PLAN_MODE_OPTION] === true ? "turn-off" : "mark";
}

/**
 * 不渲染任何 UI 的 composer item。它在 Agent、草稿与 New workspace 输入框都会挂载，
 * 只在 DSH 草稿第一次出现时动作：Plan mode 被默认带回开启时先调用公开的 setOptions
 * 改回 false（Paseo 的草稿 setOption 同时会把 false 记成该 provider 的「上次使用」，
 * 后续新建草稿自然就是关闭的），再在草稿 metadata 上记下已处理的 provider。
 * 先改选项再记标记：即使记标记失败，下次也只会补记标记，不会留下开启的 Plan mode。
 */
export function DshPlanModeDefaultOff() {
  const composer = useComposer();
  // 正在处理（或已处理完、等待新快照）的 provider，避免快照更新时重复写入。
  const handled = useRef<string | null>(null);
  const action = dshPlanModeDefaultAction(composer);
  const provider = composer.agent.provider;
  const marker = composer.agent.metadata[DSH_PLAN_MODE_DEFAULT_APPLIED];
  useEffect(() => {
    // 宿主复用同一组件实例切换到新草稿或非 DSH 上下文时，复位去重标记以免跳过新草稿的默认关闭。
    if (action === "none") {
      if (handled.current !== null && marker !== handled.current && marker !== true) {
        handled.current = null;
      }
      return;
    }
    if (!provider || handled.current === provider) return;
    handled.current = provider;
    void (async () => {
      try {
        if (action === "turn-off") await composer.setOptions({ [DSH_PLAN_MODE_OPTION]: false });
        await composer.setMetadata({ [DSH_PLAN_MODE_DEFAULT_APPLIED]: provider });
      } catch (error) {
        // 允许下一次快照更新时重试。
        if (handled.current === provider) handled.current = null;
        console.warn("[toolkit] 关闭 DSH Plan mode 默认值失败", error);
      }
    })();
  }, [action, composer, marker, provider]);
  return null;
}

export function registerDshPlanModeDefaultOff(client: PluginClientContext) {
  return client.addComposerItem({
    id: "dsh-plan-mode-default-off",
    Component: DshPlanModeDefaultOff,
  });
}
