import type { ModelConnection } from "../../shared/models/contracts";
import type { ToolkitSettings } from "../../shared/settings/plugin";
import type {
  ComposerPrediction,
  PredictionRequestStatus,
  PredictionStatKey,
} from "../../shared/composer-prediction/contracts";
import { ProviderFailure } from "../../shared/models/failure";
import type { PaseoApi } from "../platform/paseo/types";
import { createChatClient, type ChatMessage, type CompleteOptions } from "../models/chat-client";
import type { ModelStore } from "../models/storage";
import { TimelineWalkError } from "../platform/paseo/timeline";
import { readPredictionHistory, readTurnUserMessage } from "./history";
import {
  buildDraftPredictionMessages,
  buildPredictionMessages,
  isUsefulPrediction,
  parsePrediction,
} from "./model";
import { classifySentDraft } from "./stats";
import { readWorkspaceQuestions } from "./workspace";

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
 * 主动预判生成的预测使用「轮次 + 序号」作为 sourceTurnId：客户端按 sourceTurnId 记住已忽略的预测，
 * 同一轮再次主动预判时必须换一个标识，否则新结果会被当成已忽略而不显示。
 */
const MANUAL_SOURCE_SEPARATOR = "#manual-";

/** 一次生成的结果：`skipped` 表示未调用模型或被中止（历史为空、轮次过期、功能关闭等）。 */
export type GenerateOutcome = "generated" | "abstained" | "failed" | "skipped";

interface PendingTurn {
  paseo: PaseoApi;
  agent: PredictionAgent;
  turnId: string;
}

/** 已接受为草稿的预测：等下一轮开始（即用户发送）后比较实际发送的内容，只保存在内存中。 */
interface AcceptedDraft {
  text: string;
  /** 接受后已开始的那一轮；`undefined` 表示尚未发送。 */
  sentTurnId: string | null | undefined;
}

/**
 * 把失败归为不含正文与凭据的类别（如 `http 400`、`timeout`、`timeline incomplete`）；
 * 主动取消返回 null，不算失败。
 */
function failureKind(error: unknown): string | null {
  if (error instanceof ProviderFailure) {
    if (error.kind === "aborted") return null;
    return error.status === undefined ? error.kind : `${error.kind} ${error.status}`;
  }
  if (error instanceof TimelineWalkError) {
    return error.code === "canceled" ? null : `timeline ${error.code}`;
  }
  return error instanceof Error ? error.name : "unknown";
}

export type PredictionListener = (prediction: ComposerPrediction | null) => void;

/**
 * 输入框预测服务：只围绕当前 Agent 的线程与共享模型工作。
 * 缓存按 Agent 隔离，并用 sourceTurnId 绑定到产生预测的那一轮；新一轮开始、归档、
 * 关闭或卸载时立即失效，避免把上一轮的预测带进新状态。每次变化都推送给该 Agent 的订阅者。
 *
 * 按需生成：一轮结束时只记下待生成的轮次，只有该 Agent 有订阅者（Web / 桌面端的空闲输入框）
 * 时才调用模型。移动端、CLI 或无人打开的会话因此不会产生模型调用，也不会外发会话文本。
 */
export function createComposerPredictionService(options: {
  models: Pick<ModelStore, "resolve">;
  readFeatures: () => Promise<Pick<ToolkitSettings, "composerPredictionEnabled">>;
  client?: (connection: ModelConnection) => PredictionClient;
  now?: () => Date;
  /** 失败诊断输出；只接收失败类别，不含会话文本或凭据。 */
  log?: (message: string) => void;
  /** 本机效果统计（只计数）。 */
  stats?: { record(key: PredictionStatKey): void };
}) {
  const clientFor =
    options.client ?? ((connection: ModelConnection) => createChatClient(connection));
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((message: string) => console.warn(message));
  const record = (key: PredictionStatKey) => options.stats?.record(key);
  const predictions = new Map<string, ComposerPrediction>();
  /** 已上报显示的预测所属轮次：同一条预测在多个窗口或面板中显示也只计一次。 */
  const shownTurns = new Map<string, string>();
  const accepted = new Map<string, AcceptedDraft>();
  /** 正在读取「接受后发送内容」的请求，卸载时等待其结束。 */
  const settling = new Set<Promise<void>>();
  const pending = new Map<string, PendingTurn>();
  const active = new Map<string, { runId: number; controller: AbortController }>();
  const tasks = new Set<Promise<unknown>>();
  const watchers = new Map<string, Set<PredictionListener>>();
  /** 进行中的草稿预判请求，停用或卸载时中止。 */
  const drafts = new Set<AbortController>();
  let runId = 0;
  let manualSeq = 0;
  let enabled = true;
  /** 上一次输出的失败类别：同类失败只输出一次，成功后重置，避免每轮刷屏。 */
  let lastFailure: string | null = null;

  function reportFailure(error: unknown, options: { count?: boolean } = {}) {
    const kind = failureKind(error);
    if (!kind) return;
    if (options.count !== false) record("failed");
    if (kind === lastFailure) return;
    lastFailure = kind;
    log(`[Toolkit] 输入框预测未生成：${kind}`);
  }

  /** 把该 Agent 当前可显示的预测推送给全部订阅者；单个订阅者出错不影响其他订阅者。 */
  function notify(agentId: string) {
    const listeners = watchers.get(agentId);
    if (!listeners) return;
    const prediction = read(agentId);
    for (const listener of Array.from(listeners)) {
      try {
        listener(prediction);
      } catch {
        // 推送失败由订阅方自行恢复（断线后宿主会重新订阅）。
      }
    }
  }

  function removePrediction(agentId: string) {
    shownTurns.delete(agentId);
    if (predictions.delete(agentId)) notify(agentId);
  }

  function clearPredictions() {
    for (const entry of active.values()) entry.controller.abort();
    active.clear();
    for (const controller of drafts) controller.abort();
    drafts.clear();
    pending.clear();
    shownTurns.clear();
    accepted.clear();
    const cleared = Array.from(predictions.keys());
    predictions.clear();
    for (const agentId of cleared) notify(agentId);
  }

  function setPrediction(agentId: string, prediction: ComposerPrediction) {
    predictions.delete(agentId);
    predictions.set(agentId, prediction);
    if (predictions.size > MAX_CACHED_PREDICTIONS) {
      const oldest = predictions.keys().next().value;
      if (oldest !== undefined) removePrediction(oldest);
    }
    notify(agentId);
  }

  async function run(
    paseo: PaseoApi,
    agent: PredictionAgent,
    turnId: string,
    current: number,
    controller: AbortController,
    sourceTurnId: string,
  ): Promise<GenerateOutcome> {
    if (!enabled) return "skipped";
    const features = await options.readFeatures().catch(() => null);
    if (!features?.composerPredictionEnabled || !enabled || controller.signal.aborted)
      return "skipped";
    const connection = options.models.resolve(agent.workspaceId ?? undefined);
    if (!connection.baseUrl.trim() || !connection.model.trim()) return "skipped";
    const timeline = paseo.agents.ref(agent.id).timeline;
    const history = await readPredictionHistory(timeline, controller.signal, {
      turnId,
    });
    if (!history.length || controller.signal.aborted) return "skipped";
    const raw = await clientFor(connection).completeJson(buildPredictionMessages(history), {
      signal: controller.signal,
      // 预测本身很短；留出余量给会先输出思考内容的推理模型，避免因长度截断而失败。
      maxTokens: 1024,
      temperature: 0.4,
    });
    lastFailure = null;
    const text = parsePrediction(raw);
    if (!text || !isUsefulPrediction(text, history)) {
      // 模型主动不预测（或结果无效、过长、重复），是弃权策略的正常结果。
      if (controller.signal.aborted) return "skipped";
      record("abstained");
      return "abstained";
    }
    if (!enabled) return "skipped";
    const currentRun = active.get(agent.id);
    if (!currentRun || currentRun.runId !== current || currentRun.controller.signal.aborted)
      return "skipped";
    setPrediction(agent.id, {
      text,
      sourceTurnId,
      generatedAt: now().toISOString(),
    });
    record("generated");
    return "generated";
  }

  /**
   * 立即为该轮生成预测（不检查订阅者）；同 Agent 的旧请求被中止，旧预测被删除。
   * `sourceTurnId` 缺省为 `turnId`，主动预判时传入带序号的标识。
   */
  function generate(
    paseo: PaseoApi,
    agent: PredictionAgent,
    turnId: string,
    sourceTurnId: string = turnId,
  ): Promise<GenerateOutcome> {
    pending.delete(agent.id);
    const previous = active.get(agent.id);
    previous?.controller.abort();
    // 新一轮结束时，任何旧预测都不再对应当前线程状态。
    removePrediction(agent.id);
    const controller = new AbortController();
    const current = ++runId;
    active.set(agent.id, { runId: current, controller });
    const task = run(paseo, agent, turnId, current, controller, sourceTurnId)
      .catch((error: unknown): GenerateOutcome => {
        // 预测是增强体验：模型不可用、超时或历史暂时读不到时保持输入框原样，只输出失败类别。
        if (controller.signal.aborted || !failureKind(error)) return "skipped";
        reportFailure(error);
        return "failed";
      })
      .finally(() => {
        if (active.get(agent.id)?.runId === current) active.delete(agent.id);
      });
    tasks.add(task);
    void task.then(() => tasks.delete(task));
    return task;
  }

  /**
   * 一轮正常完成：旧预测立即失效；该 Agent 有订阅者时马上生成，否则记为待生成，
   * 等第一次订阅时再生成。待生成轮次与预测缓存一样最多保留 128 条。
   */
  function onTurnCompleted(paseo: PaseoApi, agent: PredictionAgent, turnId: string) {
    invalidate(agent.id);
    if (!enabled) return;
    if (watchers.get(agent.id)?.size) {
      void generate(paseo, agent, turnId);
      return;
    }
    pending.set(agent.id, { paseo, agent, turnId });
    if (pending.size > MAX_CACHED_PREDICTIONS) {
      const oldest = pending.keys().next().value;
      if (oldest !== undefined) pending.delete(oldest);
    }
  }

  /**
   * 主动预判：用户点击输入框上方按钮时，针对最近一轮立即重新生成预测（会替换当前预测）。
   * 复用自动预测的同一条生成链路与统计，结果照常通过订阅推送到输入框覆盖层；
   * 返回值只用于按钮上的简短反馈。
   */
  async function request(
    paseo: PaseoApi,
    agent: PredictionAgent,
    turnId: string,
  ): Promise<PredictionRequestStatus> {
    if (!enabled) return "disabled";
    const features = await options.readFeatures().catch(() => null);
    if (!features?.composerPredictionEnabled || !enabled) return "disabled";
    const connection = options.models.resolve(agent.workspaceId ?? undefined);
    if (!connection.baseUrl.trim() || !connection.model.trim()) return "unconfigured";
    const sourceTurnId = `${turnId}${MANUAL_SOURCE_SEPARATOR}${++manualSeq}`;
    const outcome = await generate(paseo, agent, turnId, sourceTurnId);
    return outcome === "skipped" ? "no-context" : outcome;
  }

  /**
   * 草稿输入框（新建 Agent）的主动预判：没有当前会话，改为参考该工作区最近的用户历史提问。
   * 不进入按 Agent 的缓存与订阅，结果直接返回；也不计入效果统计（统计只覆盖覆盖层预测）。
   */
  async function requestDraft(
    paseo: PaseoApi,
    workspaceId: string,
  ): Promise<{ status: PredictionRequestStatus; text?: string }> {
    if (!enabled) return { status: "disabled" };
    const features = await options.readFeatures().catch(() => null);
    if (!features?.composerPredictionEnabled || !enabled) return { status: "disabled" };
    const connection = options.models.resolve(workspaceId);
    if (!connection.baseUrl.trim() || !connection.model.trim()) return { status: "unconfigured" };
    const controller = new AbortController();
    drafts.add(controller);
    const task = (async (): Promise<{ status: PredictionRequestStatus; text?: string }> => {
      try {
        const questions = await readWorkspaceQuestions(paseo, workspaceId, controller.signal);
        if (!questions.length || controller.signal.aborted) return { status: "no-context" };
        const raw = await clientFor(connection).completeJson(
          buildDraftPredictionMessages(questions, now()),
          { signal: controller.signal, maxTokens: 1024, temperature: 0.4 },
        );
        lastFailure = null;
        if (controller.signal.aborted) return { status: "disabled" };
        const text = parsePrediction(raw);
        return text ? { status: "generated", text } : { status: "abstained" };
      } catch (error) {
        if (controller.signal.aborted || !failureKind(error)) return { status: "disabled" };
        reportFailure(error, { count: false });
        return { status: "failed" };
      } finally {
        drafts.delete(controller);
      }
    })();
    tasks.add(task);
    void task.then(() => tasks.delete(task));
    return task;
  }

  function invalidate(agentId: string) {
    pending.delete(agentId);
    const current = active.get(agentId);
    current?.controller.abort();
    if (current) active.delete(agentId);
    removePrediction(agentId);
  }

  function read(agentId: string): ComposerPrediction | null {
    return enabled ? (predictions.get(agentId) ?? null) : null;
  }

  function dismiss(
    agentId: string,
    sourceTurnId: string,
    reason?: "accepted" | "dismissed" | "typed",
  ): boolean {
    const prediction = predictions.get(agentId);
    if (!prediction || prediction.sourceTurnId !== sourceTurnId) return false;
    if (reason) record(reason);
    if (reason === "accepted") {
      accepted.delete(agentId);
      accepted.set(agentId, { text: prediction.text, sentTurnId: undefined });
      if (accepted.size > MAX_CACHED_PREDICTIONS) {
        const oldest = accepted.keys().next().value;
        if (oldest !== undefined) accepted.delete(oldest);
      }
    }
    removePrediction(agentId);
    return true;
  }

  /** 客户端上报某条预测已显示；只对当前预测计数，同一条预测只计一次。 */
  function markShown(agentId: string, sourceTurnId: string): boolean {
    const prediction = predictions.get(agentId);
    if (!prediction || prediction.sourceTurnId !== sourceTurnId) return false;
    if (shownTurns.get(agentId) === sourceTurnId) return false;
    shownTurns.set(agentId, sourceTurnId);
    record("shown");
    return true;
  }

  /**
   * 新一轮开始：旧预测失效；若刚接受过预测，这一轮就是用户发送的那条消息，
   * 记下轮次以便结束后比较。接受后的第二轮仍未结算时放弃该记录。
   */
  function onTurnStarted(agentId: string, turnId: string | null) {
    const draft = accepted.get(agentId);
    if (draft) {
      if (draft.sentTurnId === undefined) draft.sentTurnId = turnId;
      else accepted.delete(agentId);
    }
    invalidate(agentId);
  }

  /**
   * 一轮结束（无论结果如何）：若它是接受预测后发送的那一轮，读取该轮的用户消息，
   * 按与预测的差异计入「原样 / 修改后 / 重写」。读取失败时不计数。
   */
  function onTurnEnded(paseo: PaseoApi, agentId: string, turnId: string | null) {
    const draft = accepted.get(agentId);
    if (!draft || draft.sentTurnId === undefined) return;
    accepted.delete(agentId);
    if (draft.sentTurnId && turnId && draft.sentTurnId !== turnId) return;
    const sentTurnId = turnId ?? draft.sentTurnId;
    if (!sentTurnId) return;
    const task = readTurnUserMessage(paseo.agents.ref(agentId).timeline, sentTurnId)
      .then((sent) => {
        if (sent !== null && sent.trim()) record(classifySentDraft(draft.text, sent));
      })
      .catch(() => {
        // 统计是尽力而为；时间线暂时读不到时不计数。
      });
    settling.add(task);
    void task.then(() => settling.delete(task));
  }

  /**
   * 订阅某个 Agent 的预测变化；返回取消订阅函数。不会立即推送当前值，调用方可用 `read` 取初值。
   * 该 Agent 有待生成的轮次时，订阅即触发生成，结果通过推送送达；优先使用订阅上下文的
   * `paseo`，因为待生成轮次可能在钩子结束很久之后才被消费。
   */
  function subscribe(agentId: string, listener: PredictionListener, paseo?: PaseoApi): () => void {
    let listeners = watchers.get(agentId);
    if (!listeners) {
      listeners = new Set();
      watchers.set(agentId, listeners);
    }
    listeners.add(listener);
    const job = pending.get(agentId);
    if (job && enabled) void generate(paseo ?? job.paseo, job.agent, job.turnId);
    return () => {
      const current = watchers.get(agentId);
      if (!current?.delete(listener)) return;
      if (current.size === 0) watchers.delete(agentId);
    };
  }

  function setEnabled(next: boolean) {
    if (next === enabled) return;
    enabled = next;
    if (!next) clearPredictions();
  }

  return {
    generate,
    request,
    requestDraft,
    onTurnCompleted,
    onTurnStarted,
    onTurnEnded,
    invalidate,
    read,
    dismiss,
    markShown,
    subscribe,
    setEnabled,
    async dispose() {
      enabled = false;
      clearPredictions();
      watchers.clear();
      await Promise.all([...tasks, ...settling]);
    },
  };
}

export type ComposerPredictionService = ReturnType<typeof createComposerPredictionService>;
