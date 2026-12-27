import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { ModelConnection } from "../../shared/models/contracts";
import type { ToolkitSettings } from "../../shared/settings/plugin";
import {
  dismissComposerPrediction,
  watchComposerPrediction,
  type ComposerPrediction,
} from "../../shared/composer-prediction/contracts";
import type { ModelStore } from "../models/storage";
import { createComposerPredictionService, type PredictionClient } from "./service";

export function registerComposerPrediction(
  server: PluginServerContext,
  models: Pick<ModelStore, "resolve">,
  readFeatures: () => Promise<Pick<ToolkitSettings, "composerPredictionEnabled">>,
  subscribeSettings: (listener: (enabled: boolean) => void) => () => void,
  options: { client?: (connection: ModelConnection) => PredictionClient } = {},
) {
  const service = createComposerPredictionService({
    models,
    readFeatures,
    client: options.client,
  });
  let receivedUpdate = false;
  const unsubscribe = subscribeSettings((enabled) => {
    receivedUpdate = true;
    service.setEnabled(enabled);
  });
  void readFeatures()
    .then((values) => {
      // 设置更新已经先到时，以更新为准，避免较慢的初始读取把开关改回旧值。
      if (!receivedUpdate) service.setEnabled(values.composerPredictionEnabled);
    })
    .catch(() => {
      // 设置暂不可读时保持当前状态；下一轮生成前仍会再次检查。
    });

  // 推送而非轮询：订阅时先发当前值，之后每次生成、忽略或失效都推送；断线重连后宿主会重新订阅。
  server.handle(watchComposerPrediction, ({ agentId }, { push }) => {
    const send = (prediction: ComposerPrediction | null) => {
      void push({ prediction }).catch(() => {
        // 订阅已结束时推送会被丢弃，无需处理。
      });
    };
    const unsubscribe = service.subscribe(agentId, send);
    send(service.read(agentId));
    return unsubscribe;
  });
  server.handle(dismissComposerPrediction, ({ agentId, sourceTurnId }) => ({
    dismissed: service.dismiss(agentId, sourceTurnId),
  }));

  const removeTurnStarted = server.addHook("agent.turn.before", async ({ agent }) => {
    service.invalidate(agent.id);
  });
  const removeTurnEnded = server.addHook(
    "agent.turn.after",
    async ({ agent, turnId, outcome }, { paseo }) => {
      if (outcome.kind !== "completed" || !turnId || agent.parentAgentId || agent.background)
        return;
      void service.generate(paseo, agent, turnId);
    },
  );
  const removeCreated = server.addHook("agent.create.after", async ({ agent }) => {
    service.invalidate(agent.id);
  });
  const removeArchived = server.addHook("agent.archive.after", async ({ agent }) => {
    service.invalidate(agent.id);
  });
  const removeClosed = server.addHook("agent.close.after", async ({ agent }) => {
    service.invalidate(agent.id);
  });

  return async () => {
    unsubscribe();
    removeTurnStarted();
    removeTurnEnded();
    removeCreated();
    removeArchived();
    removeClosed();
    await service.dispose();
  };
}
