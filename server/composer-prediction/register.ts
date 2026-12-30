import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { ModelConnection } from "../../shared/models/contracts";
import type { ToolkitSettings } from "../../shared/settings/plugin";
import {
  claimDraftPredictionWorkspace,
  dismissComposerPrediction,
  markComposerPredictionShown,
  readComposerPredictionStats,
  requestComposerPrediction,
  requestDraftPrediction,
  resetComposerPredictionStats,
  watchComposerPrediction,
  type ComposerPrediction,
} from "../../shared/composer-prediction/contracts";
import { isAgentBusy } from "../../shared/core/paseo-helpers";
import type { ModelStore } from "../models/storage";
import { backgroundPaseo } from "../platform/paseo/host-client";
import { readLatestTurnId } from "./history";
import { createComposerPredictionService, type PredictionClient } from "./service";
import { createPredictionStats, type PredictionStatsStore } from "./stats";

export function registerComposerPrediction(
  server: PluginServerContext,
  models: Pick<ModelStore, "resolve">,
  readFeatures: () => Promise<Pick<ToolkitSettings, "composerPredictionEnabled">>,
  subscribeSettings: (listener: (enabled: boolean) => void) => () => void,
  options: {
    client?: (connection: ModelConnection) => PredictionClient;
    stats?: PredictionStatsStore;
  } = {},
) {
  const stats = options.stats ?? createPredictionStats();
  const service = createComposerPredictionService({
    models,
    readFeatures,
    client: options.client,
    stats,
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
  // 订阅同时是「有人在看」的信号：待生成的轮次在这里才真正调用模型。
  server.handle(watchComposerPrediction, ({ agentId }, { push, paseo }) => {
    const send = (prediction: ComposerPrediction | null) => {
      void push({ prediction }).catch(() => {
        // 订阅已结束时推送会被丢弃，无需处理。
      });
    };
    // Paseo 0.23 起订阅上下文的 `paseo` 在订阅释放后立即失效，而按需生成可能比订阅活得久
    // （用户切走会话时仍在读时间线）；有插件自身的长期客户端（`server.paseo`，0.23+）时优先使用，
    // 与钩子上下文一致，旧版本没有时回退到订阅上下文。
    const unsubscribe = service.subscribe(agentId, send, backgroundPaseo(server, paseo));
    send(service.read(agentId));
    return unsubscribe;
  });
  server.handle(dismissComposerPrediction, ({ agentId, sourceTurnId, reason }) => ({
    dismissed: service.dismiss(agentId, sourceTurnId, reason),
  }));
  server.handle(markComposerPredictionShown, ({ agentId, sourceTurnId }) => ({
    recorded: service.markShown(agentId, sourceTurnId),
  }));
  server.handle(readComposerPredictionStats, () => stats.read());
  server.handle(resetComposerPredictionStats, () => stats.reset());
  // 主动预判：取该 Agent 的最新快照与最近一轮，复用同一条生成链路；运行中的会话不生成。
  server.handle(requestComposerPrediction, async ({ agentId }, { paseo }) => {
    const api = backgroundPaseo(server, paseo);
    const ref = api.agents.ref(agentId);
    const agent = (await ref.refresh().catch(() => null))?.agent;
    if (!agent) return { status: "no-context" as const };
    if (isAgentBusy(agent)) return { status: "busy" as const };
    const turnId = await readLatestTurnId(ref.timeline).catch(() => null);
    if (!turnId) return { status: "no-context" as const };
    return {
      status: await service.request(
        api,
        { ...agent, workspaceId: agent.workspaceId ?? null },
        turnId,
      ),
    };
  });
  // 草稿输入框：只有拥有该工作区的 Host 挂载按钮，预判依据为工作区历史提问。
  server.handle(claimDraftPredictionWorkspace, async ({ workspaceId }, { paseo }) => {
    // 读取失败时抛出，由客户端稍后重试，避免把暂时断线的 Host 记成「不拥有」。
    const workspace = await paseo.workspaces.ref(workspaceId).refresh();
    return { claimed: workspace !== null };
  });
  server.handle(requestDraftPrediction, async ({ workspaceId }, { paseo }) => {
    const api = backgroundPaseo(server, paseo);
    const workspace = await api.workspaces
      .ref(workspaceId)
      .refresh()
      .catch(() => null);
    if (!workspace) return { status: "no-context" as const };
    return service.requestDraft(api, workspaceId);
  });

  const removeTurnStarted = server.addHook("agent.turn.before", async ({ agent, turnId }) => {
    service.onTurnStarted(agent.id, turnId);
  });
  const removeTurnEnded = server.addHook(
    "agent.turn.after",
    async ({ agent, turnId, outcome }, { paseo }) => {
      // 统计「接受后实际发送」不区分本轮结果：取消或出错的一轮也已发出用户消息。
      service.onTurnEnded(paseo, agent.id, turnId);
      if (outcome.kind !== "completed" || !turnId || agent.parentAgentId || agent.background)
        return;
      service.onTurnCompleted(paseo, agent, turnId);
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
    stats.dispose();
  };
}
