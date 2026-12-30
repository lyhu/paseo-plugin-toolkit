import type { PluginButtonRegistration, PluginClientContext } from "@getpaseo/plugin/client";
import {
  requestComposerPrediction,
  type PredictionRequestStatus,
} from "../../shared/composer-prediction/contracts";
import { isAgentBusy } from "../../shared/core/paseo-helpers";
import { observeAgents } from "../platform/paseo/agent-directory";
import { createAgentPills } from "../platform/feature/agent-pills";
import { addOrderedComposerPill } from "../platform/feature/composer-pill-order";
import { tr } from "../platform/i18n";
import { feedbackText, FEEDBACK_MS } from "./feedback";

/** 按钮名称：与「快捷提问」「归档新建」同为四字短语。 */
const defaultLabel = () => tr("意图预判");
const ICON = "Telescope";

interface PillState {
  registration?: PluginButtonRegistration;
  busy: boolean;
  inFlight: boolean;
  stopped: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * 「意图预判」：在 Agent 输入框上方（与「快捷提问」同一组按钮）提供主动预测入口。
 * 点击后请求服务端针对最近一轮立即生成预测，结果沿用输入框预测的覆盖层显示，按 Tab 接受；
 * 会话运行中或请求进行中时禁用。
 */
export function registerPredictionRequestPills(client: PluginClientContext): () => void {
  const states = new Map<string, PillState>();
  const stopState = (id: string) => {
    const state = states.get(id);
    if (!state) return;
    state.stopped = true;
    if (state.timer !== undefined) clearTimeout(state.timer);
    states.delete(id);
  };
  const present = (state: PillState, label?: string) => {
    if (state.stopped) return;
    const text = label ?? defaultLabel();
    state.registration?.update({
      label: text,
      title: text,
      disabled: state.busy || state.inFlight,
    });
  };

  const pills = createAgentPills(
    (agent) => {
      stopState(agent.id);
      const state: PillState = { busy: isAgentBusy(agent), inFlight: false, stopped: false };
      states.set(agent.id, state);
      state.registration = addOrderedComposerPill(client, "prediction-request", {
        id: `composer-prediction-request-${agent.id}`,
        workspaceId: agent.workspaceId!,
        agentId: agent.id,
        button: {
          title: defaultLabel(),
          label: defaultLabel(),
          icon: ICON,
          disabled: state.busy,
          behavior: {
            kind: "action",
            onPress: async () => {
              // 并发锁：双击或慢响应期间不重复请求。
              if (state.stopped || state.busy || state.inFlight) return;
              if (state.timer !== undefined) clearTimeout(state.timer);
              state.timer = undefined;
              state.inFlight = true;
              present(state, tr("预判中…"));
              let status: PredictionRequestStatus | "error";
              try {
                status = (await client.rpc(requestComposerPrediction, { agentId: agent.id }))
                  .status;
              } catch {
                status = "error";
              }
              state.inFlight = false;
              const feedback = feedbackText(status);
              present(state, feedback ?? undefined);
              if (feedback && !state.stopped) {
                state.timer = setTimeout(() => {
                  state.timer = undefined;
                  present(state);
                }, FEEDBACK_MS);
              }
            },
          },
        },
      });
      return state.registration;
    },
    {
      update(registration, agent) {
        const state = states.get(agent.id);
        if (!state) return;
        state.busy = isAgentBusy(agent);
        registration.update({ disabled: state.busy || state.inFlight });
      },
    },
  );
  const unobserve = observeAgents(client.paseo, {
    upsert(agent) {
      if (!agent.workspaceId || agent.archivedAt) stopState(agent.id);
      pills.registerAgent(agent);
    },
    remove(id) {
      stopState(id);
      pills.unregisterAgent(id);
    },
  });
  pills.setEnabled(true);

  return () => {
    unobserve();
    for (const id of states.keys()) stopState(id);
    pills.dispose();
  };
}
