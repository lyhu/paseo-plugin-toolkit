import { isAgentBusy } from "../../shared/core/paseo-helpers";
import type { PluginButtonIconProps, PluginClientContext } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { View } from "react-native";
import { observeAgents } from "../platform/paseo/agent-directory";
import { createAgentPills } from "../platform/feature/agent-pills";
import { addOrderedComposerPill } from "../platform/feature/composer-pill-order";
import { tr } from "../platform/i18n";
import { prepareClear } from "./prepare-clear";

function ArchiveIcon(props: PluginButtonIconProps) {
  return (
    <View testID={`session-title-composer-${props.context === "agent" ? props.agentId : ""}`}>
      <Icon name="ArchiveRestore" size={props.size} color={props.color} />
    </View>
  );
}

interface PillState {
  controller: AbortController;
  inFlight: boolean;
  busy: boolean;
}

export function registerTitlePills(client: PluginClientContext) {
  const states = new Map<string, PillState>();
  const abortState = (id: string) => {
    const state = states.get(id);
    if (!state) return;
    state.controller.abort();
    states.delete(id);
  };

  const pills = createAgentPills(
    (agent) => {
      abortState(agent.id);
      const controller = new AbortController();
      const state: PillState = {
        controller,
        inFlight: false,
        busy: isAgentBusy(agent),
      };
      states.set(agent.id, state);
      const registration = addOrderedComposerPill(client, "archive-new", {
        id: `session-archive-${agent.id}`,
        workspaceId: agent.workspaceId!,
        agentId: agent.id,
        button: {
          title: tr("归档新建"),
          label: tr("归档新建"),
          icon: ArchiveIcon,
          disabled: state.busy,
          behavior: {
            kind: "action",
            onPress: async () => {
              // 并发锁防止双击或慢响应期间重复触发 prepareClear。
              if (state.busy || state.inFlight || controller.signal.aborted) return;
              state.inFlight = true;
              registration.update({ disabled: true });
              try {
                await prepareClear(client, agent.id, controller.signal);
              } finally {
                state.inFlight = false;
                if (!controller.signal.aborted && states.get(agent.id) === state) {
                  registration.update({ disabled: state.busy });
                }
              }
            },
          },
        },
      });
      return registration;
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
      if (!agent.workspaceId || agent.archivedAt) abortState(agent.id);
      pills.registerAgent(agent);
    },
    remove(id) {
      abortState(id);
      pills.unregisterAgent(id);
    },
  });

  return {
    /** 「归档新建」开关：关闭时撤销全部 pill 并中止进行中的归档准备。 */
    setEnabled(next: boolean) {
      if (!next) for (const id of states.keys()) abortState(id);
      pills.setEnabled(next);
    },
    refresh: () => {
      pills.update({ title: tr("归档新建"), label: tr("归档新建") });
    },
    dispose() {
      unobserve();
      for (const id of states.keys()) abortState(id);
      pills.dispose();
    },
  };
}
