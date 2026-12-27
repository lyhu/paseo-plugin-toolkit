import type { ModelConnection } from "../../shared/models/contracts";
import type { ToolkitSettings } from "../../shared/settings/plugin";
import type { ComposerPrediction } from "../../shared/composer-prediction/contracts";
import type { PaseoApi } from "../paseo-types";
import { createChatClient, type ChatMessage, type CompleteOptions } from "../models/chat-client";
import type { ModelStore } from "../models/storage";
import { readPredictionHistory } from "./history";
import { buildPredictionMessages, parsePrediction } from "./model";

export interface PredictionClient {
  completeJson<T = unknown>(messages: ChatMessage[], options?: CompleteOptions): Promise<T>;
}

export interface PredictionAgent {
  id: string;
  workspaceId: string | null;
  background?: boolean;
  parentAgentId?: string | null;
}

const MAX_CACHED_PREDICTIONS = 128;

/**
 * 输入框预测服务：只围绕当前 Agent 的线程与共享模型工作。
 * 缓存按 Agent 隔离，并用 sourceTurnId 绑定到产生预测的那一轮；新一轮开始、归档、
 * 关闭或卸载时立即失效，避免把上一轮的预测带进新状态。
 */
export function createComposerPredictionService(options: {
  models: Pick<ModelStore, "resolve">;
  readFeatures: () => Promise<Pick<ToolkitSettings, "composerPredictionEnabled">>;
  client?: (connection: ModelConnection) => PredictionClient;
  now?: () => Date;
}) {
  const clientFor =
    options.client ?? ((connection: ModelConnection) => createChatClient(connection));
  const now = options.now ?? (() => new Date());
  const predictions = new Map<string, ComposerPrediction>();
  const active = new Map<string, { runId: number; controller: AbortController }>();
  const tasks = new Set<Promise<void>>();
  let runId = 0;
  let enabled = true;

  function clearPredictions() {
    for (const entry of active.values()) entry.controller.abort();
    active.clear();
    predictions.clear();
  }

  function setPrediction(agentId: string, prediction: ComposerPrediction) {
    predictions.delete(agentId);
    predictions.set(agentId, prediction);
    if (predictions.size > MAX_CACHED_PREDICTIONS) {
      const oldest = predictions.keys().next().value;
      if (oldest !== undefined) predictions.delete(oldest);
    }
  }

  async function run(
    paseo: PaseoApi,
    agent: PredictionAgent,
    turnId: string,
    current: number,
    controller: AbortController,
  ) {
    if (!enabled) return;
    const features = await options.readFeatures().catch(() => null);
    if (!features?.composerPredictionEnabled || !enabled || controller.signal.aborted) return;
    const connection = options.models.resolve(agent.workspaceId ?? undefined);
    if (!connection.baseUrl.trim() || !connection.model.trim()) return;
    const timeline = paseo.agents.ref(agent.id).timeline;
    const history = await readPredictionHistory(timeline, controller.signal);
    if (!history.length || controller.signal.aborted) return;
    const raw = await clientFor(connection).completeJson(buildPredictionMessages(history), {
      signal: controller.signal,
      maxTokens: 512,
      temperature: 0.4,
    });
    const text = parsePrediction(raw);
    if (!text || !enabled) return;
    const currentRun = active.get(agent.id);
    if (!currentRun || currentRun.runId !== current || currentRun.controller.signal.aborted) return;
    setPrediction(agent.id, {
      text,
      sourceTurnId: turnId,
      generatedAt: now().toISOString(),
    });
  }

  function generate(paseo: PaseoApi, agent: PredictionAgent, turnId: string): Promise<void> {
    const previous = active.get(agent.id);
    previous?.controller.abort();
    // 新一轮结束时，任何旧预测都不再对应当前线程状态。
    predictions.delete(agent.id);
    const controller = new AbortController();
    const current = ++runId;
    active.set(agent.id, { runId: current, controller });
    const task = run(paseo, agent, turnId, current, controller)
      .catch(() => {
        // 预测是增强体验：模型不可用、超时或历史暂时读不到时保持输入框原样。
      })
      .finally(() => {
        if (active.get(agent.id)?.runId === current) active.delete(agent.id);
      });
    tasks.add(task);
    void task.then(() => tasks.delete(task));
    return task;
  }

  function invalidate(agentId: string) {
    const current = active.get(agentId);
    current?.controller.abort();
    if (current) active.delete(agentId);
    predictions.delete(agentId);
  }

  function read(agentId: string): ComposerPrediction | null {
    return enabled ? (predictions.get(agentId) ?? null) : null;
  }

  function dismiss(agentId: string, sourceTurnId: string): boolean {
    const prediction = predictions.get(agentId);
    if (!prediction || prediction.sourceTurnId !== sourceTurnId) return false;
    predictions.delete(agentId);
    return true;
  }

  function setEnabled(next: boolean) {
    if (next === enabled) return;
    enabled = next;
    if (!next) clearPredictions();
  }

  return {
    generate,
    invalidate,
    read,
    dismiss,
    setEnabled,
    async dispose() {
      enabled = false;
      clearPredictions();
      await Promise.all(tasks);
    },
  };
}

export type ComposerPredictionService = ReturnType<typeof createComposerPredictionService>;
