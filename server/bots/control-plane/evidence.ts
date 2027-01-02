import { createHash } from "node:crypto";
import { foldText, redactSecrets } from "../../../shared/bots/activity";
import type { Dispatch } from "../../../shared/bots/projects";
import type { Receipt, Requester, Task } from "../../../shared/bots/tasks";
import {
  WORK_ORDER_EVIDENCE_LIMIT,
  type ExecutionRunState,
  type WorkEvidence,
  type WorkOrderAcceptance,
  type WorkOrderPurpose,
  type WorkOrderResult,
  type WorkOrderStatus,
  type WorkTargetKind,
} from "../../../shared/bots/work-orders";

// 控制面投影与证据分类的共享逻辑：
// 区分宿主/运行时观测到的验证（`runtime_verified`）与 worker 自报（`self_reported`），
// 并集中维护 runtime 实时投影与 legacy 迁移共用的远端派发、本地任务、委派映射、
// 字段截断、敏感信息脱敏与摘要计算，确保所有写入路径产生一致的数据模型。

/** 与 shared/bots/work-orders.ts、tasks.ts 中各目标 Zod Schema 的字符串上限保持一致。 */
export const PROJECTION_LIMITS = {
  orderObjective: 2000,
  orderContext: 16_000,
  orderTargetBotId: 200,
  orderLinkId: 100,
  orderServerId: 200,
  orderProjectName: 200,
  orderEnv: 48,
  orderWorkspaceId: 200,
  orderWorkspaceName: 300,
  orderBlockedReason: 2000,
  requesterAgentId: 200,
  runHostLabel: 200,
  runWorkspaceName: 300,
  runAgentId: 300,
  runProvider: 200,
  runThinking: 100,
  runStateReason: 2000,
  runLastReply: 8000,
  resultSummary: 4000,
  evidenceText: 4000,
  resultFile: 1000,
  deliveryId: 400,
  deliveryKey: 500,
  deliveryTargetBotId: 200,
  deliveryTargetChatId: 300,
  deliveryMessageId: 300,
  deliverySubject: 500,
  deliveryBody: 12_000,
  gateQuestion: 4000,
  gateOption: 500,
  gateInteractionId: 300,
  gateChatId: 300,
  gateResolutionValue: 2000,
  gateResolutionNote: 4000,
  receiptRemaining: 4000,
  acceptanceBy: 200,
  acceptanceNote: 2000,
} as const;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** 将 requester 归一化为稳定的字符串键，用于幂等键哈希与去重比较。 */
export function requesterKey(requester: Requester): string {
  if (requester.kind === "bot") {
    return `bot:${requester.botId}:${requester.agentId}`;
  }
  if (requester.kind === "routine") {
    return `routine:${requester.routineId}`;
  }
  return "user";
}

export function computeRequestKeyHash(input: {
  requester: Requester;
  targetKind: WorkTargetKind;
  targetBotId: string;
  serverId?: string | null;
  linkId?: string | null;
  requestKey: string;
}): string {
  return sha256Hex(
    [
      requesterKey(input.requester),
      input.targetKind,
      input.targetBotId,
      input.serverId ?? "",
      input.linkId ?? "",
      input.requestKey,
    ].join("\0"),
  );
}

/**
 * 计算订单内容摘要，用于同一 requestKey 下的幂等冲突检测。
 * 新增的路由/内容字段均为可选；未传时使用确定性默认值：
 * env/projectName 为空字符串，purpose 为 `task`，goalId/parentOrderId 为 null，
 * dependsOn 为空数组（传入时排序），maxAttempts 为 3（与 WorkOrderSchema 默认值一致）。
 */
export function computeOrderContentDigest(input: {
  objective: string;
  context?: string;
  targetKind: WorkTargetKind;
  targetBotId: string;
  serverId?: string | null;
  workspaceId?: string | null;
  linkId?: string | null;
  env?: string;
  projectName?: string;
  purpose?: WorkOrderPurpose;
  goalId?: string | null;
  parentOrderId?: string | null;
  dependsOn?: readonly string[];
  maxAttempts?: number;
}): string {
  return sha256Hex(
    JSON.stringify([
      input.objective,
      input.context ?? "",
      input.targetKind,
      input.targetBotId,
      input.serverId ?? null,
      input.workspaceId ?? null,
      input.linkId ?? null,
      input.env ?? "",
      input.projectName ?? "",
      input.purpose ?? "task",
      input.goalId ?? null,
      input.parentOrderId ?? null,
      [...(input.dependsOn ?? [])].sort(),
      input.maxAttempts ?? 3,
    ]),
  );
}

/** 截断超长字符串，避免写入后无法通过目标 Zod Schema 解析。 */
export function truncateText(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

export function truncateNullable(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  return truncateText(value, max);
}

/** 对字符串执行密钥脱敏并按目标字段上限截断。 */
export function sanitizeText(value: string, max: number): string {
  return truncateText(redactSecrets(value), max);
}

/** 对可空字符串执行密钥脱敏并按目标字段上限截断。 */
export function sanitizeNullable(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  return sanitizeText(value, max);
}

const SETTLED_REMOTE_STATES = new Set<Dispatch["state"]>(["done", "failed", "interrupted", "lost"]);

/** 为远端派发生成确定性回执 ID，保证重同步幂等。 */
export function remoteDispatchReceiptId(dispatchId: string): string {
  return `rcpt_dsp_${dispatchId}`;
}

/** 为本地任务尝试生成确定性回执 ID，保证重同步幂等。 */
export function localTaskReceiptId(dispatchId: string): string {
  return `rcpt_tsk_${dispatchId}`;
}

/** 判断远端派发是否已进入可生成回执的结算态。 */
export function isSettledRemoteDispatch(state: Dispatch["state"]): boolean {
  return SETTLED_REMOTE_STATES.has(state);
}

/** 远端派发状态映射到统一工作订单状态（runtime 投影与 legacy 迁移共用）。 */
export function mapDispatchStatus(row: Dispatch): WorkOrderStatus {
  switch (row.state) {
    case "done": {
      const pendingNotice = row.notices.some((notice) => !notice.sent || notice.orphaned);
      return pendingNotice ? "awaiting_review" : "accepted";
    }
    case "needs_input":
      return "waiting_approval";
    case "failed":
    case "interrupted":
    case "lost":
      return "failed";
    case "stopped":
      return "cancelled";
    case "pending":
    case "unknown":
    case "dispatched":
    case "running":
    case "host_offline":
      return "running";
  }
}

/** 远端派发状态映射到执行运行状态（`done` 归一化为 `succeeded`）。 */
export function mapDispatchRunState(state: Dispatch["state"]): ExecutionRunState {
  return state === "done" ? "succeeded" : state;
}

/** 本地任务状态映射到统一工作订单状态（runtime 投影与 legacy 迁移共用）。 */
export function mapLocalTaskStatus(task: Task): WorkOrderStatus {
  switch (task.status) {
    case "pending":
    case "ready":
      return "ready";
    case "dispatched":
      return "running";
    case "waiting-gate":
      return "waiting_gate";
    case "completed":
      return task.acceptance ? "accepted" : "awaiting_review";
    case "failed":
      return "failed";
    case "blocked":
      return "blocked";
    case "cancelled":
      return "cancelled";
  }
}

/** 本地任务尝试状态映射到执行运行状态（`timed-out` 归一化为 `timed_out`）。 */
export function mapLocalAttemptState(state: Task["attempts"][number]["state"]): ExecutionRunState {
  return state === "timed-out" ? "timed_out" : state;
}

/**
 * 归一化一条证据记录：仅当调用方显式声明 `verifiedByRuntime: true` 时才标记为
 * `runtime_verified`，绝不信任输入自带的 `verification` 字段（防止 worker 自报伪造）。
 */
export function classifyEvidence(
  entry: WorkEvidence,
  options: { verifiedByRuntime?: boolean } = {},
): WorkEvidence {
  return {
    ...entry,
    text: sanitizeText(entry.text, PROJECTION_LIMITS.evidenceText),
    verification: options.verifiedByRuntime === true ? "runtime_verified" : "self_reported",
  };
}

/**
 * 根据 Paseo 宿主观测结果生成 `runtime_verified` 证据（主机坐标、Agent ID、终态与轮次）。
 */
export function buildRemoteDispatchReceiptEvidence(row: Dispatch): WorkEvidence[] {
  if (!isSettledRemoteDispatch(row.state)) return [];
  const host = truncateText(row.hostLabel || row.serverId, PROJECTION_LIMITS.runHostLabel);
  const agent = row.agentId
    ? ` agent ${truncateText(row.agentId, PROJECTION_LIMITS.runAgentId)}`
    : "";
  const workspace = row.workspaceName
    ? ` workspace ${truncateText(row.workspaceName, PROJECTION_LIMITS.runWorkspaceName)}`
    : "";
  const turns = row.turns > 0 ? `, ${row.turns} turn(s)` : "";
  const detail =
    row.state === "done"
      ? `observed terminal state done${turns}`
      : `observed terminal state ${row.state}${row.stateReason ? `: ${foldText(redactSecrets(row.stateReason), 300)}` : ""}`;
  return [
    {
      kind: "note",
      text: truncateText(
        `Host ${host} (${truncateText(row.serverId, PROJECTION_LIMITS.orderServerId)})${workspace}${agent}: ${detail}`,
        PROJECTION_LIMITS.evidenceText,
      ),
      verification: "runtime_verified",
    },
  ];
}

/** 远端派发投影到工作订单的统一字段集合（已脱敏并按目标 Schema 上限截断）。 */
export interface ProjectedDispatchNotice {
  deliveryId: string;
  deliveryKey: string;
  messageId: string;
  state: string;
  text: string;
  subject: string;
  sent: boolean;
  orphaned: boolean;
  at: string;
}

export interface ProjectedDispatchRun {
  hostLabel: string;
  workspaceId: string;
  workspaceName: string;
  agentId: string | null;
  placementJson: string;
  provider: string;
  thinking: string | null;
  state: ExecutionRunState;
  stateReason: string | null;
  turns: number;
  followUps: number;
  followUpKeysJson: string | null;
  wakeJson: string | null;
  pendingPermissionJson: string | null;
  lastReply: string | null;
  misses: number;
  offlineSince: string | null;
  offlineNotified: boolean;
  startedAt: string;
  settledAt: string | null;
  updatedAt: string;
}

export interface ProjectedDispatchReceipt {
  id: string;
  outcome: "succeeded" | "failed";
  summary: string;
  evidenceJson: string;
  createdAt: string;
}

export interface ProjectedDispatch {
  id: string;
  runId: string;
  requester: { kind: "bot"; botId: string; agentId: string };
  objective: string;
  context: string;
  targetBotId: string;
  chatId: string;
  linkId: string | null;
  serverId: string;
  projectName: string;
  env: string;
  workspaceId: string;
  workspaceName: string;
  purpose: WorkOrderPurpose;
  requestKeyHash: string;
  contentDigest: string;
  status: WorkOrderStatus;
  activeRunId: string | null;
  summary: string;
  result: WorkOrderResult | null;
  run: ProjectedDispatchRun;
  receipt: ProjectedDispatchReceipt | null;
  notices: ProjectedDispatchNotice[];
  createdAt: string;
  updatedAt: string;
}

/**
 * 把一条远端派发归一化为控制面写入所需的订单、运行、回执与通知投影。
 * runtime 实时投影与 legacy 迁移共用，避免两条路径的字段、状态和摘要发生漂移。
 */
export function projectDispatch(row: Dispatch): ProjectedDispatch {
  const objective = truncateText(row.title, PROJECTION_LIMITS.orderObjective);
  const context = truncateText(row.task, PROJECTION_LIMITS.orderContext);
  const targetBotId = truncateText(row.botId, PROJECTION_LIMITS.orderTargetBotId);
  const linkId = truncateNullable(row.linkId, PROJECTION_LIMITS.orderLinkId);
  const serverId = truncateText(row.serverId, PROJECTION_LIMITS.orderServerId);
  const projectName = truncateText(row.projectName, PROJECTION_LIMITS.orderProjectName);
  const env = truncateText(row.env, PROJECTION_LIMITS.orderEnv);
  const workspaceId = truncateText(row.workspaceId, PROJECTION_LIMITS.orderWorkspaceId);
  const workspaceName = truncateText(row.workspaceName, PROJECTION_LIMITS.orderWorkspaceName);
  const requester = {
    kind: "bot" as const,
    botId: targetBotId,
    agentId: truncateText(row.chatId, PROJECTION_LIMITS.requesterAgentId),
  };
  const requestKeyHash = computeRequestKeyHash({
    requester,
    targetKind: "remote_agent",
    targetBotId,
    serverId,
    linkId,
    requestKey: row.idempotencyKey,
  });
  const contentDigest = computeOrderContentDigest({
    objective,
    context,
    targetKind: "remote_agent",
    targetBotId,
    serverId,
    workspaceId,
    linkId,
    env,
    projectName,
    purpose: row.purpose,
    goalId: null,
    parentOrderId: null,
    dependsOn: [],
    maxAttempts: 1,
  });
  const runId = `run_${row.id}`;
  const status = mapDispatchStatus(row);
  const runState = mapDispatchRunState(row.state);
  const activeRunId = status === "running" || status === "waiting_approval" ? runId : null;
  const runtimeEvidence = buildRemoteDispatchReceiptEvidence(row);
  let summarySource = `Remote dispatch settled as ${row.state}.`;
  if (row.lastReply) summarySource = row.lastReply;
  else if (row.stateReason) summarySource = row.stateReason;
  const redactedSummary = sanitizeText(summarySource, PROJECTION_LIMITS.resultSummary);
  const result: WorkOrderResult | null =
    row.lastReply || runtimeEvidence.length > 0
      ? {
          summary: redactedSummary,
          files: [],
          evidence: runtimeEvidence,
        }
      : null;
  const run: ProjectedDispatchRun = {
    hostLabel: truncateText(row.hostLabel, PROJECTION_LIMITS.runHostLabel),
    workspaceId,
    workspaceName,
    agentId: truncateNullable(row.agentId, PROJECTION_LIMITS.runAgentId),
    placementJson: JSON.stringify({
      kind: "remote-workspace",
      serverId,
      workspaceId,
      workspaceName,
    }),
    provider: truncateText(row.provider, PROJECTION_LIMITS.runProvider),
    thinking: truncateNullable(row.thinking, PROJECTION_LIMITS.runThinking),
    state: runState,
    stateReason: sanitizeNullable(row.stateReason, PROJECTION_LIMITS.runStateReason),
    turns: row.turns,
    followUps: row.followUps,
    followUpKeysJson: row.followUpKeys ? JSON.stringify(row.followUpKeys) : null,
    wakeJson: row.wake ? JSON.stringify(row.wake) : null,
    pendingPermissionJson: row.pendingPermission ? JSON.stringify(row.pendingPermission) : null,
    lastReply: sanitizeNullable(row.lastReply, PROJECTION_LIMITS.runLastReply),
    misses: row.misses,
    offlineSince: row.offlineSince,
    offlineNotified: row.offlineNotified,
    startedAt: row.createdAt,
    settledAt: activeRunId === null ? row.updatedAt : null,
    updatedAt: row.updatedAt,
  };
  const receipt: ProjectedDispatchReceipt | null = isSettledRemoteDispatch(row.state)
    ? {
        id: remoteDispatchReceiptId(row.id),
        outcome: row.state === "done" ? "succeeded" : "failed",
        summary: redactedSummary,
        evidenceJson: JSON.stringify(runtimeEvidence),
        createdAt: row.updatedAt,
      }
    : null;
  const notices: ProjectedDispatchNotice[] = row.notices.map((notice) => ({
    deliveryId: truncateText(`dlv_${notice.messageId}`, PROJECTION_LIMITS.deliveryId),
    deliveryKey: truncateText(
      `dispatch:${row.id}:${notice.messageId}`,
      PROJECTION_LIMITS.deliveryKey,
    ),
    messageId: truncateText(notice.messageId, PROJECTION_LIMITS.deliveryMessageId),
    state: notice.state,
    text: sanitizeText(notice.text, PROJECTION_LIMITS.deliveryBody),
    subject: sanitizeText(`${row.title} (${notice.state})`, PROJECTION_LIMITS.deliverySubject),
    sent: notice.sent,
    orphaned: notice.orphaned,
    at: notice.at,
  }));
  return {
    id: row.id,
    runId,
    requester,
    objective,
    context,
    targetBotId,
    chatId: truncateText(row.chatId, PROJECTION_LIMITS.deliveryTargetChatId),
    linkId,
    serverId,
    projectName,
    env,
    workspaceId,
    workspaceName,
    purpose: row.purpose,
    requestKeyHash,
    contentDigest,
    status,
    activeRunId,
    summary: redactedSummary,
    result,
    run,
    receipt,
    notices,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 本地任务投影到工作订单的统一字段集合（供 runtime 实时投影与 legacy 迁移共用）。 */
export interface ProjectedLocalTaskRun {
  runId: string;
  runIndex: number;
  retryOfRunId: string | null;
  agentId: string;
  placementJson: string;
  state: ExecutionRunState;
  heartbeatAt: string | null;
  startedAt: string;
  settledAt: string | null;
  updatedAt: string;
}

export interface ProjectedLocalTaskGate {
  gateId: string;
  question: string;
  optionsJson: string;
  status: Task["gates"][number]["status"];
  interactionId: string | null;
  chatId: string | null;
  resolutionJson: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ProjectedLocalTaskReceipt {
  id: string;
  runId: string;
  outcome: "succeeded" | "failed";
  summary: string;
  filesJson: string;
  evidenceJson: string;
  remaining: string | null;
  reported: boolean;
  createdAt: string;
}

export interface ProjectedLocalTask {
  id: string;
  objective: string;
  context: string;
  requester: Requester;
  targetBotId: string;
  requestKeyHash: string | null;
  contentDigest: string;
  status: WorkOrderStatus;
  blockedReason: string | null;
  maxAttempts: number;
  activeRunId: string | null;
  result: WorkOrderResult | null;
  acceptance: WorkOrderAcceptance | null;
  dependsOn: string[];
  runs: ProjectedLocalTaskRun[];
  gates: ProjectedLocalTaskGate[];
  receipts: ProjectedLocalTaskReceipt[];
  createdAt: string;
  updatedAt: string;
}

/**
 * 把一条本地编排任务及其回执列表归一化为控制面投影结构。
 * 对摘要、阻塞原因、验收备注与证据统一执行 `redactSecrets` 脱敏与 Schema 上限截断。
 */
export function projectLocalTask(
  task: Task,
  receipts: readonly Receipt[] = [],
  options: { warnOnTruncatedEvidence?: boolean } = {},
): ProjectedLocalTask {
  const objective = truncateText(task.objective, PROJECTION_LIMITS.orderObjective);
  const context = truncateText(task.context, PROJECTION_LIMITS.orderContext);
  const targetBotId = truncateText(task.targetBotId, PROJECTION_LIMITS.orderTargetBotId);
  const blockedReason = sanitizeNullable(task.blockedReason, PROJECTION_LIMITS.orderBlockedReason);
  const requestKeyHash = task.requestKey
    ? computeRequestKeyHash({
        requester: task.requester,
        targetKind: "local_bot",
        targetBotId,
        requestKey: task.requestKey,
      })
    : null;
  const contentDigest = computeOrderContentDigest({
    objective,
    context,
    targetKind: "local_bot",
    targetBotId,
    serverId: null,
    workspaceId: null,
    linkId: null,
    env: "",
    projectName: "",
    purpose: "task",
    goalId: null,
    parentOrderId: null,
    dependsOn: task.dependsOn,
    maxAttempts: task.maxAttempts,
  });

  const capEvidence = <T>(items: readonly T[], label: string): T[] => {
    if (items.length <= WORK_ORDER_EVIDENCE_LIMIT) return [...items];
    if (options.warnOnTruncatedEvidence) {
      console.warn(
        `[control-plane migration] ${label} has ${items.length} evidence items; truncating to ${WORK_ORDER_EVIDENCE_LIMIT}.`,
      );
    }
    return items.slice(0, WORK_ORDER_EVIDENCE_LIMIT);
  };

  const result: WorkOrderResult | null = task.result
    ? {
        summary: sanitizeText(task.result.summary, PROJECTION_LIMITS.resultSummary),
        files: task.result.files
          .slice(0, WORK_ORDER_EVIDENCE_LIMIT)
          .map((file) => truncateText(file, PROJECTION_LIMITS.resultFile)),
        evidence: capEvidence(task.result.evidence, `tasks.json ${task.taskId} result`).map(
          (text) => classifyEvidence({ kind: "note", text }, { verifiedByRuntime: false }),
        ),
      }
    : null;

  const acceptance: WorkOrderAcceptance | null = task.acceptance
    ? {
        at: task.acceptance.at,
        by: truncateText(task.acceptance.by, PROJECTION_LIMITS.acceptanceBy),
        evidence: capEvidence(task.acceptance.evidence, `tasks.json ${task.taskId} acceptance`).map(
          (entry) => classifyEvidence(entry, { verifiedByRuntime: false }),
        ),
        note: sanitizeNullable(task.acceptance.note, PROJECTION_LIMITS.acceptanceNote),
      }
    : null;

  const dependsOn = [...new Set(task.dependsOn.filter((depId) => depId !== task.taskId))];

  const runs: ProjectedLocalTaskRun[] = [...task.attempts]
    .sort((a, b) => a.index - b.index)
    .map((attempt) => ({
      runId: attempt.dispatchId,
      runIndex: attempt.index,
      retryOfRunId: attempt.retryOf,
      agentId: truncateText(attempt.agentId, PROJECTION_LIMITS.runAgentId),
      placementJson: JSON.stringify(attempt.placement),
      state: mapLocalAttemptState(attempt.state),
      heartbeatAt: attempt.heartbeatAt,
      startedAt: attempt.startedAt,
      settledAt: attempt.settledAt,
      updatedAt: attempt.settledAt ?? attempt.heartbeatAt ?? attempt.startedAt,
    }));

  const gates: ProjectedLocalTaskGate[] = task.gates.map((gate) => ({
    gateId: gate.gateId,
    question: truncateText(gate.question, PROJECTION_LIMITS.gateQuestion),
    optionsJson: JSON.stringify(
      gate.options.slice(0, 20).map((option) => truncateText(option, PROJECTION_LIMITS.gateOption)),
    ),
    status: gate.status,
    interactionId: truncateNullable(gate.interactionId, PROJECTION_LIMITS.gateInteractionId),
    chatId: truncateNullable(gate.chatId, PROJECTION_LIMITS.gateChatId),
    resolutionJson: gate.resolution
      ? JSON.stringify({
          value: truncateText(gate.resolution.value, PROJECTION_LIMITS.gateResolutionValue),
          note: sanitizeNullable(gate.resolution.note, PROJECTION_LIMITS.gateResolutionNote),
          by: gate.resolution.by,
          at: gate.resolution.at,
        })
      : null,
    createdAt: gate.createdAt,
    resolvedAt: gate.resolution?.at ?? null,
  }));

  const projectedReceipts: ProjectedLocalTaskReceipt[] = [];
  for (const receipt of receipts) {
    if (receipt.taskId !== task.taskId) continue;
    projectedReceipts.push({
      id: localTaskReceiptId(receipt.dispatchId),
      runId: receipt.dispatchId,
      outcome: receipt.outcome,
      summary: sanitizeText(receipt.summary, PROJECTION_LIMITS.resultSummary),
      filesJson: JSON.stringify(
        receipt.files
          .slice(0, WORK_ORDER_EVIDENCE_LIMIT)
          .map((file) => truncateText(file, PROJECTION_LIMITS.resultFile)),
      ),
      evidenceJson: JSON.stringify(
        capEvidence(receipt.evidence, `tasks.json receipt ${receipt.dispatchId}`).map((entry) =>
          classifyEvidence(entry, { verifiedByRuntime: false }),
        ),
      ),
      remaining: sanitizeNullable(receipt.remaining, PROJECTION_LIMITS.receiptRemaining),
      reported: receipt.reported,
      createdAt: receipt.at,
    });
  }

  return {
    id: task.taskId,
    objective,
    context,
    requester: task.requester,
    targetBotId,
    requestKeyHash,
    contentDigest,
    status: mapLocalTaskStatus(task),
    blockedReason,
    maxAttempts: task.maxAttempts,
    activeRunId: task.activeDispatchId,
    result,
    acceptance,
    dependsOn,
    runs,
    gates,
    receipts: projectedReceipts,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

/** 委派记录结构（与 `delegations.json` 及 `DelegationBinding` 契约一致）。 */
export interface DelegationRecord {
  key: string;
  requesterBotId: string;
  requesterAgentId: string;
  targetBotId: string;
  digest: string;
  agentId: string;
  state: "reserved" | "dispatched" | "failed";
  at: string;
}

export interface ProjectedDelegation {
  id: string;
  runId: string;
  key: string;
  objective: string;
  requester: { kind: "bot"; botId: string; agentId: string };
  targetBotId: string;
  agentId: string;
  contentDigest: string;
  status: WorkOrderStatus;
  runState: ExecutionRunState;
  activeRunId: string | null;
  at: string;
  settledAt: string | null;
}

/**
 * 把一条 Bot 委派记录归一化为 `handoff` 工作订单与 `local_bot` 执行运行投影。
 * runtime 实时投影与 legacy 迁移共用，保证两条写入路径一致。
 */
export function projectDelegation(binding: DelegationRecord): ProjectedDelegation {
  const orderId = `ho_${binding.key.slice(0, 16)}`;
  const runId = `run_${orderId}`;
  const targetBotId = truncateText(binding.targetBotId, PROJECTION_LIMITS.orderTargetBotId);
  const requester = {
    kind: "bot" as const,
    botId: truncateText(binding.requesterBotId, PROJECTION_LIMITS.orderTargetBotId),
    agentId: truncateText(binding.requesterAgentId, PROJECTION_LIMITS.requesterAgentId),
  };
  const status: WorkOrderStatus =
    binding.state === "failed" ? "failed" : binding.state === "reserved" ? "ready" : "running";
  const runState: ExecutionRunState = binding.state === "reserved" ? "pending" : binding.state;
  const activeRunId = status === "running" ? runId : null;
  const objective = truncateText(`Bot handoff (${targetBotId})`, PROJECTION_LIMITS.orderObjective);
  const contentDigest = computeOrderContentDigest({
    objective,
    context: "",
    targetKind: "local_bot",
    targetBotId,
    serverId: null,
    workspaceId: null,
    linkId: null,
    env: "",
    projectName: "",
    purpose: "task",
    goalId: null,
    parentOrderId: null,
    dependsOn: [],
    maxAttempts: 1,
  });
  return {
    id: orderId,
    runId,
    key: binding.key,
    objective,
    requester,
    targetBotId,
    agentId: truncateText(binding.agentId, PROJECTION_LIMITS.runAgentId),
    contentDigest,
    status,
    runState,
    activeRunId,
    at: binding.at,
    settledAt: status === "failed" ? binding.at : null,
  };
}
