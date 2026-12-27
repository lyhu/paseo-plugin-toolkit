import { useEffect } from "react";
import type { PluginClientContext, PluginComposer } from "@getpaseo/plugin/client";
import { useComposer } from "@getpaseo/plugin/client";
import { DSH_PLAN_MODE_DEFAULT_APPLIED, DSH_PLAN_MODE_OPTION } from "../../shared/dsh-plan-mode";

type PlanModeDefaultInput = Pick<PluginComposer, "context" | "agent">;

/**
 * 这个输入框是否需要把 DSH 的 Plan mode 从「上次使用」带回来的开启状态改回关闭。
 *
 * - 只处理草稿 / New workspace，不碰运行中 Agent 的现有配置；
 * - 只认选项里存在布尔值的 `planMode`（DSH 的 provider 控件键）；
 * - 带过标记的草稿不再处理，用户手动打开 Plan mode 后才能保持开启。
 */
export function shouldDefaultDshPlanModeOff(input: PlanModeDefaultInput): boolean {
  return (
    input.context !== "agent" &&
    input.agent.options[DSH_PLAN_MODE_OPTION] === true &&
    input.agent.metadata[DSH_PLAN_MODE_DEFAULT_APPLIED] !== true
  );
}

/**
 * 不渲染任何 UI 的 composer item。它在 Agent、草稿与 New workspace 输入框都会挂载，
 * 但只在草稿里发现 DSH 的 planMode 默认开启时动作：先写下本草稿的标记，再调用
 * 公开的 setOptions 改回 false。Paseo 的草稿 setOption 同时会把 false 记成
 * 该 provider 的「上次使用」，于是后续新建草稿自然就是关闭的。
 */
export function DshPlanModeDefaultOff() {
  const composer = useComposer();
  useEffect(() => {
    if (!shouldDefaultDshPlanModeOff(composer)) return;
    void (async () => {
      try {
        await composer.setMetadata({ [DSH_PLAN_MODE_DEFAULT_APPLIED]: true });
        await composer.setOptions({ [DSH_PLAN_MODE_OPTION]: false });
      } catch (error) {
        console.warn("[toolkit] 关闭 DSH Plan mode 默认值失败", error);
      }
    })();
  }, [composer]);
  return null;
}

export function registerDshPlanModeDefaultOff(client: PluginClientContext) {
  return client.addComposerItem({
    id: "dsh-plan-mode-default-off",
    Component: DshPlanModeDefaultOff,
  });
}
