import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import {
  PolicyAuditEntrySchema,
  type PolicyAuditEntry,
  type PolicyEnvTier,
  type PolicyIntent,
  type PolicyVerdict,
} from "../../../shared/bots/policy";
import type { Requester } from "../../../shared/bots/tasks";
import {
  BotChatCacheRowSchema,
  ExecutionRunSchema,
  HostPresenceSchema,
  WORK_ORDER_EVIDENCE_LIMIT,
  WorkDeliverySchema,
  WorkGateSchema,
  WorkOrderAcceptanceSchema,
  WorkOrderSchema,
  WorkReceiptSchema,
  canCheckoutWorkOrder,
  isActiveRunState,
  isTerminalWorkOrderStatus,
  workOrderGroup,
  type BotChatCacheRow,
  type ExecutionAdapter,
  type ExecutionRun,
  type ExecutionRunState,
  type HostPresence,
  type PolicySnapshot,
  type WorkDelivery,
  type WorkDeliveryChannel,
  type WorkEvidence,
  type WorkGate,
  type WorkGateKind,
  type WorkGateResolution,
  type WorkOrder,
  type WorkOrderAcceptance,
  type WorkOrderKind,
  type WorkOrderPurpose,
  type WorkOrderResult,
  type WorkOrderStatus,
  type WorkPlacement,
  type WorkReceipt,
  type WorkTargetKind,
} from "../../../shared/bots/work-orders";
import { openPrivateSqlite, type PrivateSqlite } from "../../platform/storage/sqlite";
import { pluginDataPath } from "../bot-home";
import {
  PROJECTION_LIMITS,
  classifyEvidence,
  computeOrderContentDigest,
  computeRequestKeyHash,
  requesterKey,
  sanitizeNullable,
  sanitizeText,
  sha256Hex,
  truncateNullable,
  truncateText,
  type ProjectedDelegation,
  type ProjectedDispatch,
  type ProjectedLocalTask,
} from "./evidence";
import { CONTROL_PLANE_MIGRATIONS } from "./schema";

export { computeOrderContentDigest, computeRequestKeyHash, sha256Hex };

export type ControlPlaneErrorCode =
  | "NOT_FOUND"
  | "CONFLICT"
  | "REQUEST_KEY_CONFLICT"
  | "DEPENDENCY_MISSING"
  | "DEPENDENCY_CYCLE"
  | "INVALID_STATE"
  | "LEASE_CONFLICT"
  | "EVIDENCE_REQUIRED"
  | "VALIDATION";

export class ControlPlaneError extends Error {
  constructor(
    readonly code: ControlPlaneErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ControlPlaneError";
  }
}

export function controlPlaneDbPath(dataDir = pluginDataPath()): string {
  return join(dataDir, "control-plane.sqlite");
}

export function newWorkOrderId(): string {
  return `wo_${randomBytes(6).toString("hex")}`;
}

export function newExecutionRunId(): string {
  return `run_${randomBytes(6).toString("hex")}`;
}

export function newWorkGateId(kind: WorkGateKind): string {
  return `${kind === "policy_approval" ? "pg_" : "g-"}${randomBytes(6).toString("hex")}`;
}

export function newReceiptId(): string {
  return `rcpt_${randomBytes(6).toString("hex")}`;
}

export function newDeliveryId(): string {
  return `dlv_${randomBytes(6).toString("hex")}`;
}

export interface CreateWorkOrderInput {
  id?: string;
  kind: WorkOrderKind;
  goalId?: string | null;
  parentOrderId?: string | null;
  objective: string;
  context?: string;
  requester: Requester;
  targetKind: WorkTargetKind;
  targetBotId: string;
  linkId?: string | null;
  serverId?: string | null;
  projectName?: string;
  env?: string;
  workspaceId?: string | null;
  workspaceName?: string;
  purpose?: WorkOrderPurpose;
  requestKey?: string | null;
  requestKeyHash?: string | null;
  contentDigest?: string | null;
  dependsOn?: readonly string[];
  maxAttempts?: number;
  status?: WorkOrderStatus;
  blockedReason?: string | null;
  result?: WorkOrderResult | null;
  acceptance?: WorkOrderAcceptance | null;
  legacySource?: string | null;
  legacyId?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ListWorkOrdersFilter {
  botId?: string;
  statuses?: readonly WorkOrderStatus[];
  kinds?: readonly WorkOrderKind[];
  serverId?: string;
  env?: string;
  goalId?: string;
  query?: string;
  includeBootstrap?: boolean;
  limit?: number;
  offset?: number;
}

export interface WorkGroupCounts {
  action: number;
  active: number;
  review: number;
  finished: number;
}

export interface StartRunInput {
  runId?: string;
  orderId: string;
  adapter: ExecutionAdapter;
  retryOfRunId?: string | null;
  serverId?: string | null;
  hostLabel?: string;
  workspaceId?: string | null;
  workspaceName?: string;
  agentId?: string | null;
  placement?: WorkPlacement | null;
  provider?: string;
  thinking?: string | null;
  state?: ExecutionRunState;
  leaseOwner?: string;
  now?: string;
}

export interface UpdateRunPatch {
  agentId?: string | null;
  workspaceId?: string | null;
  workspaceName?: string;
  hostLabel?: string;
  provider?: string;
  thinking?: string | null;
  state?: ExecutionRunState;
  stateReason?: string | null;
  turns?: number;
  followUps?: number;
  followUpKeys?: ExecutionRun["followUpKeys"];
  wake?: ExecutionRun["wake"];
  pendingPermission?: ExecutionRun["pendingPermission"];
  lastReply?: string | null;
  misses?: number;
  offlineSince?: string | null;
  offlineNotified?: boolean;
  heartbeatAt?: string | null;
  now?: string;
}

export interface SettleRunInput {
  runId: string;
  state: Extract<
    ExecutionRunState,
    "succeeded" | "failed" | "timed_out" | "interrupted" | "stopped" | "lost" | "abandoned"
  >;
  summary?: string;
  files?: readonly string[];
  evidence?: readonly WorkEvidence[];
  remaining?: string | null;
  reported?: boolean;
  stateReason?: string | null;
  delivery?: Omit<EnqueueDeliveryInput, "orderId" | "runId">;
  now?: string;
}

export interface CreateGateInput {
  gateId?: string;
  orderId: string;
  runId?: string | null;
  kind: WorkGateKind;
  question: string;
  options?: readonly string[];
  policySnapshot?: PolicySnapshot | null;
  interactionId?: string | null;
  chatId?: string | null;
  delivery?: Omit<EnqueueDeliveryInput, "orderId" | "runId">;
  now?: string;
}

export interface ResolveGateInput {
  gateId: string;
  value: string;
  note?: string | null;
  by?: "user" | "coordinator";
  /** 用于 `policy_approval` 门禁：拒绝时取消整个订单而非恢复为 `ready`。 */
  cancelOrder?: boolean;
  now?: string;
}

export interface EnqueueDeliveryInput {
  deliveryId?: string;
  deliveryKey: string;
  channel: WorkDeliveryChannel;
  kind: string;
  orderId?: string | null;
  runId?: string | null;
  targetBotId?: string | null;
  targetChatId?: string | null;
  messageId?: string | null;
  subject: string;
  body: string;
  sentAt?: string | null;
  orphaned?: boolean;
  ackedAt?: string | null;
  createdAt?: string;
}

export interface WorkOrderDetail {
  order: WorkOrder;
  dependsOn: string[];
  runs: ExecutionRun[];
  receipts: WorkReceipt[];
  gates: WorkGate[];
  deliveries: WorkDelivery[];
}

export interface PolicyAuditInsert {
  id?: string;
  orderId?: string | null;
  gateId?: string | null;
  action: string;
  verdict: PolicyVerdict;
  ruleId: string;
  envTier: PolicyEnvTier;
  intent: PolicyIntent;
  actorKind: string;
  actorId: string;
  serverId?: string | null;
  hostLabel?: string;
  linkId?: string | null;
  projectName?: string;
  workspaceId?: string | null;
  payloadDigest: string;
  reason: string;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export interface PolicyAuditFilter {
  orderId?: string;
  gateId?: string;
  verdict?: PolicyVerdict;
  envTier?: PolicyEnvTier;
  limit?: number;
}

export interface PolicyGateInspection {
  gate: WorkGate;
  orderStatus: WorkOrderStatus;
  alreadyConsumed: boolean;
}

export interface LegacyImportInboxEntry {
  deliveryId: string;
  kind: string;
  orderId: string | null;
  runId: string | null;
  subject: string;
  body: string;
  ackedAt: string | null;
  createdAt: string;
}

export interface LegacyImportConflict {
  entity: string;
  id: string;
  reason: string;
}

export interface LegacyImportCounts {
  tasks: number;
  taskDeps: number;
  taskRuns: number;
  taskReceipts: number;
  taskGates: number;
  inboxDeliveries: number;
  dispatches: number;
  dispatchDeliveries: number;
  dispatchReceipts: number;
  delegations: number;
  skippedInvalidRows: number;
}

export interface LegacyImportInput {
  metaKey: string;
  nowIso: string;
  backupDir: string | null;
  initialSkippedInvalidRows: number;
  tasks: readonly ProjectedLocalTask[];
  inboxDeliveries: readonly LegacyImportInboxEntry[];
  dispatches: readonly ProjectedDispatch[];
  delegations: readonly ProjectedDelegation[];
}

export interface LegacyImportOutcome {
  alreadyDone: boolean;
  counts: LegacyImportCounts;
  conflicts: LegacyImportConflict[];
}

interface WorkOrderRow {
  id: string;
  kind: string;
  goal_id: string | null;
  parent_order_id: string | null;
  objective: string;
  context: string;
  requester_json: string;
  target_kind: string;
  target_bot_id: string;
  link_id: string | null;
  server_id: string | null;
  project_name: string;
  env: string;
  workspace_id: string | null;
  workspace_name: string;
  purpose: string;
  request_key_hash: string | null;
  content_digest: string | null;
  status: string;
  blocked_reason: string | null;
  max_attempts: number;
  active_run_id: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  result_json: string | null;
  acceptance_json: string | null;
  legacy_source: string | null;
  legacy_id: string | null;
  created_at: string;
  updated_at: string;
}

interface ExecutionRunRow {
  run_id: string;
  order_id: string;
  run_index: number;
  retry_of_run_id: string | null;
  adapter: string;
  server_id: string | null;
  host_label: string;
  workspace_id: string | null;
  workspace_name: string;
  agent_id: string | null;
  placement_json: string | null;
  provider: string;
  thinking: string | null;
  state: string;
  state_reason: string | null;
  turns: number;
  follow_ups: number;
  follow_up_keys_json: string | null;
  wake_json: string | null;
  pending_permission_json: string | null;
  last_reply: string | null;
  misses: number;
  offline_since: string | null;
  offline_notified: number;
  heartbeat_at: string | null;
  started_at: string;
  settled_at: string | null;
  updated_at: string;
}

interface ReceiptRow {
  id: string;
  order_id: string;
  run_id: string;
  outcome: string;
  summary: string;
  files_json: string;
  evidence_json: string;
  remaining: string | null;
  reported: number;
  created_at: string;
}

interface GateRow {
  gate_id: string;
  order_id: string;
  run_id: string | null;
  kind: string;
  question: string;
  options_json: string;
  policy_snapshot_json: string | null;
  status: string;
  interaction_id: string | null;
  chat_id: string | null;
  resolution_json: string | null;
  created_at: string;
  resolved_at: string | null;
}

interface DeliveryRow {
  delivery_id: string;
  delivery_key: string;
  channel: string;
  kind: string;
  order_id: string | null;
  run_id: string | null;
  target_bot_id: string | null;
  target_chat_id: string | null;
  message_id: string | null;
  subject: string;
  body: string;
  sent_at: string | null;
  orphaned: number;
  acked_at: string | null;
  created_at: string;
}

interface HostPresenceRow {
  server_id: string;
  host_label: string;
  is_self: number;
  status: string;
  latency_ms: number | null;
  providers_json: string;
  active_remote_agents: number;
  consecutive_failures: number;
  next_scan_after: string | null;
  last_error: string | null;
  last_seen_at: string | null;
  updated_at: string;
}

interface BotChatCacheDbRow {
  agent_id: string;
  bot_id: string;
  title: string;
  status: string;
  archived: number;
  unread: number;
  pending_permissions_json: string;
  handoff_request_json: string | null;
  is_task_worker: number;
  agent_updated_at: string;
  synced_at: string;
}

interface PolicyAuditRow {
  id: string;
  order_id: string | null;
  gate_id: string | null;
  action: string;
  verdict: string;
  rule_id: string;
  env_tier: string;
  intent: string;
  actor_kind: string;
  actor_id: string;
  server_id: string | null;
  host_label: string;
  link_id: string | null;
  project_name: string;
  workspace_id: string | null;
  payload_digest: string;
  reason: string;
  metadata_json: string | null;
  created_at: string;
}

function parseJson<T>(raw: string | null): T | null {
  return raw === null ? null : (JSON.parse(raw) as T);
}

/** 允许创建门禁的订单状态（拒绝 `awaiting_review`、`blocked` 与终态）。 */
const GATE_CREATABLE_STATUSES = new Set<WorkOrderStatus>([
  "ready",
  "running",
  "waiting_approval",
  "waiting_gate",
]);

/** 仅处于可同步活跃运行状态的订单，才随活跃 run 心跳/状态更新而切换状态。 */
function canSyncOrderFromActiveRun(status: WorkOrderStatus): boolean {
  return status === "ready" || status === "running" || status === "waiting_approval";
}

/**
 * 过滤出真正消耗尝试额度的运行记录：
 * 若某次运行因本订单的门禁挂起而被标记为 `abandoned`，且绑定到该运行的门禁已进入 `resolved`，
 * 则该运行属于“暂停等待人工决策后待恢复”，不计入失败耗尽配额。
 */
function filterConsumedRuns<T extends { runId: string; state: ExecutionRunState }>(
  runs: readonly T[],
  gates: readonly Pick<WorkGate, "runId" | "status">[],
): T[] {
  const resolvedGateRunIds = new Set(
    gates.filter((gate) => gate.status === "resolved" && gate.runId !== null).map((g) => g.runId!),
  );
  return runs.filter((run) => !(run.state === "abandoned" && resolvedGateRunIds.has(run.runId)));
}

/**
 * 计算 run 结算后的订单状态。`abandoned` 与失败家族一致地按剩余尝试次数回到
 * `ready` 或 `failed`，避免出现 `status=running` 且 `active_run_id=NULL` 的不可达状态。
 */
function computeOrderStatusAfterSettle(
  order: Pick<WorkOrder, "maxAttempts">,
  state: SettleRunInput["state"],
  consumedRuns: readonly Pick<ExecutionRun, "state">[],
): WorkOrderStatus {
  if (state === "succeeded") return "awaiting_review";
  if (state === "stopped") return "cancelled";
  return consumedRuns.length >= order.maxAttempts ? "failed" : "ready";
}

/** settleRun 允许写入的终态集合（运行时校验，防止非法输入写入终态）。 */
const SETTLE_RUN_STATES: readonly ExecutionRunState[] = [
  "succeeded",
  "failed",
  "timed_out",
  "interrupted",
  "stopped",
  "lost",
  "abandoned",
];

/**
 * 合并回执证据与验收附加证据，按 kind + text + verification 稳定去重（保留首次出现的顺序）。
 */
function mergeAcceptanceEvidence(
  latest: readonly WorkEvidence[],
  extra: readonly WorkEvidence[] | undefined,
): WorkEvidence[] {
  const seen = new Set<string>();
  const merged: WorkEvidence[] = [];
  for (const entry of [...latest, ...(extra ?? [])]) {
    const key = `${entry.kind}\0${entry.text}\0${entry.verification ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(entry);
  }
  return merged;
}

/** 活跃 run 状态变化时对应的订单状态映射。 */
function mapActiveRunStateToOrderStatus(
  currentStatus: WorkOrderStatus,
  runState: ExecutionRunState,
): WorkOrderStatus {
  if (runState === "needs_input") return "waiting_approval";
  if (isActiveRunState(runState)) return "running";
  return currentStatus;
}

function mapOrderRow(row: WorkOrderRow): WorkOrder {
  return WorkOrderSchema.parse({
    id: row.id,
    kind: row.kind,
    goalId: row.goal_id,
    parentOrderId: row.parent_order_id,
    objective: row.objective,
    context: row.context,
    requester: JSON.parse(row.requester_json),
    targetKind: row.target_kind,
    targetBotId: row.target_bot_id,
    linkId: row.link_id,
    serverId: row.server_id,
    projectName: row.project_name,
    env: row.env,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    purpose: row.purpose,
    requestKeyHash: row.request_key_hash,
    contentDigest: row.content_digest,
    status: row.status,
    blockedReason: row.blocked_reason,
    maxAttempts: row.max_attempts,
    activeRunId: row.active_run_id,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    result: parseJson(row.result_json),
    acceptance: parseJson(row.acceptance_json),
    legacySource: row.legacy_source,
    legacyId: row.legacy_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

function mapRunRow(row: ExecutionRunRow): ExecutionRun {
  return ExecutionRunSchema.parse({
    runId: row.run_id,
    orderId: row.order_id,
    runIndex: row.run_index,
    retryOfRunId: row.retry_of_run_id,
    adapter: row.adapter,
    serverId: row.server_id,
    hostLabel: row.host_label,
    workspaceId: row.workspace_id,
    workspaceName: row.workspace_name,
    agentId: row.agent_id,
    placement: parseJson(row.placement_json),
    provider: row.provider,
    thinking: row.thinking,
    state: row.state,
    stateReason: row.state_reason,
    turns: row.turns,
    followUps: row.follow_ups,
    followUpKeys: parseJson(row.follow_up_keys_json),
    wake: parseJson(row.wake_json),
    pendingPermission: parseJson(row.pending_permission_json),
    lastReply: row.last_reply,
    misses: row.misses,
    offlineSince: row.offline_since,
    offlineNotified: row.offline_notified === 1,
    heartbeatAt: row.heartbeat_at,
    startedAt: row.started_at,
    settledAt: row.settled_at,
    updatedAt: row.updated_at,
  });
}

function mapReceiptRow(row: ReceiptRow): WorkReceipt {
  return WorkReceiptSchema.parse({
    id: row.id,
    orderId: row.order_id,
    runId: row.run_id,
    outcome: row.outcome,
    summary: row.summary,
    files: JSON.parse(row.files_json),
    evidence: JSON.parse(row.evidence_json),
    remaining: row.remaining,
    reported: row.reported === 1,
    createdAt: row.created_at,
  });
}

function mapGateRow(row: GateRow): WorkGate {
  return WorkGateSchema.parse({
    gateId: row.gate_id,
    orderId: row.order_id,
    runId: row.run_id,
    kind: row.kind,
    question: row.question,
    options: JSON.parse(row.options_json),
    policySnapshot: parseJson(row.policy_snapshot_json),
    status: row.status,
    interactionId: row.interaction_id,
    chatId: row.chat_id,
    resolution: parseJson(row.resolution_json),
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  });
}

function mapDeliveryRow(row: DeliveryRow): WorkDelivery {
  return WorkDeliverySchema.parse({
    deliveryId: row.delivery_id,
    deliveryKey: row.delivery_key,
    channel: row.channel,
    kind: row.kind,
    orderId: row.order_id,
    runId: row.run_id,
    targetBotId: row.target_bot_id,
    targetChatId: row.target_chat_id,
    messageId: row.message_id,
    subject: row.subject,
    body: row.body,
    sentAt: row.sent_at,
    orphaned: row.orphaned === 1,
    ackedAt: row.acked_at,
    createdAt: row.created_at,
  });
}

function mapHostPresenceRow(row: HostPresenceRow): HostPresence {
  return HostPresenceSchema.parse({
    serverId: row.server_id,
    hostLabel: row.host_label,
    isSelf: row.is_self === 1,
    status: row.status,
    latencyMs: row.latency_ms,
    providers: JSON.parse(row.providers_json),
    activeRemoteAgents: row.active_remote_agents,
    consecutiveFailures: row.consecutive_failures,
    nextScanAfter: row.next_scan_after,
    lastError: row.last_error,
    lastSeenAt: row.last_seen_at,
    updatedAt: row.updated_at,
  });
}

function mapBotChatCacheRow(row: BotChatCacheDbRow): BotChatCacheRow {
  return BotChatCacheRowSchema.parse({
    agentId: row.agent_id,
    botId: row.bot_id,
    title: row.title,
    status: row.status,
    archived: row.archived === 1,
    unread: row.unread === 1,
    pendingPermissions: JSON.parse(row.pending_permissions_json),
    handoffRequest: parseJson(row.handoff_request_json),
    isTaskWorker: row.is_task_worker === 1,
    agentUpdatedAt: row.agent_updated_at,
    syncedAt: row.synced_at,
  });
}

function mapPolicyAuditRow(row: PolicyAuditRow): PolicyAuditEntry {
  return PolicyAuditEntrySchema.parse({
    id: row.id,
    orderId: row.order_id,
    gateId: row.gate_id,
    action: row.action,
    verdict: row.verdict,
    ruleId: row.rule_id,
    envTier: row.env_tier,
    intent: row.intent,
    actorKind: row.actor_kind,
    actorId: row.actor_id,
    serverId: row.server_id,
    hostLabel: row.host_label,
    linkId: row.link_id,
    projectName: row.project_name,
    workspaceId: row.workspace_id,
    payloadDigest: row.payload_digest,
    reason: row.reason,
    metadata: row.metadata_json ? (JSON.parse(row.metadata_json) as Record<string, unknown>) : null,
    createdAt: row.created_at,
  });
}

function emptyLegacyCounts(skippedInvalidRows = 0): LegacyImportCounts {
  return {
    tasks: 0,
    taskDeps: 0,
    taskRuns: 0,
    taskReceipts: 0,
    taskGates: 0,
    inboxDeliveries: 0,
    dispatches: 0,
    dispatchDeliveries: 0,
    dispatchReceipts: 0,
    delegations: 0,
    skippedInvalidRows,
  };
}

/**
 * 分布式工作控制面的事务型 SQLite 深模块。
 * 统一封装工作订单、DAG 依赖、原子检出租约、执行运行、回执、门禁、幂等投递、
 * 策略审计/一次性授权、主机在线缓存与本地对话缓存的全部 SQL 读写与不变量保护。
 */
export class ControlPlaneStore {
  private readonly sqlite: PrivateSqlite;

  constructor(path = controlPlaneDbPath()) {
    this.sqlite = openPrivateSqlite({
      path,
      migrations: CONTROL_PLANE_MIGRATIONS,
    });
  }

  get path(): string {
    return this.sqlite.path;
  }

  get closed(): boolean {
    return this.sqlite.closed;
  }

  close(): void {
    this.sqlite.close();
  }

  // ---------------------------------------------------------------- 元数据

  getMeta(key: string): string | null {
    const row = this.sqlite.db
      .prepare("SELECT value FROM control_plane_meta WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string, now = new Date().toISOString()): void {
    this.sqlite.transaction((db) => {
      db.prepare(
        `INSERT INTO control_plane_meta (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).run(key, value, now);
    });
  }

  deleteMeta(key: string): void {
    this.sqlite.transaction((db) => {
      db.prepare("DELETE FROM control_plane_meta WHERE key = ?").run(key);
    });
  }

  deleteMetaByPrefix(prefix: string): void {
    this.sqlite.transaction((db) => {
      db.prepare("DELETE FROM control_plane_meta WHERE key LIKE ?").run(`${prefix}%`);
    });
  }

  /** 在单个事务内检查迁移元标记是否已写入；未写入时原子落盘，避免并发启动竞态。 */
  markLegacyMigrationIfAbsent(
    key: string,
    value: string,
    now = new Date().toISOString(),
  ): { alreadyDone: boolean } {
    return this.sqlite.transaction((db) => {
      const existing = db.prepare("SELECT value FROM control_plane_meta WHERE key = ?").get(key) as
        | { value: string }
        | undefined;
      if (existing) return { alreadyDone: true };
      db.prepare(
        `INSERT INTO control_plane_meta (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).run(key, value, now);
      return { alreadyDone: false };
    });
  }

  // ---------------------------------------------------------------- 内部通用读写辅助

  private readOrder(db: DatabaseSync, orderId: string): WorkOrder | null {
    const row = db.prepare("SELECT * FROM work_orders WHERE id = ?").get(orderId) as
      | WorkOrderRow
      | undefined;
    return row ? mapOrderRow(row) : null;
  }

  private requireOrder(db: DatabaseSync, orderId: string): WorkOrder {
    const order = this.readOrder(db, orderId);
    if (!order) throw new ControlPlaneError("NOT_FOUND", `Work order not found: ${orderId}`);
    return order;
  }

  private readDeps(db: DatabaseSync, orderId: string): string[] {
    const rows = db
      .prepare(
        "SELECT depends_on_order_id FROM work_order_deps WHERE order_id = ? ORDER BY depends_on_order_id ASC",
      )
      .all(orderId) as { depends_on_order_id: string }[];
    return rows.map((row) => row.depends_on_order_id);
  }

  private readUnresolvedDeps(db: DatabaseSync, orderId: string): string[] {
    const rows = db
      .prepare(
        `SELECT d.depends_on_order_id
         FROM work_order_deps d
         JOIN work_orders dep ON dep.id = d.depends_on_order_id
         WHERE d.order_id = ? AND dep.status <> 'accepted'
         ORDER BY d.depends_on_order_id ASC`,
      )
      .all(orderId) as { depends_on_order_id: string }[];
    return rows.map((row) => row.depends_on_order_id);
  }

  private readRuns(db: DatabaseSync, orderId: string): ExecutionRun[] {
    const rows = db
      .prepare("SELECT * FROM execution_runs WHERE order_id = ? ORDER BY run_index ASC")
      .all(orderId) as unknown as ExecutionRunRow[];
    return rows.map(mapRunRow);
  }

  private readGates(db: DatabaseSync, orderId: string): WorkGate[] {
    const rows = db
      .prepare("SELECT * FROM work_gates WHERE order_id = ? ORDER BY created_at ASC")
      .all(orderId) as unknown as GateRow[];
    return rows.map(mapGateRow);
  }

  private readReceipts(db: DatabaseSync, orderId: string): WorkReceipt[] {
    const rows = db
      .prepare("SELECT * FROM work_receipts WHERE order_id = ? ORDER BY created_at DESC")
      .all(orderId) as unknown as ReceiptRow[];
    return rows.map(mapReceiptRow);
  }

  private readDeliveriesForOrder(db: DatabaseSync, orderId: string): WorkDelivery[] {
    const rows = db
      .prepare("SELECT * FROM work_deliveries WHERE order_id = ? ORDER BY created_at ASC")
      .all(orderId) as unknown as DeliveryRow[];
    return rows.map(mapDeliveryRow);
  }

  private readOrphanedReportOrderIds(db: DatabaseSync): Set<string> {
    const rows = db
      .prepare(
        "SELECT DISTINCT order_id FROM work_deliveries WHERE channel = 'origin_chat_report' AND orphaned = 1 AND order_id IS NOT NULL",
      )
      .all() as { order_id: string }[];
    return new Set(rows.map((row) => row.order_id));
  }

  /** 判断在 `orderId -> targetDepId` 方向增加依赖边是否会构成环。 */
  private hasCycle(db: DatabaseSync, orderId: string, dependsOn: readonly string[]): boolean {
    const visited = new Set<string>();
    const stack = [...dependsOn];
    const query = db.prepare("SELECT depends_on_order_id FROM work_order_deps WHERE order_id = ?");
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current === orderId) return true;
      if (visited.has(current)) continue;
      visited.add(current);
      const next = query.all(current) as { depends_on_order_id: string }[];
      for (const edge of next) stack.push(edge.depends_on_order_id);
    }
    return false;
  }

  /** 检测向 `orderId -> dependsOn` 加边是否成环，成环时抛 `DEPENDENCY_CYCLE`。 */
  private assertNoCycle(db: DatabaseSync, orderId: string, dependsOn: readonly string[]): void {
    if (this.hasCycle(db, orderId, dependsOn)) {
      throw new ControlPlaneError(
        "DEPENDENCY_CYCLE",
        `Adding dependency on ${dependsOn.join(", ")} introduces a cycle for ${orderId}.`,
      );
    }
  }

  private queryOrders(db: DatabaseSync, filter: ListWorkOrdersFilter = {}): WorkOrder[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (!filter.includeBootstrap) {
      clauses.push("purpose <> 'bootstrap'");
    }
    if (filter.botId) {
      clauses.push("target_bot_id = ?");
      params.push(filter.botId);
    }
    if (filter.statuses && filter.statuses.length > 0) {
      clauses.push(`status IN (${filter.statuses.map(() => "?").join(", ")})`);
      params.push(...filter.statuses);
    }
    if (filter.kinds && filter.kinds.length > 0) {
      clauses.push(`kind IN (${filter.kinds.map(() => "?").join(", ")})`);
      params.push(...filter.kinds);
    }
    if (filter.serverId) {
      clauses.push("server_id = ?");
      params.push(filter.serverId);
    }
    if (filter.env) {
      clauses.push("env = ?");
      params.push(filter.env);
    }
    if (filter.goalId) {
      clauses.push("goal_id = ?");
      params.push(filter.goalId);
    }
    if (filter.query?.trim()) {
      const words = filter.query.trim().toLowerCase().split(/\s+/);
      for (const word of words) {
        const pattern = `%${word.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
        clauses.push(
          `(LOWER(objective) LIKE ? ESCAPE '\\' OR LOWER(project_name) LIKE ? ESCAPE '\\' OR LOWER(env) LIKE ? ESCAPE '\\' OR LOWER(workspace_name) LIKE ? ESCAPE '\\' OR LOWER(id) LIKE ? ESCAPE '\\')`,
        );
        params.push(pattern, pattern, pattern, pattern, pattern);
      }
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    let pagination = "";
    if (filter.limit !== undefined && Number.isFinite(filter.limit)) {
      pagination = "LIMIT ?";
      params.push(Math.max(1, Math.floor(filter.limit)));
      if (filter.offset !== undefined && Number.isFinite(filter.offset)) {
        pagination += " OFFSET ?";
        params.push(Math.max(0, Math.floor(filter.offset)));
      }
    } else if (filter.offset !== undefined && Number.isFinite(filter.offset)) {
      pagination = "LIMIT -1 OFFSET ?";
      params.push(Math.max(0, Math.floor(filter.offset)));
    }
    const sql = `SELECT * FROM work_orders ${where} ORDER BY updated_at DESC, id ASC ${pagination}`;
    const rows = db.prepare(sql).all(...params) as unknown as WorkOrderRow[];
    return rows.map(mapOrderRow);
  }

  private computeCountsFromOrders(
    orders: readonly WorkOrder[],
    orphanedOrderIds: ReadonlySet<string>,
  ): WorkGroupCounts {
    const counts: WorkGroupCounts = { action: 0, active: 0, review: 0, finished: 0 };
    for (const order of orders) {
      const group = workOrderGroup(order.status, orphanedOrderIds.has(order.id));
      counts[group] += 1;
    }
    return counts;
  }

  private createOrderInTx(
    db: DatabaseSync,
    input: CreateWorkOrderInput,
  ): {
    order: WorkOrder;
    created: boolean;
  } {
    const now = input.createdAt ?? new Date().toISOString();
    const updatedAt = input.updatedAt ?? now;
    const requestKeyHash =
      input.requestKeyHash ??
      (input.requestKey
        ? computeRequestKeyHash({
            requester: input.requester,
            targetKind: input.targetKind,
            targetBotId: input.targetBotId,
            serverId: input.serverId,
            linkId: input.linkId,
            requestKey: input.requestKey,
          })
        : null);
    const contentDigest =
      input.contentDigest ??
      computeOrderContentDigest({
        objective: input.objective,
        context: input.context,
        targetKind: input.targetKind,
        targetBotId: input.targetBotId,
        serverId: input.serverId,
        workspaceId: input.workspaceId,
        linkId: input.linkId,
        env: input.env ?? "",
        projectName: input.projectName ?? "",
        purpose: input.purpose ?? "task",
        goalId: input.goalId ?? null,
        parentOrderId: input.parentOrderId ?? null,
        dependsOn: input.dependsOn ?? [],
        maxAttempts: input.maxAttempts ?? 3,
      });

    if (requestKeyHash) {
      const existingRow = db
        .prepare("SELECT * FROM work_orders WHERE request_key_hash = ?")
        .get(requestKeyHash) as WorkOrderRow | undefined;
      if (existingRow) {
        const existing = mapOrderRow(existingRow);
        const existingDigest =
          existing.contentDigest ??
          computeOrderContentDigest({
            objective: existing.objective,
            context: existing.context,
            targetKind: existing.targetKind,
            targetBotId: existing.targetBotId,
            serverId: existing.serverId,
            workspaceId: existing.workspaceId,
            linkId: existing.linkId,
            env: existing.env,
            projectName: existing.projectName,
            purpose: existing.purpose,
            goalId: existing.goalId,
            parentOrderId: existing.parentOrderId,
            dependsOn: this.readDeps(db, existing.id),
            maxAttempts: existing.maxAttempts,
          });
        if (existingDigest !== contentDigest) {
          throw new ControlPlaneError(
            "REQUEST_KEY_CONFLICT",
            "This request key was already used with different task content.",
          );
        }
        return { order: existing, created: false };
      }
    }

    if (input.legacySource && input.legacyId) {
      const existingRow = db
        .prepare("SELECT * FROM work_orders WHERE legacy_source = ? AND legacy_id = ?")
        .get(input.legacySource, input.legacyId) as WorkOrderRow | undefined;
      if (existingRow) {
        return { order: mapOrderRow(existingRow), created: false };
      }
    }

    const id = input.id ?? newWorkOrderId();
    if (this.readOrder(db, id)) {
      throw new ControlPlaneError("CONFLICT", `Work order already exists: ${id}`);
    }

    const parentOrderId = input.parentOrderId ?? null;
    if (parentOrderId !== null) {
      if (parentOrderId === id) {
        throw new ControlPlaneError("VALIDATION", `Work order ${id} cannot be its own parent.`);
      }
      if (!this.readOrder(db, parentOrderId)) {
        throw new ControlPlaneError("NOT_FOUND", `Parent work order not found: ${parentOrderId}`);
      }
    }
    const deps = [...new Set(input.dependsOn ?? [])];
    if (deps.length > 0) {
      for (const depId of deps) {
        if (depId === id) {
          throw new ControlPlaneError(
            "DEPENDENCY_CYCLE",
            `Work order ${id} cannot depend on itself.`,
          );
        }
        if (!this.readOrder(db, depId)) {
          throw new ControlPlaneError(
            "DEPENDENCY_MISSING",
            `Dependency work order not found: ${depId}`,
          );
        }
      }
      this.assertNoCycle(db, id, deps);
    }

    const order = WorkOrderSchema.parse({
      id,
      kind: input.kind,
      goalId: input.goalId ?? null,
      parentOrderId,
      objective: input.objective,
      context: input.context ?? "",
      requester: input.requester,
      targetKind: input.targetKind,
      targetBotId: input.targetBotId,
      linkId: input.linkId ?? null,
      serverId: input.serverId ?? null,
      projectName: input.projectName ?? "",
      env: input.env ?? "",
      workspaceId: input.workspaceId ?? null,
      workspaceName: input.workspaceName ?? "",
      purpose: input.purpose ?? "task",
      requestKeyHash,
      contentDigest,
      status: input.status ?? "ready",
      blockedReason: input.blockedReason ?? null,
      maxAttempts: input.maxAttempts ?? 3,
      activeRunId: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      result: input.result ?? null,
      acceptance: input.acceptance ?? null,
      legacySource: input.legacySource ?? null,
      legacyId: input.legacyId ?? null,
      createdAt: now,
      updatedAt,
    });

    db.prepare(
      `INSERT INTO work_orders (
        id, kind, goal_id, parent_order_id, objective, context, requester_json,
        target_kind, target_bot_id, link_id, server_id, project_name, env,
        workspace_id, workspace_name, purpose, request_key_hash, content_digest,
        status, blocked_reason, max_attempts, active_run_id, lease_owner, lease_expires_at,
        result_json, acceptance_json, legacy_source, legacy_id, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?
      )`,
    ).run(
      order.id,
      order.kind,
      order.goalId,
      order.parentOrderId,
      order.objective,
      order.context,
      JSON.stringify(order.requester),
      order.targetKind,
      order.targetBotId,
      order.linkId,
      order.serverId,
      order.projectName,
      order.env,
      order.workspaceId,
      order.workspaceName,
      order.purpose,
      order.requestKeyHash,
      order.contentDigest,
      order.status,
      order.blockedReason,
      order.maxAttempts,
      order.activeRunId,
      order.leaseOwner,
      order.leaseExpiresAt,
      order.result ? JSON.stringify(order.result) : null,
      order.acceptance ? JSON.stringify(order.acceptance) : null,
      order.legacySource,
      order.legacyId,
      order.createdAt,
      order.updatedAt,
    );

    if (deps.length > 0) {
      const insertDep = db.prepare(
        "INSERT INTO work_order_deps (order_id, depends_on_order_id) VALUES (?, ?)",
      );
      for (const depId of deps) insertDep.run(order.id, depId);
    }

    return { order, created: true };
  }

  private createGateInTx(
    db: DatabaseSync,
    input: CreateGateInput,
  ): {
    order: WorkOrder;
    gate: WorkGate;
    delivery: WorkDelivery | null;
  } {
    const order = this.requireOrder(db, input.orderId);
    if (!GATE_CREATABLE_STATUSES.has(order.status)) {
      throw new ControlPlaneError(
        "INVALID_STATE",
        `Cannot create gate on work order ${order.id} in status ${order.status}.`,
      );
    }
    const now = input.now ?? new Date().toISOString();
    const gateId = input.gateId ?? newWorkGateId(input.kind);
    const runId = input.runId ?? order.activeRunId;
    const gate = WorkGateSchema.parse({
      gateId,
      orderId: order.id,
      runId,
      kind: input.kind,
      question: truncateText(input.question, PROJECTION_LIMITS.gateQuestion),
      options: [...(input.options ?? [])]
        .slice(0, 20)
        .map((option) => truncateText(option, PROJECTION_LIMITS.gateOption)),
      policySnapshot: input.policySnapshot ?? null,
      status: "pending",
      interactionId: truncateNullable(input.interactionId, PROJECTION_LIMITS.gateInteractionId),
      chatId: truncateNullable(input.chatId, PROJECTION_LIMITS.gateChatId),
      resolution: null,
      createdAt: now,
      resolvedAt: null,
    });

    db.prepare(
      `INSERT INTO work_gates (
        gate_id, order_id, run_id, kind, question, options_json, policy_snapshot_json,
        status, interaction_id, chat_id, resolution_json, created_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)`,
    ).run(
      gate.gateId,
      gate.orderId,
      gate.runId,
      gate.kind,
      gate.question,
      JSON.stringify(gate.options),
      gate.policySnapshot ? JSON.stringify(gate.policySnapshot) : null,
      gate.status,
      gate.interactionId,
      gate.chatId,
      gate.createdAt,
    );

    if (order.activeRunId) {
      const abandonReason =
        input.kind === "worker_question"
          ? "Waiting for gate decision"
          : "Waiting for policy approval";
      db.prepare(
        "UPDATE execution_runs SET state = 'abandoned', state_reason = ?, settled_at = ?, updated_at = ? WHERE run_id = ?",
      ).run(abandonReason, now, now, order.activeRunId);
    }
    db.prepare(
      `UPDATE work_orders
       SET status = 'waiting_gate', active_run_id = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
       WHERE id = ?`,
    ).run(now, order.id);

    let delivery: WorkDelivery | null = null;
    if (input.delivery) {
      delivery = this.insertDelivery(db, {
        ...input.delivery,
        orderId: order.id,
        runId: gate.runId,
        createdAt: input.delivery.createdAt ?? now,
      }).delivery;
    }

    return { order: this.requireOrder(db, order.id), gate, delivery };
  }

  private resolveGateInTx(
    db: DatabaseSync,
    input: ResolveGateInput,
  ): {
    order: WorkOrder;
    gate: WorkGate;
    delivery: WorkDelivery | null;
    alreadyResolved: boolean;
  } {
    const row = db.prepare("SELECT * FROM work_gates WHERE gate_id = ?").get(input.gateId) as
      | GateRow
      | undefined;
    if (!row) {
      throw new ControlPlaneError("NOT_FOUND", `Work gate not found: ${input.gateId}`);
    }
    const existing = mapGateRow(row);
    const order = this.requireOrder(db, existing.orderId);
    if (existing.status !== "pending") {
      return { order, gate: existing, delivery: null, alreadyResolved: true };
    }
    const now = input.now ?? new Date().toISOString();
    const resolution: WorkGateResolution = {
      value: truncateText(input.value, PROJECTION_LIMITS.gateResolutionValue),
      note: sanitizeNullable(input.note, PROJECTION_LIMITS.gateResolutionNote),
      by: input.by ?? "user",
      at: now,
    };
    db.prepare(
      "UPDATE work_gates SET status = 'resolved', resolution_json = ?, resolved_at = ? WHERE gate_id = ?",
    ).run(JSON.stringify(resolution), now, input.gateId);

    const remainingPending = (
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM work_gates WHERE order_id = ? AND status = 'pending'",
        )
        .get(order.id) as { count: number }
    ).count;

    if (!isTerminalWorkOrderStatus(order.status)) {
      if (input.cancelOrder) {
        db.prepare(
          "UPDATE work_gates SET status = 'cancelled', resolved_at = ? WHERE order_id = ? AND status = 'pending'",
        ).run(now, order.id);
        db.prepare("UPDATE work_orders SET status = 'cancelled', updated_at = ? WHERE id = ?").run(
          now,
          order.id,
        );
      } else if (remainingPending === 0 && order.status === "waiting_gate") {
        // 区分“因真正执行失败/超时耗尽的尝试”与“因本门禁挂起而 abandoned 且已解决待恢复的运行”：
        // 仅当真正耗尽尝试次数时才判 failed，否则恢复为 ready 允许继续检出执行。
        const runs = this.readRuns(db, order.id);
        const gates = this.readGates(db, order.id);
        const consumedRuns = filterConsumedRuns(runs, gates);
        if (consumedRuns.length >= order.maxAttempts) {
          const failureSummary = `All ${order.maxAttempts} attempts were used before gates resolved.`;
          const failureResult = JSON.stringify({
            summary: failureSummary,
            files: [],
            evidence: [],
          });
          db.prepare(
            "UPDATE work_orders SET status = 'failed', result_json = ?, updated_at = ? WHERE id = ?",
          ).run(failureResult, now, order.id);
        } else {
          db.prepare("UPDATE work_orders SET status = 'ready', updated_at = ? WHERE id = ?").run(
            now,
            order.id,
          );
        }
      }
    }

    const delivery = this.insertDelivery(db, {
      deliveryKey: `gate_resolved:${input.gateId}`,
      channel: "coordinator_inbox",
      kind: "gate_resolved",
      orderId: order.id,
      runId: existing.runId,
      subject: `Gate resolved: ${existing.question.slice(0, 120)}`,
      body: resolution.note ? `${resolution.value}\n\n${resolution.note}` : resolution.value,
      createdAt: now,
    }).delivery;

    const updatedGate = mapGateRow(
      db
        .prepare("SELECT * FROM work_gates WHERE gate_id = ?")
        .get(input.gateId) as unknown as GateRow,
    );
    return {
      order: this.requireOrder(db, order.id),
      gate: updatedGate,
      delivery,
      alreadyResolved: false,
    };
  }

  // ---------------------------------------------------------------- 工作订单与 DAG

  createOrder(input: CreateWorkOrderInput): { order: WorkOrder; created: boolean } {
    return this.sqlite.transaction((db) => this.createOrderInTx(db, input));
  }

  addDependency(orderId: string, dependsOnOrderId: string): void {
    this.sqlite.transaction((db) => {
      this.requireOrder(db, orderId);
      this.requireOrder(db, dependsOnOrderId);
      if (orderId === dependsOnOrderId) {
        throw new ControlPlaneError(
          "DEPENDENCY_CYCLE",
          `Work order ${orderId} cannot depend on itself.`,
        );
      }
      this.assertNoCycle(db, orderId, [dependsOnOrderId]);
      db.prepare(
        "INSERT OR IGNORE INTO work_order_deps (order_id, depends_on_order_id) VALUES (?, ?)",
      ).run(orderId, dependsOnOrderId);
    });
  }

  getOrder(orderId: string): WorkOrder | null {
    return this.readOrder(this.sqlite.db, orderId);
  }

  getOrderDetail(orderId: string): WorkOrderDetail | null {
    return this.sqlite.transaction((db) => {
      const order = this.readOrder(db, orderId);
      if (!order) return null;
      return {
        order,
        dependsOn: this.readDeps(db, orderId),
        runs: this.readRuns(db, orderId),
        receipts: this.readReceipts(db, orderId),
        gates: this.readGates(db, orderId),
        deliveries: this.readDeliveriesForOrder(db, orderId),
      };
    });
  }

  listOrders(filter: ListWorkOrdersFilter = {}): WorkOrder[] {
    return this.queryOrders(this.sqlite.db, filter);
  }

  /**
   * 在单事务内查询满足筛选条件的工作订单，同时返回不受 `statuses`/`limit`/`offset`
   * 过滤（但保留其他条件）的全量分组计数。
   */
  listOrdersWithCounts(filter: ListWorkOrdersFilter = {}): {
    orders: WorkOrder[];
    countsByGroup: WorkGroupCounts;
  } {
    return this.sqlite.transaction((db) => {
      const orders = this.queryOrders(db, filter);
      const orphanedOrderIds = this.readOrphanedReportOrderIds(db);
      const hasNarrowing =
        (filter.statuses && filter.statuses.length > 0) ||
        filter.limit !== undefined ||
        filter.offset !== undefined;
      const allForCounts = hasNarrowing
        ? this.queryOrders(db, {
            ...filter,
            statuses: undefined,
            limit: undefined,
            offset: undefined,
          })
        : orders;
      return {
        orders,
        countsByGroup: this.computeCountsFromOrders(allForCounts, orphanedOrderIds),
      };
    });
  }

  /** 在单事务内按非状态、非分页筛选条件统计全量分组计数。 */
  countsByGroup(filter: ListWorkOrdersFilter = {}): WorkGroupCounts {
    return this.sqlite.transaction((db) => {
      const orders = this.queryOrders(db, {
        ...filter,
        statuses: undefined,
        limit: undefined,
        offset: undefined,
      });
      return this.computeCountsFromOrders(orders, this.readOrphanedReportOrderIds(db));
    });
  }

  /** 在单事务内复用单次订单查询构造控制面摘要，避免重复扫描全表。 */
  getSummarySnapshot(botId?: string): {
    countsByGroup: WorkGroupCounts;
    pendingPolicyApprovals: number;
    pendingWorkerGates: number;
    hostPresence: HostPresence[];
    legacyMigrated: boolean;
  } {
    return this.sqlite.transaction((db) => {
      const orders = this.queryOrders(db, botId ? { botId } : {});
      const countsByGroup = this.computeCountsFromOrders(
        orders,
        this.readOrphanedReportOrderIds(db),
      );
      const gateRows = db
        .prepare("SELECT order_id, kind FROM work_gates WHERE status = 'pending'")
        .all() as { order_id: string; kind: string }[];
      const orderSet = botId ? new Set(orders.map((order) => order.id)) : null;
      let pendingPolicyApprovals = 0;
      let pendingWorkerGates = 0;
      for (const gate of gateRows) {
        if (orderSet && !orderSet.has(gate.order_id)) continue;
        if (gate.kind === "policy_approval") pendingPolicyApprovals += 1;
        else pendingWorkerGates += 1;
      }
      const presenceRows = db
        .prepare("SELECT * FROM host_presence_cache ORDER BY is_self DESC, host_label ASC")
        .all() as unknown as HostPresenceRow[];
      const legacyRow = db
        .prepare("SELECT value FROM control_plane_meta WHERE key = 'legacy_import_v1'")
        .get() as { value: string } | undefined;
      return {
        countsByGroup,
        pendingPolicyApprovals,
        pendingWorkerGates,
        hostPresence: presenceRows.map(mapHostPresenceRow),
        legacyMigrated: legacyRow !== undefined,
      };
    });
  }

  listReadyOrders(
    filter: Pick<ListWorkOrdersFilter, "botId" | "serverId" | "env"> = {},
    nowMs = Date.now(),
  ): WorkOrder[] {
    return this.sqlite.transaction((db) => {
      const candidates = this.queryOrders(db, { ...filter, statuses: ["ready"] });
      if (candidates.length === 0) return [];
      const runsByOrder = new Map<string, { runId: string; state: ExecutionRunState }[]>();
      const gatesByOrder = new Map<
        string,
        { runId: string | null; status: WorkGate["status"] }[]
      >();
      const depsByOrder = new Map<string, string[]>();
      const chunkSize = 400;
      for (let index = 0; index < candidates.length; index += chunkSize) {
        const ids = candidates.slice(index, index + chunkSize).map((order) => order.id);
        const placeholders = ids.map(() => "?").join(", ");
        const runRows = db
          .prepare(
            `SELECT order_id, run_id, state FROM execution_runs WHERE order_id IN (${placeholders})`,
          )
          .all(...ids) as { order_id: string; run_id: string; state: ExecutionRunState }[];
        for (const row of runRows) {
          const list = runsByOrder.get(row.order_id) ?? [];
          list.push({ runId: row.run_id, state: row.state });
          runsByOrder.set(row.order_id, list);
        }
        const gateRows = db
          .prepare(
            `SELECT order_id, run_id, status FROM work_gates WHERE order_id IN (${placeholders})`,
          )
          .all(...ids) as {
          order_id: string;
          run_id: string | null;
          status: WorkGate["status"];
        }[];
        for (const row of gateRows) {
          const list = gatesByOrder.get(row.order_id) ?? [];
          list.push({ runId: row.run_id, status: row.status });
          gatesByOrder.set(row.order_id, list);
        }
        const depRows = db
          .prepare(
            `SELECT d.order_id AS order_id, d.depends_on_order_id AS depends_on_order_id
             FROM work_order_deps d
             JOIN work_orders dep ON dep.id = d.depends_on_order_id
             WHERE d.order_id IN (${placeholders}) AND dep.status <> 'accepted'
             ORDER BY d.depends_on_order_id ASC`,
          )
          .all(...ids) as { order_id: string; depends_on_order_id: string }[];
        for (const row of depRows) {
          const list = depsByOrder.get(row.order_id) ?? [];
          list.push(row.depends_on_order_id);
          depsByOrder.set(row.order_id, list);
        }
      }
      return candidates.filter((order) => {
        const rawRuns = runsByOrder.get(order.id) ?? [];
        const gates = gatesByOrder.get(order.id) ?? [];
        const check = canCheckoutWorkOrder({
          order,
          runs: filterConsumedRuns(rawRuns, gates),
          gates,
          unresolvedDependencies: depsByOrder.get(order.id) ?? [],
          nowMs,
        });
        return check.ok;
      });
    });
  }

  // ---------------------------------------------------------------- 原子检出租约

  acquireLease(
    orderId: string,
    owner: string,
    ttlMs: number,
    now = new Date(),
  ): { acquired: true; order: WorkOrder } | { acquired: false; reason: string } {
    return this.sqlite.transaction((db) => {
      const order = this.requireOrder(db, orderId);
      const nowMs = now.getTime();
      const runs = this.readRuns(db, orderId);
      const gates = this.readGates(db, orderId);
      const check = canCheckoutWorkOrder({
        order,
        runs: filterConsumedRuns(runs, gates),
        gates,
        unresolvedDependencies: this.readUnresolvedDeps(db, orderId),
        owner,
        nowMs,
      });
      if (!check.ok) return { acquired: false as const, reason: check.reason };
      const expiresAt = new Date(nowMs + Math.max(1_000, ttlMs)).toISOString();
      const nowIso = now.toISOString();
      db.prepare(
        "UPDATE work_orders SET lease_owner = ?, lease_expires_at = ?, updated_at = ? WHERE id = ?",
      ).run(owner, expiresAt, nowIso, orderId);
      return { acquired: true as const, order: this.requireOrder(db, orderId) };
    });
  }

  renewLease(orderId: string, owner: string, ttlMs: number, now = new Date()): WorkOrder {
    return this.sqlite.transaction((db) => {
      const order = this.requireOrder(db, orderId);
      if (order.leaseOwner !== owner) {
        throw new ControlPlaneError(
          "LEASE_CONFLICT",
          `Cannot renew lease on ${orderId}: held by ${order.leaseOwner ?? "nobody"}.`,
        );
      }
      if (order.status !== "ready" || order.activeRunId !== null) {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Cannot renew lease on ${orderId} in status ${order.status}.`,
        );
      }
      const existingExpiresMs = order.leaseExpiresAt
        ? Date.parse(order.leaseExpiresAt)
        : Number.NaN;
      if (Number.isNaN(existingExpiresMs) || existingExpiresMs <= now.getTime()) {
        throw new ControlPlaneError("LEASE_CONFLICT", `Cannot renew expired lease on ${orderId}.`);
      }
      const expiresAt = new Date(now.getTime() + Math.max(1_000, ttlMs)).toISOString();
      db.prepare("UPDATE work_orders SET lease_expires_at = ?, updated_at = ? WHERE id = ?").run(
        expiresAt,
        now.toISOString(),
        orderId,
      );
      return this.requireOrder(db, orderId);
    });
  }

  releaseLease(orderId: string, owner: string, now = new Date().toISOString()): WorkOrder {
    return this.sqlite.transaction((db) => {
      const order = this.requireOrder(db, orderId);
      if (order.leaseOwner && order.leaseOwner !== owner) {
        throw new ControlPlaneError(
          "LEASE_CONFLICT",
          `Cannot release lease on ${orderId}: held by ${order.leaseOwner}.`,
        );
      }
      db.prepare(
        "UPDATE work_orders SET lease_owner = NULL, lease_expires_at = NULL, updated_at = ? WHERE id = ?",
      ).run(now, orderId);
      return this.requireOrder(db, orderId);
    });
  }

  // ---------------------------------------------------------------- 执行运行（execution_runs）

  startRun(input: StartRunInput): { order: WorkOrder; run: ExecutionRun } {
    if (input.state !== undefined && !isActiveRunState(input.state)) {
      throw new ControlPlaneError(
        "VALIDATION",
        `Cannot start run with terminal state ${String(input.state)}.`,
      );
    }
    return this.sqlite.transaction((db) => {
      const order = this.requireOrder(db, input.orderId);
      const runs = this.readRuns(db, order.id);
      const gates = this.readGates(db, order.id);
      const unresolved = this.readUnresolvedDeps(db, order.id);
      const now = input.now ?? new Date().toISOString();
      const check = canCheckoutWorkOrder({
        order,
        runs: filterConsumedRuns(runs, gates),
        gates,
        unresolvedDependencies: unresolved,
        owner: input.leaseOwner,
        nowMs: Date.parse(now),
      });
      if (!check.ok) {
        throw new ControlPlaneError(
          check.reason.includes("leased") ? "LEASE_CONFLICT" : "INVALID_STATE",
          check.reason,
        );
      }
      if (input.retryOfRunId) {
        const previous = runs.find((run) => run.runId === input.retryOfRunId);
        if (!previous || isActiveRunState(previous.state)) {
          throw new ControlPlaneError(
            "INVALID_STATE",
            `retryOfRunId must reference a settled attempt of ${order.id}.`,
          );
        }
      }
      const runId = input.runId ?? newExecutionRunId();
      const runIndex = runs.reduce((max, run) => Math.max(max, run.runIndex), 0) + 1;
      const initialState = input.state ?? "dispatched";
      const run = ExecutionRunSchema.parse({
        runId,
        orderId: order.id,
        runIndex,
        retryOfRunId: input.retryOfRunId ?? null,
        adapter: input.adapter,
        serverId: input.serverId ?? order.serverId,
        hostLabel: input.hostLabel ?? "",
        workspaceId: input.workspaceId ?? order.workspaceId,
        workspaceName: input.workspaceName ?? order.workspaceName,
        agentId: input.agentId ?? null,
        placement: input.placement ?? null,
        provider: input.provider ?? "",
        thinking: input.thinking ?? null,
        state: initialState,
        stateReason: null,
        turns: 0,
        followUps: 0,
        followUpKeys: null,
        wake: null,
        pendingPermission: null,
        lastReply: null,
        misses: 0,
        offlineSince: null,
        offlineNotified: false,
        heartbeatAt: null,
        startedAt: now,
        settledAt: null,
        updatedAt: now,
      });

      db.prepare(
        `INSERT INTO execution_runs (
          run_id, order_id, run_index, retry_of_run_id, adapter,
          server_id, host_label, workspace_id, workspace_name, agent_id,
          placement_json, provider, thinking, state, state_reason,
          turns, follow_ups, follow_up_keys_json, wake_json, pending_permission_json,
          last_reply, misses, offline_since, offline_notified, heartbeat_at,
          started_at, settled_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?
        )`,
      ).run(
        run.runId,
        run.orderId,
        run.runIndex,
        run.retryOfRunId,
        run.adapter,
        run.serverId,
        run.hostLabel,
        run.workspaceId,
        run.workspaceName,
        run.agentId,
        run.placement ? JSON.stringify(run.placement) : null,
        run.provider,
        run.thinking,
        run.state,
        run.stateReason,
        run.turns,
        run.followUps,
        null,
        null,
        null,
        null,
        run.misses,
        run.offlineSince,
        0,
        run.heartbeatAt,
        run.startedAt,
        run.settledAt,
        run.updatedAt,
      );

      db.prepare(
        `UPDATE work_orders
         SET status = ?, active_run_id = ?, lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(
        initialState === "needs_input" ? "waiting_approval" : "running",
        run.runId,
        now,
        order.id,
      );

      return { order: this.requireOrder(db, order.id), run };
    });
  }

  getRun(runId: string): ExecutionRun | null {
    const row = this.sqlite.db
      .prepare("SELECT * FROM execution_runs WHERE run_id = ?")
      .get(runId) as ExecutionRunRow | undefined;
    return row ? mapRunRow(row) : null;
  }

  updateRun(runId: string, patch: UpdateRunPatch): ExecutionRun {
    return this.sqlite.transaction((db) => {
      const existingRow = db.prepare("SELECT * FROM execution_runs WHERE run_id = ?").get(runId) as
        | ExecutionRunRow
        | undefined;
      if (!existingRow) {
        throw new ControlPlaneError("NOT_FOUND", `Execution run not found: ${runId}`);
      }
      const existing = mapRunRow(existingRow);
      // updateRun 仅允许维护活跃 run 字段及活跃状态间迁移；终态必须经由 settleRun 写入。
      if (patch.state !== undefined && !isActiveRunState(patch.state)) {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Cannot set terminal run state ${patch.state} via updateRun; use settleRun instead.`,
        );
      }
      if (patch.state !== undefined && !isActiveRunState(existing.state)) {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Cannot revive settled run ${runId} (${existing.state}) via updateRun.`,
        );
      }
      const now = patch.now ?? new Date().toISOString();
      const next = ExecutionRunSchema.parse({
        ...existing,
        ...(patch.agentId !== undefined ? { agentId: patch.agentId } : {}),
        ...(patch.workspaceId !== undefined ? { workspaceId: patch.workspaceId } : {}),
        ...(patch.workspaceName !== undefined ? { workspaceName: patch.workspaceName } : {}),
        ...(patch.hostLabel !== undefined ? { hostLabel: patch.hostLabel } : {}),
        ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
        ...(patch.thinking !== undefined ? { thinking: patch.thinking } : {}),
        ...(patch.state !== undefined ? { state: patch.state } : {}),
        ...(patch.stateReason !== undefined
          ? {
              stateReason: sanitizeNullable(patch.stateReason, PROJECTION_LIMITS.runStateReason),
            }
          : {}),
        ...(patch.turns !== undefined ? { turns: patch.turns } : {}),
        ...(patch.followUps !== undefined ? { followUps: patch.followUps } : {}),
        ...(patch.followUpKeys !== undefined ? { followUpKeys: patch.followUpKeys } : {}),
        ...(patch.wake !== undefined ? { wake: patch.wake } : {}),
        ...(patch.pendingPermission !== undefined
          ? { pendingPermission: patch.pendingPermission }
          : {}),
        ...(patch.lastReply !== undefined
          ? { lastReply: sanitizeNullable(patch.lastReply, PROJECTION_LIMITS.runLastReply) }
          : {}),
        ...(patch.misses !== undefined ? { misses: patch.misses } : {}),
        ...(patch.offlineSince !== undefined ? { offlineSince: patch.offlineSince } : {}),
        ...(patch.offlineNotified !== undefined ? { offlineNotified: patch.offlineNotified } : {}),
        ...(patch.heartbeatAt !== undefined ? { heartbeatAt: patch.heartbeatAt } : {}),
        updatedAt: now,
      });

      db.prepare(
        `UPDATE execution_runs SET
          agent_id = ?, workspace_id = ?, workspace_name = ?, host_label = ?,
          provider = ?, thinking = ?, state = ?, state_reason = ?,
          turns = ?, follow_ups = ?, follow_up_keys_json = ?, wake_json = ?,
          pending_permission_json = ?, last_reply = ?, misses = ?,
          offline_since = ?, offline_notified = ?, heartbeat_at = ?, updated_at = ?
         WHERE run_id = ?`,
      ).run(
        next.agentId,
        next.workspaceId,
        next.workspaceName,
        next.hostLabel,
        next.provider,
        next.thinking,
        next.state,
        next.stateReason,
        next.turns,
        next.followUps,
        next.followUpKeys ? JSON.stringify(next.followUpKeys) : null,
        next.wake ? JSON.stringify(next.wake) : null,
        next.pendingPermission ? JSON.stringify(next.pendingPermission) : null,
        next.lastReply,
        next.misses,
        next.offlineSince,
        next.offlineNotified ? 1 : 0,
        next.heartbeatAt,
        next.updatedAt,
        runId,
      );

      const order = this.requireOrder(db, next.orderId);
      // 保护 waiting_gate、blocked、awaiting_review 与终态不被活跃 run 状态覆盖。
      if (order.activeRunId === runId && canSyncOrderFromActiveRun(order.status)) {
        const nextOrderStatus = mapActiveRunStateToOrderStatus(order.status, next.state);
        db.prepare("UPDATE work_orders SET status = ?, updated_at = ? WHERE id = ?").run(
          nextOrderStatus,
          now,
          order.id,
        );
      }
      return next;
    });
  }

  /**
   * 记录活跃 run 的心跳。延迟到达的心跳幂等忽略，
   * 且仅在订单处于可同步活跃态时才更新订单状态，避免覆盖 `waiting_gate` / `blocked`。
   */
  recordHeartbeat(runId: string, now = new Date().toISOString()): ExecutionRun {
    return this.sqlite.transaction((db) => {
      const existingRow = db.prepare("SELECT * FROM execution_runs WHERE run_id = ?").get(runId) as
        | ExecutionRunRow
        | undefined;
      if (!existingRow) {
        throw new ControlPlaneError("NOT_FOUND", `Execution run not found: ${runId}`);
      }
      const existing = mapRunRow(existingRow);
      const order = this.readOrder(db, existing.orderId);
      if (!order || order.activeRunId !== runId || !isActiveRunState(existing.state)) {
        return existing;
      }
      db.prepare(
        "UPDATE execution_runs SET state = 'running', heartbeat_at = ?, updated_at = ? WHERE run_id = ?",
      ).run(now, now, runId);
      if (canSyncOrderFromActiveRun(order.status)) {
        db.prepare("UPDATE work_orders SET status = 'running', updated_at = ? WHERE id = ?").run(
          now,
          order.id,
        );
      }
      const updatedRow = db
        .prepare("SELECT * FROM execution_runs WHERE run_id = ?")
        .get(runId) as unknown as ExecutionRunRow;
      return mapRunRow(updatedRow);
    });
  }

  settleRun(input: SettleRunInput): {
    order: WorkOrder;
    run: ExecutionRun;
    receipt: WorkReceipt | null;
    delivery: WorkDelivery | null;
    stale: boolean;
  } {
    if (!SETTLE_RUN_STATES.includes(input.state)) {
      throw new ControlPlaneError(
        "VALIDATION",
        `Cannot settle run with non-terminal state ${String(input.state)}.`,
      );
    }
    return this.sqlite.transaction((db) => {
      const existingRow = db
        .prepare("SELECT * FROM execution_runs WHERE run_id = ?")
        .get(input.runId) as ExecutionRunRow | undefined;
      if (!existingRow) {
        throw new ControlPlaneError("NOT_FOUND", `Execution run not found: ${input.runId}`);
      }
      const existing = mapRunRow(existingRow);
      const order = this.requireOrder(db, existing.orderId);
      const now = input.now ?? new Date().toISOString();

      if (order.activeRunId !== input.runId || !isActiveRunState(existing.state)) {
        return { order, run: existing, receipt: null, delivery: null, stale: true };
      }

      const sanitizedStateReason =
        input.stateReason !== undefined
          ? sanitizeNullable(input.stateReason, PROJECTION_LIMITS.runStateReason)
          : existing.stateReason;

      db.prepare(
        `UPDATE execution_runs
         SET state = ?, state_reason = ?, pending_permission_json = NULL, settled_at = ?, updated_at = ?
         WHERE run_id = ?`,
      ).run(input.state, sanitizedStateReason, now, now, input.runId);

      let receipt: WorkReceipt | null = null;
      if (input.state === "succeeded" || input.state === "failed" || input.summary !== undefined) {
        const outcome: "succeeded" | "failed" =
          input.state === "succeeded" ? "succeeded" : "failed";
        const rawSummary = input.summary ?? input.stateReason ?? `Run settled as ${input.state}.`;
        // 外部调用传入的证据一律强制降级为 self_reported 并执行脱敏，绝不信任伪造的 runtime_verified。
        const normalizedEvidence = (input.evidence ?? []).map((entry) =>
          classifyEvidence(entry, { verifiedByRuntime: false }),
        );
        const normalizedFiles = (input.files ?? [])
          .slice(0, WORK_ORDER_EVIDENCE_LIMIT)
          .map((file) => truncateText(file, PROJECTION_LIMITS.resultFile));
        receipt = WorkReceiptSchema.parse({
          id: newReceiptId(),
          orderId: order.id,
          runId: input.runId,
          outcome,
          summary: sanitizeText(rawSummary, PROJECTION_LIMITS.resultSummary),
          files: normalizedFiles,
          evidence: normalizedEvidence,
          remaining: sanitizeNullable(input.remaining, PROJECTION_LIMITS.receiptRemaining),
          reported: input.reported ?? true,
          createdAt: now,
        });
        db.prepare(
          `INSERT INTO work_receipts (
            id, order_id, run_id, outcome, summary, files_json, evidence_json, remaining, reported, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          receipt.id,
          receipt.orderId,
          receipt.runId,
          receipt.outcome,
          receipt.summary,
          JSON.stringify(receipt.files),
          JSON.stringify(receipt.evidence),
          receipt.remaining,
          receipt.reported ? 1 : 0,
          receipt.createdAt,
        );
      }

      const runs = this.readRuns(db, order.id);
      const gates = this.readGates(db, order.id);
      const nextStatus = computeOrderStatusAfterSettle(
        order,
        input.state,
        filterConsumedRuns(runs, gates),
      );

      let resultJson: string | null;
      if (receipt !== null) {
        resultJson = JSON.stringify({
          summary: receipt.summary,
          files: receipt.files,
          evidence: receipt.evidence,
        });
      } else if (order.result) {
        resultJson = JSON.stringify(order.result);
      } else {
        resultJson = null;
      }

      db.prepare(
        `UPDATE work_orders
         SET status = ?, active_run_id = NULL, result_json = ?, updated_at = ?
         WHERE id = ?`,
      ).run(nextStatus, resultJson, now, order.id);

      let delivery: WorkDelivery | null = null;
      if (input.delivery) {
        delivery = this.insertDelivery(db, {
          ...input.delivery,
          orderId: order.id,
          runId: input.runId,
          createdAt: input.delivery.createdAt ?? now,
        }).delivery;
      }

      return {
        order: this.requireOrder(db, order.id),
        run: mapRunRow(
          db
            .prepare("SELECT * FROM execution_runs WHERE run_id = ?")
            .get(input.runId) as unknown as ExecutionRunRow,
        ),
        receipt,
        delivery,
        stale: false,
      };
    });
  }

  // ---------------------------------------------------------------- 订单生命周期（accept / block / cancel）

  acceptOrder(
    orderId: string,
    input: {
      by: string;
      evidence?: readonly WorkEvidence[];
      note?: string | null;
      now?: string;
    },
  ): { order: WorkOrder; acceptance: WorkOrderAcceptance; unblockedOrderIds: string[] } {
    return this.sqlite.transaction((db) => {
      const order = this.requireOrder(db, orderId);
      // 外部新传入的证据统一归一化为 self_reported 并脱敏；已落库的回执证据保留原有验证来源。
      const sanitizedExtra = input.evidence?.map((entry) =>
        classifyEvidence(entry, { verifiedByRuntime: false }),
      );
      const sanitizedBy = truncateText(input.by, PROJECTION_LIMITS.acceptanceBy);
      const sanitizedNote = sanitizeNullable(input.note, PROJECTION_LIMITS.acceptanceNote);

      if (order.status === "accepted") {
        if (order.acceptance) {
          return { order, acceptance: order.acceptance, unblockedOrderIds: [] };
        }
        const receipts = this.readReceipts(db, orderId);
        const replayEvidence = mergeAcceptanceEvidence(receipts[0]?.evidence ?? [], sanitizedExtra);
        if (replayEvidence.length > WORK_ORDER_EVIDENCE_LIMIT) {
          throw new ControlPlaneError(
            "VALIDATION",
            `Acceptance evidence exceeds ${WORK_ORDER_EVIDENCE_LIMIT} items after merging (${replayEvidence.length}).`,
          );
        }
        const replayNow = input.now ?? new Date().toISOString();
        const parsedReplay = WorkOrderAcceptanceSchema.safeParse({
          at: replayNow,
          by: sanitizedBy,
          evidence: replayEvidence,
          note: sanitizedNote,
        });
        if (!parsedReplay.success) {
          const detail = parsedReplay.error.issues
            .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
            .join("; ");
          throw new ControlPlaneError("VALIDATION", `Invalid acceptance payload: ${detail}`);
        }
        const replayAcceptance: WorkOrderAcceptance = parsedReplay.data;
        db.prepare("UPDATE work_orders SET acceptance_json = ?, updated_at = ? WHERE id = ?").run(
          JSON.stringify(replayAcceptance),
          replayNow,
          orderId,
        );
        return {
          order: this.requireOrder(db, orderId),
          acceptance: replayAcceptance,
          unblockedOrderIds: [],
        };
      }
      if (order.status !== "awaiting_review") {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Cannot accept work order ${orderId} in status ${order.status}.`,
        );
      }
      const receipts = this.readReceipts(db, orderId);
      const latestEvidence = receipts[0]?.evidence ?? [];
      const mergedEvidence = mergeAcceptanceEvidence(latestEvidence, sanitizedExtra);
      if (mergedEvidence.length === 0) {
        throw new ControlPlaneError(
          "EVIDENCE_REQUIRED",
          `Cannot accept work order ${orderId} without verification evidence.`,
        );
      }
      if (mergedEvidence.length > WORK_ORDER_EVIDENCE_LIMIT) {
        throw new ControlPlaneError(
          "VALIDATION",
          `Acceptance evidence exceeds ${WORK_ORDER_EVIDENCE_LIMIT} items after merging (${mergedEvidence.length}).`,
        );
      }
      const now = input.now ?? new Date().toISOString();
      const parsedAcceptance = WorkOrderAcceptanceSchema.safeParse({
        at: now,
        by: sanitizedBy,
        evidence: mergedEvidence,
        note: sanitizedNote,
      });
      if (!parsedAcceptance.success) {
        const detail = parsedAcceptance.error.issues
          .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
          .join("; ");
        throw new ControlPlaneError("VALIDATION", `Invalid acceptance payload: ${detail}`);
      }
      const acceptance: WorkOrderAcceptance = parsedAcceptance.data;
      db.prepare(
        "UPDATE work_orders SET status = 'accepted', acceptance_json = ?, updated_at = ? WHERE id = ?",
      ).run(JSON.stringify(acceptance), now, orderId);

      const dependents = db
        .prepare("SELECT order_id FROM work_order_deps WHERE depends_on_order_id = ?")
        .all(orderId) as { order_id: string }[];
      const unblockedOrderIds: string[] = [];
      for (const dep of dependents) {
        const downstream = this.readOrder(db, dep.order_id);
        if (!downstream || downstream.status !== "ready") continue;
        if (this.readUnresolvedDeps(db, dep.order_id).length === 0) {
          unblockedOrderIds.push(dep.order_id);
        }
      }

      return { order: this.requireOrder(db, orderId), acceptance, unblockedOrderIds };
    });
  }

  blockOrder(orderId: string, reason: string, now = new Date().toISOString()): WorkOrder {
    return this.sqlite.transaction((db) => {
      const order = this.requireOrder(db, orderId);
      if (isTerminalWorkOrderStatus(order.status)) {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Cannot block terminal work order ${orderId} (${order.status}).`,
        );
      }
      const sanitizedReason = sanitizeText(reason, PROJECTION_LIMITS.orderBlockedReason);
      if (order.activeRunId) {
        db.prepare(
          "UPDATE execution_runs SET state = 'abandoned', state_reason = ?, settled_at = ?, updated_at = ? WHERE run_id = ?",
        ).run(sanitizedReason, now, now, order.activeRunId);
      }
      db.prepare(
        `UPDATE work_orders
         SET status = 'blocked', blocked_reason = ?, active_run_id = NULL,
             lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(sanitizedReason, now, orderId);
      db.prepare(
        `UPDATE work_gates
         SET status = 'cancelled', resolved_at = ?
         WHERE order_id = ? AND status = 'pending' AND kind = 'policy_approval'`,
      ).run(now, orderId);
      return this.requireOrder(db, orderId);
    });
  }

  unblockOrder(orderId: string, now = new Date().toISOString()): WorkOrder {
    return this.sqlite.transaction((db) => {
      const order = this.requireOrder(db, orderId);
      if (order.status !== "blocked") {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Work order ${orderId} is ${order.status}, not blocked.`,
        );
      }
      const runs = this.readRuns(db, orderId);
      const gates = this.readGates(db, orderId);
      if (filterConsumedRuns(runs, gates).length >= order.maxAttempts) {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Cannot unblock ${orderId}: all ${order.maxAttempts} attempts are used.`,
        );
      }
      const hasPendingGate = gates.some((gate) => gate.status === "pending");
      if (hasPendingGate) {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Cannot unblock ${orderId}: a gate is still pending.`,
        );
      }
      db.prepare(
        "UPDATE work_orders SET status = 'ready', blocked_reason = NULL, updated_at = ? WHERE id = ?",
      ).run(now, orderId);
      return this.requireOrder(db, orderId);
    });
  }

  cancelOrder(orderId: string, reason?: string, now = new Date().toISOString()): WorkOrder {
    return this.sqlite.transaction((db) => {
      const order = this.requireOrder(db, orderId);
      if (isTerminalWorkOrderStatus(order.status)) {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Cannot cancel terminal work order ${orderId} (${order.status}).`,
        );
      }
      if (order.activeRunId) {
        db.prepare(
          "UPDATE execution_runs SET state = 'stopped', state_reason = ?, settled_at = ?, updated_at = ? WHERE run_id = ?",
        ).run(
          sanitizeNullable(reason, PROJECTION_LIMITS.runStateReason) ?? "Cancelled",
          now,
          now,
          order.activeRunId,
        );
      }
      db.prepare(
        "UPDATE work_gates SET status = 'cancelled', resolved_at = ? WHERE order_id = ? AND status = 'pending'",
      ).run(now, orderId);
      db.prepare(
        `UPDATE work_orders
         SET status = 'cancelled', blocked_reason = NULL, active_run_id = NULL,
             lease_owner = NULL, lease_expires_at = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(now, orderId);
      return this.requireOrder(db, orderId);
    });
  }

  // ---------------------------------------------------------------- 门禁（work_gates）

  getGate(gateId: string): WorkGate | null {
    const row = this.sqlite.db.prepare("SELECT * FROM work_gates WHERE gate_id = ?").get(gateId) as
      | GateRow
      | undefined;
    return row ? mapGateRow(row) : null;
  }

  createGate(input: CreateGateInput): {
    order: WorkOrder;
    gate: WorkGate;
    delivery: WorkDelivery | null;
  } {
    return this.sqlite.transaction((db) => this.createGateInTx(db, input));
  }

  resolveGate(input: ResolveGateInput): {
    order: WorkOrder;
    gate: WorkGate;
    delivery: WorkDelivery | null;
    alreadyResolved: boolean;
  } {
    return this.sqlite.transaction((db) => this.resolveGateInTx(db, input));
  }

  listPendingGates(orderId?: string): WorkGate[] {
    const rows = orderId
      ? (this.sqlite.db
          .prepare(
            "SELECT * FROM work_gates WHERE status = 'pending' AND order_id = ? ORDER BY created_at ASC",
          )
          .all(orderId) as unknown as GateRow[])
      : (this.sqlite.db
          .prepare("SELECT * FROM work_gates WHERE status = 'pending' ORDER BY created_at DESC")
          .all() as unknown as GateRow[]);
    return rows.map(mapGateRow);
  }

  // ---------------------------------------------------------------- 投递（work_deliveries）

  private insertDelivery(
    db: DatabaseSync,
    input: EnqueueDeliveryInput,
  ): { delivery: WorkDelivery; duplicate: boolean } {
    const existingRow = db
      .prepare("SELECT * FROM work_deliveries WHERE delivery_key = ?")
      .get(input.deliveryKey) as DeliveryRow | undefined;
    if (existingRow) {
      return { delivery: mapDeliveryRow(existingRow), duplicate: true };
    }
    const delivery = WorkDeliverySchema.parse({
      deliveryId: input.deliveryId ?? newDeliveryId(),
      deliveryKey: input.deliveryKey,
      channel: input.channel,
      kind: input.kind,
      orderId: input.orderId ?? null,
      runId: input.runId ?? null,
      targetBotId: input.targetBotId ?? null,
      targetChatId: input.targetChatId ?? null,
      messageId: input.messageId ?? null,
      subject: sanitizeText(input.subject, PROJECTION_LIMITS.deliverySubject),
      body: sanitizeText(input.body, PROJECTION_LIMITS.deliveryBody),
      sentAt: input.sentAt ?? null,
      orphaned: input.orphaned ?? false,
      ackedAt: input.ackedAt ?? null,
      createdAt: input.createdAt ?? new Date().toISOString(),
    });
    db.prepare(
      `INSERT INTO work_deliveries (
        delivery_id, delivery_key, channel, kind, order_id, run_id,
        target_bot_id, target_chat_id, message_id, subject, body,
        sent_at, orphaned, acked_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      delivery.deliveryId,
      delivery.deliveryKey,
      delivery.channel,
      delivery.kind,
      delivery.orderId,
      delivery.runId,
      delivery.targetBotId,
      delivery.targetChatId,
      delivery.messageId,
      delivery.subject,
      delivery.body,
      delivery.sentAt,
      delivery.orphaned ? 1 : 0,
      delivery.ackedAt,
      delivery.createdAt,
    );
    return { delivery, duplicate: false };
  }

  enqueueDelivery(input: EnqueueDeliveryInput): { delivery: WorkDelivery; duplicate: boolean } {
    return this.sqlite.transaction((db) => this.insertDelivery(db, input));
  }

  listDeliveries(
    filter: {
      channel?: WorkDeliveryChannel;
      unackedOnly?: boolean;
      unsentOnly?: boolean;
      kinds?: readonly string[];
      orderId?: string;
    } = {},
  ): WorkDelivery[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter.channel) {
      clauses.push("channel = ?");
      params.push(filter.channel);
    }
    if (filter.unackedOnly) {
      clauses.push("acked_at IS NULL");
    }
    if (filter.unsentOnly) {
      clauses.push("sent_at IS NULL AND orphaned = 0");
    }
    if (filter.orderId) {
      clauses.push("order_id = ?");
      params.push(filter.orderId);
    }
    if (filter.kinds && filter.kinds.length > 0) {
      clauses.push(`kind IN (${filter.kinds.map(() => "?").join(", ")})`);
      params.push(...filter.kinds);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.sqlite.db
      .prepare(`SELECT * FROM work_deliveries ${where} ORDER BY created_at ASC`)
      .all(...params) as unknown as DeliveryRow[];
    return rows.map(mapDeliveryRow);
  }

  ackDeliveries(deliveryIds: readonly string[], now = new Date().toISOString()): number {
    if (deliveryIds.length === 0) return 0;
    return this.sqlite.transaction((db) => {
      const stmt = db.prepare(
        "UPDATE work_deliveries SET acked_at = ? WHERE delivery_id = ? AND acked_at IS NULL",
      );
      let count = 0;
      for (const id of deliveryIds) {
        count += Number(stmt.run(now, id).changes);
      }
      return count;
    });
  }

  markDeliverySent(deliveryId: string, now = new Date().toISOString()): void {
    this.sqlite.transaction((db) => {
      db.prepare("UPDATE work_deliveries SET sent_at = ?, orphaned = 0 WHERE delivery_id = ?").run(
        now,
        deliveryId,
      );
    });
  }

  markDeliveryOrphaned(deliveryId: string): void {
    this.sqlite.transaction((db) => {
      db.prepare("UPDATE work_deliveries SET orphaned = 1 WHERE delivery_id = ?").run(deliveryId);
    });
  }

  // ---------------------------------------------------------------- 统一投影持久化（runtime 与 legacy 共用）

  /**
   * 为投影写入解决唯一键冲突：
   * 若 `request_key_hash` 或 `(legacy_source, legacy_id)` 已被另一条订单占用，则剥离冲突列，
   * 确保批量投影不会因次要索引碰撞而整批中止。
   */
  private resolveProjectionKeys(
    db: DatabaseSync,
    orderId: string,
    requestKeyHash: string | null,
    legacySource: string,
    legacyId: string,
  ): { requestKeyHash: string | null; legacySource: string | null; legacyId: string | null } {
    const resolvedRequestKey =
      requestKeyHash !== null &&
      db
        .prepare("SELECT id FROM work_orders WHERE request_key_hash = ? AND id <> ?")
        .get(requestKeyHash, orderId) === undefined
        ? requestKeyHash
        : null;
    const legacyConflict =
      db
        .prepare("SELECT id FROM work_orders WHERE legacy_source = ? AND legacy_id = ? AND id <> ?")
        .get(legacySource, legacyId, orderId) !== undefined;
    return {
      requestKeyHash: resolvedRequestKey,
      legacySource: legacyConflict ? null : legacySource,
      legacyId: legacyConflict ? null : legacyId,
    };
  }

  /**
   * 写入/更新远端派发对应的子表（run、receipt、notices）。
   * 终态运行记录全字段受保护，已确认的 delivery `acked_at` 绝不会被覆盖回 `NULL`。
   */
  private upsertDispatchChildrenInTx(db: DatabaseSync, projected: ProjectedDispatch): void {
    db.prepare(
      `INSERT INTO execution_runs (
        run_id, order_id, run_index, retry_of_run_id, adapter,
        server_id, host_label, workspace_id, workspace_name, agent_id,
        placement_json, provider, thinking, state, state_reason,
        turns, follow_ups, follow_up_keys_json, wake_json, pending_permission_json,
        last_reply, misses, offline_since, offline_notified, heartbeat_at,
        started_at, settled_at, updated_at
      ) VALUES (
        ?, ?, 1, NULL, 'paseo_remote',
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, NULL,
        ?, ?, ?
      )
      ON CONFLICT(run_id) DO UPDATE SET
        host_label = excluded.host_label,
        workspace_id = excluded.workspace_id,
        workspace_name = excluded.workspace_name,
        agent_id = excluded.agent_id,
        provider = excluded.provider,
        thinking = excluded.thinking,
        state = excluded.state,
        state_reason = excluded.state_reason,
        turns = excluded.turns,
        follow_ups = excluded.follow_ups,
        follow_up_keys_json = excluded.follow_up_keys_json,
        wake_json = excluded.wake_json,
        pending_permission_json = excluded.pending_permission_json,
        last_reply = excluded.last_reply,
        misses = excluded.misses,
        offline_since = excluded.offline_since,
        offline_notified = excluded.offline_notified,
        settled_at = excluded.settled_at,
        updated_at = excluded.updated_at
      WHERE execution_runs.state NOT IN (
        'succeeded', 'failed', 'timed_out', 'interrupted', 'stopped', 'lost', 'abandoned'
      )
        AND (SELECT status FROM work_orders WHERE id = execution_runs.order_id)
            NOT IN ('accepted', 'failed', 'cancelled', 'blocked', 'waiting_gate')`,
    ).run(
      projected.runId,
      projected.id,
      projected.serverId,
      projected.run.hostLabel,
      projected.run.workspaceId,
      projected.run.workspaceName,
      projected.run.agentId,
      projected.run.placementJson,
      projected.run.provider,
      projected.run.thinking,
      projected.run.state,
      projected.run.stateReason,
      projected.run.turns,
      projected.run.followUps,
      projected.run.followUpKeysJson,
      projected.run.wakeJson,
      projected.run.pendingPermissionJson,
      projected.run.lastReply,
      projected.run.misses,
      projected.run.offlineSince,
      projected.run.offlineNotified ? 1 : 0,
      projected.run.startedAt,
      projected.run.settledAt,
      projected.run.updatedAt,
    );

    if (projected.receipt) {
      db.prepare(
        `INSERT INTO work_receipts (
          id, order_id, run_id, outcome, summary, files_json, evidence_json, remaining, reported, created_at
        ) VALUES (?, ?, ?, ?, ?, '[]', ?, NULL, 1, ?)
        ON CONFLICT(id) DO UPDATE SET
          outcome = excluded.outcome,
          summary = excluded.summary,
          evidence_json = excluded.evidence_json`,
      ).run(
        projected.receipt.id,
        projected.id,
        projected.runId,
        projected.receipt.outcome,
        projected.receipt.summary,
        projected.receipt.evidenceJson,
        projected.receipt.createdAt,
      );
    }

    const upsertDeliveryStmt = db.prepare(
      `INSERT INTO work_deliveries (
        delivery_id, delivery_key, channel, kind, order_id, run_id,
        target_bot_id, target_chat_id, message_id, subject, body,
        sent_at, orphaned, acked_at, created_at
      ) VALUES (?, ?, 'origin_chat_report', 'dispatch_report', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(delivery_id) DO UPDATE SET
        delivery_key = excluded.delivery_key,
        sent_at = COALESCE(work_deliveries.sent_at, excluded.sent_at),
        orphaned = CASE
          WHEN work_deliveries.acked_at IS NOT NULL OR work_deliveries.sent_at IS NOT NULL THEN 0
          ELSE excluded.orphaned
        END,
        acked_at = COALESCE(work_deliveries.acked_at, excluded.acked_at)
      ON CONFLICT(delivery_key) DO UPDATE SET
        sent_at = COALESCE(work_deliveries.sent_at, excluded.sent_at),
        orphaned = CASE
          WHEN work_deliveries.acked_at IS NOT NULL OR work_deliveries.sent_at IS NOT NULL THEN 0
          ELSE excluded.orphaned
        END,
        acked_at = COALESCE(work_deliveries.acked_at, excluded.acked_at)`,
    );

    for (const notice of projected.notices) {
      upsertDeliveryStmt.run(
        notice.deliveryId,
        notice.deliveryKey,
        projected.id,
        projected.runId,
        projected.targetBotId,
        projected.chatId,
        notice.messageId,
        notice.subject,
        notice.text,
        notice.sent ? notice.at : null,
        notice.orphaned ? 1 : 0,
        notice.sent ? notice.at : null,
        notice.at,
      );
    }
  }

  /** 将已归一化的远端派发批量实时投影到 SQLite（每条独立 SAVEPOINT 容错）。 */
  projectRemoteDispatches(items: readonly ProjectedDispatch[]): void {
    if (this.closed || items.length === 0) return;
    this.sqlite.transaction((db) => {
      const upsertOrderStmt = db.prepare(
        `INSERT INTO work_orders (
          id, kind, goal_id, parent_order_id, objective, context, requester_json,
          target_kind, target_bot_id, link_id, server_id, project_name, env,
          workspace_id, workspace_name, purpose, request_key_hash, content_digest,
          status, blocked_reason, max_attempts, active_run_id, lease_owner, lease_expires_at,
          result_json, acceptance_json, legacy_source, legacy_id, created_at, updated_at
        ) VALUES (
          ?, 'dispatch', NULL, NULL, ?, ?, ?,
          'remote_agent', ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, NULL, 1, ?, NULL, NULL,
          ?, NULL, ?, ?, ?, ?
        )
        ON CONFLICT(id) DO UPDATE SET
          objective = excluded.objective,
          context = excluded.context,
          server_id = excluded.server_id,
          project_name = excluded.project_name,
          env = excluded.env,
          workspace_id = excluded.workspace_id,
          workspace_name = excluded.workspace_name,
          content_digest = excluded.content_digest,
          status = CASE
            WHEN work_orders.status IN ('blocked', 'waiting_gate') THEN work_orders.status
            ELSE excluded.status
          END,
          blocked_reason = CASE
            WHEN work_orders.status IN ('blocked', 'waiting_gate') THEN work_orders.blocked_reason
            ELSE excluded.blocked_reason
          END,
          active_run_id = CASE
            WHEN work_orders.status IN ('blocked', 'waiting_gate') THEN work_orders.active_run_id
            ELSE excluded.active_run_id
          END,
          result_json = CASE
            WHEN work_orders.status IN ('blocked', 'waiting_gate') THEN work_orders.result_json
            ELSE excluded.result_json
          END,
          updated_at = CASE
            WHEN work_orders.status IN ('blocked', 'waiting_gate') THEN work_orders.updated_at
            ELSE excluded.updated_at
          END
        WHERE work_orders.status NOT IN ('accepted', 'failed', 'cancelled')`,
      );

      for (const projected of items) {
        db.exec("SAVEPOINT project_dispatch_row");
        try {
          const keys = this.resolveProjectionKeys(
            db,
            projected.id,
            projected.requestKeyHash,
            "projects/dispatches.json",
            projected.id,
          );
          upsertOrderStmt.run(
            projected.id,
            projected.objective,
            projected.context,
            JSON.stringify(projected.requester),
            projected.targetBotId,
            projected.linkId,
            projected.serverId,
            projected.projectName,
            projected.env,
            projected.workspaceId,
            projected.workspaceName,
            projected.purpose,
            keys.requestKeyHash,
            projected.contentDigest,
            projected.status,
            projected.activeRunId,
            projected.result ? JSON.stringify(projected.result) : null,
            keys.legacySource,
            keys.legacyId,
            projected.createdAt,
            projected.updatedAt,
          );
          this.upsertDispatchChildrenInTx(db, projected);
          db.exec("RELEASE SAVEPOINT project_dispatch_row");
        } catch (error) {
          db.exec("ROLLBACK TO SAVEPOINT project_dispatch_row");
          db.exec("RELEASE SAVEPOINT project_dispatch_row");
          console.error(`toolkit-bots: skipped projecting remote dispatch ${projected.id}`, error);
        }
      }
    });
  }

  /**
   * 同步单个订单的 `work_order_deps` 依赖边。
   * 仅插入已在 `work_orders` 中存在且不会引入 DAG 环的前置依赖，返回尚未落库的父订单 ID。
   */
  private syncLocalTaskDepsInTx(
    db: DatabaseSync,
    orderId: string,
    dependsOn: readonly string[],
    replaceExisting: boolean,
  ): string[] {
    const uniqueDeps = [...new Set(dependsOn.filter((depId) => depId !== orderId))];
    if (replaceExisting) {
      if (uniqueDeps.length === 0) {
        db.prepare("DELETE FROM work_order_deps WHERE order_id = ?").run(orderId);
        return [];
      }
      const placeholders = uniqueDeps.map(() => "?").join(", ");
      db.prepare(
        `DELETE FROM work_order_deps WHERE order_id = ? AND depends_on_order_id NOT IN (${placeholders})`,
      ).run(orderId, ...uniqueDeps);
    }

    const orderExistsStmt = db.prepare("SELECT 1 AS present FROM work_orders WHERE id = ?");
    const insertDepStmt = db.prepare(
      "INSERT OR IGNORE INTO work_order_deps (order_id, depends_on_order_id) VALUES (?, ?)",
    );
    const missingDepIds: string[] = [];
    for (const depId of uniqueDeps) {
      if (orderExistsStmt.get(depId) === undefined) {
        missingDepIds.push(depId);
        continue;
      }
      if (this.hasCycle(db, orderId, [depId])) continue;
      insertDepStmt.run(orderId, depId);
    }
    return missingDepIds;
  }

  /** 写入/更新本地任务的运行、门禁与回执子表。 */
  private upsertLocalTaskChildrenInTx(db: DatabaseSync, projected: ProjectedLocalTask): void {
    const upsertRunStmt = db.prepare(
      `INSERT INTO execution_runs (
        run_id, order_id, run_index, retry_of_run_id, adapter,
        server_id, host_label, workspace_id, workspace_name, agent_id,
        placement_json, provider, thinking, state, state_reason,
        turns, follow_ups, follow_up_keys_json, wake_json, pending_permission_json,
        last_reply, misses, offline_since, offline_notified, heartbeat_at,
        started_at, settled_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, 'local_bot',
        NULL, '', NULL, '', ?,
        ?, '', NULL, ?, NULL,
        0, 0, NULL, NULL, NULL,
        NULL, 0, NULL, 0, ?,
        ?, ?, ?
      )
      ON CONFLICT(run_id) DO UPDATE SET
        state = excluded.state,
        heartbeat_at = excluded.heartbeat_at,
        settled_at = excluded.settled_at,
        updated_at = excluded.updated_at
      WHERE execution_runs.state NOT IN (
        'succeeded', 'failed', 'timed_out', 'interrupted', 'stopped', 'lost', 'abandoned'
      )
        AND (SELECT status FROM work_orders WHERE id = execution_runs.order_id)
            NOT IN ('accepted', 'failed', 'cancelled', 'blocked', 'waiting_gate')`,
    );
    const runExistsStmt = db.prepare("SELECT 1 AS present FROM execution_runs WHERE run_id = ?");
    for (const run of projected.runs) {
      const retryOf =
        run.retryOfRunId && runExistsStmt.get(run.retryOfRunId) !== undefined
          ? run.retryOfRunId
          : null;
      upsertRunStmt.run(
        run.runId,
        projected.id,
        run.runIndex,
        retryOf,
        run.agentId,
        run.placementJson,
        run.state,
        run.heartbeatAt,
        run.startedAt,
        run.settledAt,
        run.updatedAt,
      );
    }

    const upsertGateStmt = db.prepare(
      `INSERT INTO work_gates (
        gate_id, order_id, run_id, kind, question, options_json, policy_snapshot_json,
        status, interaction_id, chat_id, resolution_json, created_at, resolved_at
      ) VALUES (?, ?, NULL, 'worker_question', ?, ?, NULL, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(gate_id) DO UPDATE SET
        status = excluded.status,
        resolution_json = excluded.resolution_json,
        resolved_at = excluded.resolved_at`,
    );
    for (const gate of projected.gates) {
      upsertGateStmt.run(
        gate.gateId,
        projected.id,
        gate.question,
        gate.optionsJson,
        gate.status,
        gate.interactionId,
        gate.chatId,
        gate.resolutionJson,
        gate.createdAt,
        gate.resolvedAt,
      );
    }

    const upsertReceiptStmt = db.prepare(
      `INSERT INTO work_receipts (
        id, order_id, run_id, outcome, summary, files_json, evidence_json, remaining, reported, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        outcome = excluded.outcome,
        summary = excluded.summary,
        files_json = excluded.files_json,
        evidence_json = excluded.evidence_json,
        remaining = excluded.remaining,
        reported = excluded.reported`,
    );
    for (const receipt of projected.receipts) {
      if (runExistsStmt.get(receipt.runId) === undefined) continue;
      upsertReceiptStmt.run(
        receipt.id,
        projected.id,
        receipt.runId,
        receipt.outcome,
        receipt.summary,
        receipt.filesJson,
        receipt.evidenceJson,
        receipt.remaining,
        receipt.reported ? 1 : 0,
        receipt.createdAt,
      );
    }
  }

  /** 将已归一化的本地任务及其依赖边和子表实时投影到 SQLite。 */
  projectLocalTask(projected: ProjectedLocalTask): { missingDepIds: string[] } {
    if (this.closed) return { missingDepIds: [] };
    return this.sqlite.transaction((db) => {
      const keys = this.resolveProjectionKeys(
        db,
        projected.id,
        projected.requestKeyHash,
        "tasks.json",
        projected.id,
      );
      db.prepare(
        `INSERT INTO work_orders (
          id, kind, goal_id, parent_order_id, objective, context, requester_json,
          target_kind, target_bot_id, link_id, server_id, project_name, env,
          workspace_id, workspace_name, purpose, request_key_hash, content_digest,
          status, blocked_reason, max_attempts, active_run_id, lease_owner, lease_expires_at,
          result_json, acceptance_json, legacy_source, legacy_id, created_at, updated_at
        ) VALUES (
          ?, 'orchestrated', NULL, NULL, ?, ?, ?,
          'local_bot', ?, NULL, NULL, '', '',
          NULL, '', 'task', ?, ?,
          ?, ?, ?, ?, NULL, NULL,
          ?, ?, ?, ?, ?, ?
        )
        ON CONFLICT(id) DO UPDATE SET
          objective = excluded.objective,
          context = excluded.context,
          content_digest = excluded.content_digest,
          status = CASE
            WHEN work_orders.status = 'blocked' AND excluded.status NOT IN ('ready', 'cancelled')
              THEN work_orders.status
            ELSE excluded.status
          END,
          blocked_reason = CASE
            WHEN work_orders.status = 'blocked' AND excluded.status NOT IN ('ready', 'cancelled')
              THEN work_orders.blocked_reason
            ELSE excluded.blocked_reason
          END,
          active_run_id = CASE
            WHEN work_orders.status = 'blocked' AND excluded.status NOT IN ('ready', 'cancelled')
              THEN work_orders.active_run_id
            ELSE excluded.active_run_id
          END,
          result_json = CASE
            WHEN work_orders.status = 'blocked' AND excluded.status NOT IN ('ready', 'cancelled')
              THEN work_orders.result_json
            ELSE excluded.result_json
          END,
          acceptance_json = COALESCE(work_orders.acceptance_json, excluded.acceptance_json),
          updated_at = CASE
            WHEN work_orders.status = 'blocked' AND excluded.status NOT IN ('ready', 'cancelled')
              THEN work_orders.updated_at
            ELSE excluded.updated_at
          END
        WHERE work_orders.status NOT IN ('accepted', 'failed', 'cancelled')`,
      ).run(
        projected.id,
        projected.objective,
        projected.context,
        JSON.stringify(projected.requester),
        projected.targetBotId,
        keys.requestKeyHash,
        projected.contentDigest,
        projected.status,
        projected.blockedReason,
        projected.maxAttempts,
        projected.activeRunId,
        projected.result ? JSON.stringify(projected.result) : null,
        projected.acceptance ? JSON.stringify(projected.acceptance) : null,
        keys.legacySource,
        keys.legacyId,
        projected.createdAt,
        projected.updatedAt,
      );

      this.upsertLocalTaskChildrenInTx(db, projected);
      const missingDepIds = this.syncLocalTaskDepsInTx(db, projected.id, projected.dependsOn, true);
      return { missingDepIds };
    });
  }

  /** 为延迟到达的父订单补建 `work_order_deps` 依赖边（自动过滤不存在或成环边）。 */
  syncOrderDeps(orderId: string, depIds: readonly string[]): string[] {
    if (this.closed || depIds.length === 0) return [];
    return this.sqlite.transaction((db) => {
      if (!this.readOrder(db, orderId)) return [];
      const orderExistsStmt = db.prepare("SELECT 1 AS present FROM work_orders WHERE id = ?");
      const insertDepStmt = db.prepare(
        "INSERT OR IGNORE INTO work_order_deps (order_id, depends_on_order_id) VALUES (?, ?)",
      );
      const inserted: string[] = [];
      for (const depId of depIds) {
        if (depId === orderId) continue;
        if (orderExistsStmt.get(depId) === undefined) continue;
        if (this.hasCycle(db, orderId, [depId])) continue;
        if (Number(insertDepStmt.run(orderId, depId).changes) > 0) {
          inserted.push(depId);
        }
      }
      return inserted;
    });
  }

  /** 写入/更新委派对应的 `execution_runs` 行（终态受保护）。 */
  private upsertDelegationRunInTx(db: DatabaseSync, projected: ProjectedDelegation): void {
    db.prepare(
      `INSERT INTO execution_runs (
        run_id, order_id, run_index, retry_of_run_id, adapter,
        server_id, host_label, workspace_id, workspace_name, agent_id,
        placement_json, provider, thinking, state, state_reason,
        turns, follow_ups, follow_up_keys_json, wake_json, pending_permission_json,
        last_reply, misses, offline_since, offline_notified, heartbeat_at,
        started_at, settled_at, updated_at
      ) VALUES (
        ?, ?, 1, NULL, 'local_bot',
        NULL, '', NULL, '', ?,
        ?, '', NULL, ?, NULL,
        0, 0, NULL, NULL, NULL,
        NULL, 0, NULL, 0, NULL,
        ?, ?, ?
      )
      ON CONFLICT(run_id) DO UPDATE SET
        agent_id = excluded.agent_id,
        state = excluded.state,
        settled_at = excluded.settled_at,
        updated_at = excluded.updated_at
      WHERE execution_runs.state NOT IN (
        'succeeded', 'failed', 'timed_out', 'interrupted', 'stopped', 'lost', 'abandoned'
      )
        AND (SELECT status FROM work_orders WHERE id = execution_runs.order_id)
            NOT IN ('accepted', 'failed', 'cancelled', 'blocked', 'waiting_gate')`,
    ).run(
      projected.runId,
      projected.id,
      projected.agentId,
      JSON.stringify({ kind: "bot-home" }),
      projected.runState,
      projected.at,
      projected.settledAt,
      projected.at,
    );
  }

  /** 将已归一化的 Bot 委派记录实时投影到 SQLite。 */
  projectDelegations(items: readonly ProjectedDelegation[]): void {
    if (this.closed || items.length === 0) return;
    this.sqlite.transaction((db) => {
      const upsertOrderStmt = db.prepare(
        `INSERT INTO work_orders (
          id, kind, goal_id, parent_order_id, objective, context, requester_json,
          target_kind, target_bot_id, link_id, server_id, project_name, env,
          workspace_id, workspace_name, purpose, request_key_hash, content_digest,
          status, blocked_reason, max_attempts, active_run_id, lease_owner, lease_expires_at,
          result_json, acceptance_json, legacy_source, legacy_id, created_at, updated_at
        ) VALUES (
          ?, 'handoff', NULL, NULL, ?, '', ?,
          'local_bot', ?, NULL, NULL, '', '',
          NULL, '', 'task', ?, ?,
          ?, NULL, 1, ?, NULL, NULL,
          NULL, NULL, ?, ?, ?, ?
        )
        ON CONFLICT(id) DO UPDATE SET
          objective = excluded.objective,
          content_digest = excluded.content_digest,
          status = CASE
            WHEN work_orders.status IN ('blocked', 'waiting_gate') THEN work_orders.status
            ELSE excluded.status
          END,
          active_run_id = CASE
            WHEN work_orders.status IN ('blocked', 'waiting_gate') THEN work_orders.active_run_id
            ELSE excluded.active_run_id
          END,
          updated_at = CASE
            WHEN work_orders.status IN ('blocked', 'waiting_gate') THEN work_orders.updated_at
            ELSE excluded.updated_at
          END
        WHERE work_orders.status NOT IN ('accepted', 'failed', 'cancelled')`,
      );

      for (const projected of items) {
        db.exec("SAVEPOINT project_delegation_row");
        try {
          const keys = this.resolveProjectionKeys(
            db,
            projected.id,
            projected.key,
            "delegations.json",
            projected.key,
          );
          upsertOrderStmt.run(
            projected.id,
            projected.objective,
            JSON.stringify(projected.requester),
            projected.targetBotId,
            keys.requestKeyHash,
            projected.contentDigest,
            projected.status,
            projected.activeRunId,
            keys.legacySource,
            keys.legacyId,
            projected.at,
            projected.at,
          );
          this.upsertDelegationRunInTx(db, projected);
          db.exec("RELEASE SAVEPOINT project_delegation_row");
        } catch (error) {
          db.exec("ROLLBACK TO SAVEPOINT project_delegation_row");
          db.exec("RELEASE SAVEPOINT project_delegation_row");
          console.error(`toolkit-bots: skipped projecting delegation ${projected.id}`, error);
        }
      }
    });
  }

  /**
   * 在单事务内原子执行旧版 JSON 账本导入：
   * - 与实时投影共用统一投影结果，通过 `INSERT OR IGNORE` 保留既有主记录；
   * - 当同 ID 主记录已存在时幂等补齐子表与依赖边，不再往 `conflicts` 写入误导性冲突；
   * - 只有主记录被其他订单的唯一键占用时才记录 `conflicts` 并跳过该记录子表。
   */
  importLegacyControlPlane(input: LegacyImportInput): LegacyImportOutcome {
    const counts = emptyLegacyCounts(input.initialSkippedInvalidRows);
    const conflicts: LegacyImportConflict[] = [];

    const alreadyDone = this.sqlite.transaction((db) => {
      const existingMeta = db
        .prepare("SELECT value FROM control_plane_meta WHERE key = ?")
        .get(input.metaKey) as { value: string } | undefined;
      if (existingMeta) return true;

      const insertOrderStmt = db.prepare(
        `INSERT OR IGNORE INTO work_orders (
          id, kind, goal_id, parent_order_id, objective, context, requester_json,
          target_kind, target_bot_id, link_id, server_id, project_name, env,
          workspace_id, workspace_name, purpose, request_key_hash, content_digest,
          status, blocked_reason, max_attempts, active_run_id, lease_owner, lease_expires_at,
          result_json, acceptance_json, legacy_source, legacy_id, created_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?
        )`,
      );

      const insertOrder = (order: WorkOrder): number =>
        Number(
          insertOrderStmt.run(
            order.id,
            order.kind,
            order.goalId,
            order.parentOrderId,
            order.objective,
            order.context,
            JSON.stringify(order.requester),
            order.targetKind,
            order.targetBotId,
            order.linkId,
            order.serverId,
            order.projectName,
            order.env,
            order.workspaceId,
            order.workspaceName,
            order.purpose,
            order.requestKeyHash,
            order.contentDigest,
            order.status,
            order.blockedReason,
            order.maxAttempts,
            order.activeRunId,
            order.leaseOwner,
            order.leaseExpiresAt,
            order.result ? JSON.stringify(order.result) : null,
            order.acceptance ? JSON.stringify(order.acceptance) : null,
            order.legacySource,
            order.legacyId,
            order.createdAt,
            order.updatedAt,
          ).changes,
        );

      const validateOrder = (candidate: unknown, id: string): WorkOrder | null => {
        const parsed = WorkOrderSchema.safeParse(candidate);
        if (parsed.success) return parsed.data;
        counts.skippedInvalidRows += 1;
        const first = parsed.error.issues[0];
        const detail = first
          ? `${first.path.join(".") || "(root)"}: ${first.message}`
          : "invalid row";
        conflicts.push({
          entity: "work_order",
          id,
          reason: `failed target schema validation (${detail})`,
        });
        return null;
      };

      const insertRunStmt = db.prepare(
        `INSERT OR IGNORE INTO execution_runs (
          run_id, order_id, run_index, retry_of_run_id, adapter,
          server_id, host_label, workspace_id, workspace_name, agent_id,
          placement_json, provider, thinking, state, state_reason,
          turns, follow_ups, follow_up_keys_json, wake_json, pending_permission_json,
          last_reply, misses, offline_since, offline_notified, heartbeat_at,
          started_at, settled_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?
        )`,
      );

      const insertReceiptStmt = db.prepare(
        `INSERT OR IGNORE INTO work_receipts (
          id, order_id, run_id, outcome, summary, files_json, evidence_json, remaining, reported, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      const insertGateStmt = db.prepare(
        `INSERT OR IGNORE INTO work_gates (
          gate_id, order_id, run_id, kind, question, options_json, policy_snapshot_json,
          status, interaction_id, chat_id, resolution_json, created_at, resolved_at
        ) VALUES (?, ?, NULL, 'worker_question', ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      );

      const insertDeliveryStmt = db.prepare(
        `INSERT OR IGNORE INTO work_deliveries (
          delivery_id, delivery_key, channel, kind, order_id, run_id,
          target_bot_id, target_chat_id, message_id, subject, body,
          sent_at, orphaned, acked_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      const upsertDispatchDeliveryStmt = db.prepare(
        `INSERT INTO work_deliveries (
          delivery_id, delivery_key, channel, kind, order_id, run_id,
          target_bot_id, target_chat_id, message_id, subject, body,
          sent_at, orphaned, acked_at, created_at
        ) VALUES (?, ?, 'origin_chat_report', 'dispatch_report', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(delivery_id) DO UPDATE SET
          delivery_key = excluded.delivery_key,
          sent_at = COALESCE(work_deliveries.sent_at, excluded.sent_at),
          orphaned = CASE
            WHEN work_deliveries.acked_at IS NOT NULL OR work_deliveries.sent_at IS NOT NULL THEN 0
            ELSE excluded.orphaned
          END,
          acked_at = COALESCE(work_deliveries.acked_at, excluded.acked_at)`,
      );

      const insertDepStmt = db.prepare(
        "INSERT OR IGNORE INTO work_order_deps (order_id, depends_on_order_id) VALUES (?, ?)",
      );

      const deliveryExistsStmt = db.prepare(
        "SELECT 1 AS present FROM work_deliveries WHERE delivery_id = ?",
      );
      const orderExistsStmt = db.prepare("SELECT 1 AS present FROM work_orders WHERE id = ?");
      const runOrderStmt = db.prepare("SELECT order_id FROM execution_runs WHERE run_id = ?");

      const knownOrderIds = new Set<string>();
      const knownRunIds = new Set<string>();
      const orderExists = (id: string): boolean => orderExistsStmt.get(id) !== undefined;
      const runOrderId = (runId: string): string | null => {
        const row = runOrderStmt.get(runId) as { order_id: string } | undefined;
        return row ? row.order_id : null;
      };
      const orderAvailable = (id: string): boolean => knownOrderIds.has(id) || orderExists(id);
      const runAvailable = (runId: string): boolean =>
        knownRunIds.has(runId) || runOrderId(runId) !== null;

      // 1) tasks.json -> 工作订单、运行、门禁、依赖与回执
      const importedTasks: ProjectedLocalTask[] = [];
      for (const task of input.tasks) {
        const order = validateOrder(
          {
            id: task.id,
            kind: "orchestrated",
            goalId: null,
            parentOrderId: null,
            objective: task.objective,
            context: task.context,
            requester: task.requester,
            targetKind: "local_bot",
            targetBotId: task.targetBotId,
            linkId: null,
            serverId: null,
            projectName: "",
            env: "",
            workspaceId: null,
            workspaceName: "",
            purpose: "task",
            requestKeyHash: task.requestKeyHash,
            contentDigest: task.contentDigest,
            status: task.status,
            blockedReason: task.blockedReason,
            maxAttempts: task.maxAttempts,
            activeRunId: task.activeRunId,
            leaseOwner: null,
            leaseExpiresAt: null,
            result: task.result,
            acceptance: task.acceptance,
            legacySource: "tasks.json",
            legacyId: task.id,
            createdAt: task.createdAt,
            updatedAt: task.updatedAt,
          },
          task.id,
        );
        if (!order) continue;

        const changes = insertOrder(order);
        if (changes > 0) {
          counts.tasks += 1;
          knownOrderIds.add(task.id);
        } else if (orderExists(task.id)) {
          // 同 ID 主记录已存在：视为幂等重放或迁移前已实时投影，不计入冲突。
          knownOrderIds.add(task.id);
        } else {
          conflicts.push({
            entity: "work_order",
            id: task.id,
            reason: "insert ignored due to conflicting unique key",
          });
          continue;
        }
        importedTasks.push(task);

        for (const run of task.runs) {
          const retryOf =
            run.retryOfRunId && runAvailable(run.retryOfRunId) ? run.retryOfRunId : null;
          const runChanges = Number(
            insertRunStmt.run(
              run.runId,
              task.id,
              run.runIndex,
              retryOf,
              "local_bot",
              null,
              "",
              null,
              "",
              run.agentId,
              run.placementJson,
              "",
              null,
              run.state,
              null,
              0,
              0,
              null,
              null,
              null,
              null,
              0,
              null,
              0,
              run.heartbeatAt,
              run.startedAt,
              run.settledAt,
              run.updatedAt,
            ).changes,
          );
          if (runChanges > 0) {
            counts.taskRuns += 1;
            knownRunIds.add(run.runId);
          } else if (runOrderId(run.runId) === task.id) {
            knownRunIds.add(run.runId);
          } else {
            conflicts.push({
              entity: "execution_run",
              id: run.runId,
              reason: "insert ignored due to duplicate run_id/order run_index",
            });
          }
        }

        for (const gate of task.gates) {
          const gateChanges = Number(
            insertGateStmt.run(
              gate.gateId,
              task.id,
              gate.question,
              gate.optionsJson,
              gate.status,
              gate.interactionId,
              gate.chatId,
              gate.resolutionJson,
              gate.createdAt,
              gate.resolvedAt,
            ).changes,
          );
          if (gateChanges > 0) counts.taskGates += 1;
        }
      }

      // 第二遍写入任务依赖边（安全跳过缺失父订单或已裁剪节点）。
      for (const task of importedTasks) {
        if (!orderAvailable(task.id)) continue;
        for (const depId of task.dependsOn) {
          if (depId === task.id || !orderAvailable(depId)) continue;
          const depChanges = Number(insertDepStmt.run(task.id, depId).changes);
          if (depChanges > 0) counts.taskDeps += 1;
        }
      }

      for (const task of importedTasks) {
        for (const receipt of task.receipts) {
          if (!orderAvailable(task.id) || !runAvailable(receipt.runId)) continue;
          const receiptChanges = Number(
            insertReceiptStmt.run(
              receipt.id,
              task.id,
              receipt.runId,
              receipt.outcome,
              receipt.summary,
              receipt.filesJson,
              receipt.evidenceJson,
              receipt.remaining,
              receipt.reported ? 1 : 0,
              receipt.createdAt,
            ).changes,
          );
          if (receiptChanges > 0) counts.taskReceipts += 1;
        }
      }

      // 2) inbox.json -> coordinator_inbox 投递
      for (const delivery of input.inboxDeliveries) {
        const orderId =
          delivery.orderId && orderAvailable(delivery.orderId) ? delivery.orderId : null;
        const runId = delivery.runId && runAvailable(delivery.runId) ? delivery.runId : null;
        const changes = Number(
          insertDeliveryStmt.run(
            delivery.deliveryId,
            `legacy:inbox:${delivery.deliveryId}`,
            "coordinator_inbox",
            delivery.kind,
            orderId,
            runId,
            null,
            null,
            null,
            delivery.subject,
            delivery.body,
            null,
            0,
            delivery.ackedAt,
            delivery.createdAt,
          ).changes,
        );
        if (changes > 0) counts.inboxDeliveries += 1;
      }

      // 3) projects/dispatches.json -> dispatch 订单、paseo_remote 运行、回执与通知
      for (const projected of input.dispatches) {
        const order = validateOrder(
          {
            id: projected.id,
            kind: "dispatch",
            goalId: null,
            parentOrderId: null,
            objective: projected.objective,
            context: projected.context,
            requester: projected.requester,
            targetKind: "remote_agent",
            targetBotId: projected.targetBotId,
            linkId: projected.linkId,
            serverId: projected.serverId,
            projectName: projected.projectName,
            env: projected.env,
            workspaceId: projected.workspaceId,
            workspaceName: projected.workspaceName,
            purpose: projected.purpose,
            requestKeyHash: projected.requestKeyHash,
            contentDigest: projected.contentDigest,
            status: projected.status,
            blockedReason: null,
            maxAttempts: 1,
            activeRunId: projected.activeRunId,
            leaseOwner: null,
            leaseExpiresAt: null,
            result: projected.result,
            acceptance: null,
            legacySource: "projects/dispatches.json",
            legacyId: projected.id,
            createdAt: projected.createdAt,
            updatedAt: projected.updatedAt,
          },
          projected.id,
        );
        if (!order) continue;

        const orderChanges = insertOrder(order);
        if (orderChanges > 0) {
          counts.dispatches += 1;
          knownOrderIds.add(projected.id);
        } else if (orderExists(projected.id)) {
          knownOrderIds.add(projected.id);
        } else {
          conflicts.push({
            entity: "work_order",
            id: projected.id,
            reason: "insert ignored due to conflicting unique key",
          });
          continue;
        }

        const runChanges = Number(
          insertRunStmt.run(
            projected.runId,
            projected.id,
            1,
            null,
            "paseo_remote",
            projected.serverId,
            projected.run.hostLabel,
            projected.run.workspaceId,
            projected.run.workspaceName,
            projected.run.agentId,
            projected.run.placementJson,
            projected.run.provider,
            projected.run.thinking,
            projected.run.state,
            projected.run.stateReason,
            projected.run.turns,
            projected.run.followUps,
            projected.run.followUpKeysJson,
            projected.run.wakeJson,
            projected.run.pendingPermissionJson,
            projected.run.lastReply,
            projected.run.misses,
            projected.run.offlineSince,
            projected.run.offlineNotified ? 1 : 0,
            null,
            projected.run.startedAt,
            projected.run.settledAt,
            projected.run.updatedAt,
          ).changes,
        );
        if (runChanges > 0) {
          knownRunIds.add(projected.runId);
        } else if (runOrderId(projected.runId) === projected.id) {
          knownRunIds.add(projected.runId);
        } else {
          conflicts.push({
            entity: "execution_run",
            id: projected.runId,
            reason: "insert ignored due to duplicate run_id/order run_index",
          });
          continue;
        }

        if (projected.receipt) {
          const receiptChanges = Number(
            insertReceiptStmt.run(
              projected.receipt.id,
              projected.id,
              projected.runId,
              projected.receipt.outcome,
              projected.receipt.summary,
              "[]",
              projected.receipt.evidenceJson,
              null,
              1,
              projected.receipt.createdAt,
            ).changes,
          );
          if (receiptChanges > 0) counts.dispatchReceipts += 1;
        }

        for (const notice of projected.notices) {
          const existed = deliveryExistsStmt.get(notice.deliveryId) !== undefined;
          const noticeChanges = Number(
            upsertDispatchDeliveryStmt.run(
              notice.deliveryId,
              notice.deliveryKey,
              projected.id,
              projected.runId,
              projected.targetBotId,
              projected.chatId,
              notice.messageId,
              notice.subject,
              notice.text,
              notice.sent ? notice.at : null,
              notice.orphaned ? 1 : 0,
              notice.sent ? notice.at : null,
              notice.at,
            ).changes,
          );
          if (noticeChanges > 0 && !existed) counts.dispatchDeliveries += 1;
        }
      }

      // 4) delegations.json -> handoff 订单与 local_bot 运行
      for (const projected of input.delegations) {
        const order = validateOrder(
          {
            id: projected.id,
            kind: "handoff",
            goalId: null,
            parentOrderId: null,
            objective: projected.objective,
            context: "",
            requester: projected.requester,
            targetKind: "local_bot",
            targetBotId: projected.targetBotId,
            linkId: null,
            serverId: null,
            projectName: "",
            env: "",
            workspaceId: null,
            workspaceName: "",
            purpose: "task",
            requestKeyHash: projected.key,
            contentDigest: projected.contentDigest,
            status: projected.status,
            blockedReason: null,
            maxAttempts: 1,
            activeRunId: projected.activeRunId,
            leaseOwner: null,
            leaseExpiresAt: null,
            result: null,
            acceptance: null,
            legacySource: "delegations.json",
            legacyId: projected.key,
            createdAt: projected.at,
            updatedAt: projected.at,
          },
          projected.id,
        );
        if (!order) continue;

        const orderChanges = insertOrder(order);
        if (orderChanges > 0) {
          counts.delegations += 1;
          knownOrderIds.add(projected.id);
        } else if (orderExists(projected.id)) {
          knownOrderIds.add(projected.id);
        } else {
          conflicts.push({
            entity: "work_order",
            id: projected.id,
            reason: "insert ignored due to conflicting unique key",
          });
          continue;
        }

        const runChanges = Number(
          insertRunStmt.run(
            projected.runId,
            projected.id,
            1,
            null,
            "local_bot",
            null,
            "",
            null,
            "",
            projected.agentId,
            JSON.stringify({ kind: "bot-home" }),
            "",
            null,
            projected.runState,
            null,
            0,
            0,
            null,
            null,
            null,
            null,
            0,
            null,
            0,
            null,
            projected.at,
            projected.settledAt,
            projected.at,
          ).changes,
        );
        if (runChanges > 0) {
          knownRunIds.add(projected.runId);
        } else if (runOrderId(projected.runId) === projected.id) {
          knownRunIds.add(projected.runId);
        } else {
          conflicts.push({
            entity: "execution_run",
            id: projected.runId,
            reason: "insert ignored due to duplicate run_id/order run_index",
          });
        }
      }

      db.prepare(
        `INSERT INTO control_plane_meta (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).run(
        input.metaKey,
        JSON.stringify({
          at: input.nowIso,
          backupDir: input.backupDir,
          counts,
          conflicts,
        }),
        input.nowIso,
      );
      return false;
    });

    if (alreadyDone) {
      return { alreadyDone: true, counts: emptyLegacyCounts(), conflicts: [] };
    }
    return { alreadyDone: false, counts, conflicts };
  }

  // ---------------------------------------------------------------- 主机在线状态缓存

  private upsertHostPresenceStmt(db: DatabaseSync) {
    return db.prepare(
      `INSERT INTO host_presence_cache (
        server_id, host_label, is_self, status, latency_ms, providers_json,
        active_remote_agents, consecutive_failures, next_scan_after, last_error,
        last_seen_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(server_id) DO UPDATE SET
        host_label = excluded.host_label,
        is_self = excluded.is_self,
        status = excluded.status,
        latency_ms = excluded.latency_ms,
        providers_json = excluded.providers_json,
        active_remote_agents = excluded.active_remote_agents,
        consecutive_failures = excluded.consecutive_failures,
        next_scan_after = excluded.next_scan_after,
        last_error = excluded.last_error,
        last_seen_at = excluded.last_seen_at,
        updated_at = excluded.updated_at`,
    );
  }

  upsertHostPresence(input: HostPresence): HostPresence {
    const parsed = HostPresenceSchema.parse(input);
    this.sqlite.transaction((db) => {
      this.upsertHostPresenceStmt(db).run(
        parsed.serverId,
        parsed.hostLabel,
        parsed.isSelf ? 1 : 0,
        parsed.status,
        parsed.latencyMs,
        JSON.stringify(parsed.providers),
        parsed.activeRemoteAgents,
        parsed.consecutiveFailures,
        parsed.nextScanAfter,
        parsed.lastError,
        parsed.lastSeenAt,
        parsed.updatedAt,
      );
    });
    return parsed;
  }

  /** 在单事务内读取并更新单台主机状态，避免并发探测引起的跨事务 Lost Update。 */
  mutateHostPresence(
    serverId: string,
    updater: (prev: HostPresence | null) => HostPresence | null,
  ): HostPresence | null {
    return this.sqlite.transaction((db) => {
      const row = db
        .prepare("SELECT * FROM host_presence_cache WHERE server_id = ?")
        .get(serverId) as HostPresenceRow | undefined;
      const prev = row ? mapHostPresenceRow(row) : null;
      const next = updater(prev);
      if (!next) return null;
      const parsed = HostPresenceSchema.parse(next);
      this.upsertHostPresenceStmt(db).run(
        parsed.serverId,
        parsed.hostLabel,
        parsed.isSelf ? 1 : 0,
        parsed.status,
        parsed.latencyMs,
        JSON.stringify(parsed.providers),
        parsed.activeRemoteAgents,
        parsed.consecutiveFailures,
        parsed.nextScanAfter,
        parsed.lastError,
        parsed.lastSeenAt,
        parsed.updatedAt,
      );
      return parsed;
    });
  }

  /** 在单事务内批量读取并更新多台主机状态（如目录同步与活跃 Agent 计数刷新）。 */
  updateHostPresenceBatch(
    updater: (existingById: Map<string, HostPresence>) => readonly HostPresence[],
  ): HostPresence[] {
    return this.sqlite.transaction((db) => {
      const rows = db
        .prepare("SELECT * FROM host_presence_cache ORDER BY is_self DESC, host_label ASC")
        .all() as unknown as HostPresenceRow[];
      const existingById = new Map(
        rows.map((row) => {
          const parsed = mapHostPresenceRow(row);
          return [parsed.serverId, parsed] as const;
        }),
      );
      const nextRows = updater(existingById);
      const stmt = this.upsertHostPresenceStmt(db);
      const saved: HostPresence[] = [];
      for (const item of nextRows) {
        const parsed = HostPresenceSchema.parse(item);
        stmt.run(
          parsed.serverId,
          parsed.hostLabel,
          parsed.isSelf ? 1 : 0,
          parsed.status,
          parsed.latencyMs,
          JSON.stringify(parsed.providers),
          parsed.activeRemoteAgents,
          parsed.consecutiveFailures,
          parsed.nextScanAfter,
          parsed.lastError,
          parsed.lastSeenAt,
          parsed.updatedAt,
        );
        saved.push(parsed);
      }
      return saved;
    });
  }

  listHostPresence(): HostPresence[] {
    const rows = this.sqlite.db
      .prepare("SELECT * FROM host_presence_cache ORDER BY is_self DESC, host_label ASC")
      .all() as unknown as HostPresenceRow[];
    return rows.map(mapHostPresenceRow);
  }

  // ---------------------------------------------------------------- 本地 Bot 对话缓存

  private upsertBotChatCacheStmt(db: DatabaseSync) {
    return db.prepare(
      `INSERT INTO bot_chat_cache (
        agent_id, bot_id, title, status, archived, unread,
        pending_permissions_json, handoff_request_json, is_task_worker,
        agent_updated_at, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(agent_id) DO UPDATE SET
        bot_id = excluded.bot_id,
        title = excluded.title,
        status = excluded.status,
        archived = excluded.archived,
        unread = excluded.unread,
        pending_permissions_json = excluded.pending_permissions_json,
        handoff_request_json = excluded.handoff_request_json,
        is_task_worker = excluded.is_task_worker,
        agent_updated_at = excluded.agent_updated_at,
        synced_at = excluded.synced_at`,
    );
  }

  upsertBotChatCache(input: BotChatCacheRow): BotChatCacheRow {
    const parsed = BotChatCacheRowSchema.parse(input);
    this.sqlite.transaction((db) => {
      this.upsertBotChatCacheStmt(db).run(
        parsed.agentId,
        parsed.botId,
        parsed.title,
        parsed.status,
        parsed.archived ? 1 : 0,
        parsed.unread ? 1 : 0,
        JSON.stringify(parsed.pendingPermissions),
        parsed.handoffRequest ? JSON.stringify(parsed.handoffRequest) : null,
        parsed.isTaskWorker ? 1 : 0,
        parsed.agentUpdatedAt,
        parsed.syncedAt,
      );
    });
    return parsed;
  }

  /** 在单事务内按主键增量读改写单条对话缓存，避免全量反序列化与并发覆盖。 */
  updateBotChatCacheEntry(
    botId: string,
    agentId: string,
    updater: (existing: BotChatCacheRow | null) => BotChatCacheRow | null,
  ): BotChatCacheRow | null {
    return this.sqlite.transaction((db) => {
      const row = db
        .prepare("SELECT * FROM bot_chat_cache WHERE agent_id = ? AND bot_id = ?")
        .get(agentId, botId) as BotChatCacheDbRow | undefined;
      const existing = row ? mapBotChatCacheRow(row) : null;
      const next = updater(existing);
      if (!next) return null;
      const parsed = BotChatCacheRowSchema.parse(next);
      this.upsertBotChatCacheStmt(db).run(
        parsed.agentId,
        parsed.botId,
        parsed.title,
        parsed.status,
        parsed.archived ? 1 : 0,
        parsed.unread ? 1 : 0,
        JSON.stringify(parsed.pendingPermissions),
        parsed.handoffRequest ? JSON.stringify(parsed.handoffRequest) : null,
        parsed.isTaskWorker ? 1 : 0,
        parsed.agentUpdatedAt,
        parsed.syncedAt,
      );
      return parsed;
    });
  }

  /**
   * 原子写入一次全量对话缓存快照，并更新同步水位：
   * 使用 `unixepoch(..., 'subsec')` 按数值时间戳比较，保护扫描期间被增量钩子更新或新建的行。
   */
  syncBotChatCacheSnapshot(input: {
    botId: string;
    rows: readonly BotChatCacheRow[];
    scanStartedAt: string;
    scanStartedEpochSec: number;
    metaKey: string;
    metaUpdatedAt: string;
  }): BotChatCacheRow[] {
    const written: BotChatCacheRow[] = [];
    this.sqlite.transaction((db) => {
      const existingIds = (
        db.prepare("SELECT agent_id FROM bot_chat_cache WHERE bot_id = ?").all(input.botId) as {
          agent_id: string;
        }[]
      ).map((row) => row.agent_id);

      const upsert = db.prepare(
        `INSERT INTO bot_chat_cache (
          agent_id, bot_id, title, status, archived, unread,
          pending_permissions_json, handoff_request_json, is_task_worker,
          agent_updated_at, synced_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(agent_id) DO UPDATE SET
          bot_id = excluded.bot_id,
          title = excluded.title,
          status = excluded.status,
          archived = excluded.archived,
          unread = excluded.unread,
          pending_permissions_json = excluded.pending_permissions_json,
          handoff_request_json = excluded.handoff_request_json,
          is_task_worker = excluded.is_task_worker,
          agent_updated_at = excluded.agent_updated_at,
          synced_at = excluded.synced_at
        WHERE COALESCE(unixepoch(bot_chat_cache.agent_updated_at, 'subsec'), 0) <= ?`,
      );

      const seen = new Set<string>();
      for (const item of input.rows) {
        const parsed = BotChatCacheRowSchema.parse(item);
        seen.add(parsed.agentId);
        const result = upsert.run(
          parsed.agentId,
          parsed.botId,
          parsed.title,
          parsed.status,
          parsed.archived ? 1 : 0,
          parsed.unread ? 1 : 0,
          JSON.stringify(parsed.pendingPermissions),
          parsed.handoffRequest ? JSON.stringify(parsed.handoffRequest) : null,
          parsed.isTaskWorker ? 1 : 0,
          parsed.agentUpdatedAt,
          parsed.syncedAt,
          input.scanStartedEpochSec,
        );
        if (Number(result.changes) > 0) written.push(parsed);
      }

      const remove = db.prepare(
        `DELETE FROM bot_chat_cache
         WHERE agent_id = ? AND bot_id = ?
           AND COALESCE(unixepoch(agent_updated_at, 'subsec'), 0) <= ?`,
      );
      for (const oldId of existingIds) {
        if (!seen.has(oldId)) remove.run(oldId, input.botId, input.scanStartedEpochSec);
      }

      db.prepare(
        `INSERT INTO control_plane_meta (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).run(input.metaKey, input.scanStartedAt, input.metaUpdatedAt);
    });
    return written;
  }

  listBotChatCache(botId?: string, includeArchived = false): BotChatCacheRow[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (botId) {
      clauses.push("bot_id = ?");
      params.push(botId);
    }
    if (!includeArchived) {
      clauses.push("archived = 0");
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = this.sqlite.db
      .prepare(`SELECT * FROM bot_chat_cache ${where} ORDER BY agent_updated_at DESC`)
      .all(...params) as unknown as BotChatCacheDbRow[];
    return rows.map(mapBotChatCacheRow);
  }

  deleteBotChatCache(agentId: string): void {
    this.sqlite.transaction((db) => {
      db.prepare("DELETE FROM bot_chat_cache WHERE agent_id = ?").run(agentId);
    });
  }

  // ---------------------------------------------------------------- 策略引擎审计与授权门禁

  private insertPolicyAuditInTx(db: DatabaseSync, entry: PolicyAuditInsert): string {
    const id = entry.id ?? `aud_${randomBytes(6).toString("hex")}`;
    db.prepare(
      `INSERT INTO policy_audit_log (
        id, order_id, gate_id, action, verdict, rule_id, env_tier, intent,
        actor_kind, actor_id, server_id, host_label, link_id, project_name,
        workspace_id, payload_digest, reason, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      entry.orderId ?? null,
      entry.gateId ?? null,
      entry.action,
      entry.verdict,
      entry.ruleId,
      entry.envTier,
      entry.intent,
      entry.actorKind,
      entry.actorId,
      entry.serverId ?? null,
      entry.hostLabel ?? "",
      entry.linkId ?? null,
      entry.projectName ?? "",
      entry.workspaceId ?? null,
      entry.payloadDigest,
      sanitizeText(entry.reason, 2000),
      entry.metadata ? JSON.stringify(entry.metadata) : null,
      entry.createdAt,
    );
    return id;
  }

  appendPolicyAudit(entry: PolicyAuditInsert): string {
    return this.sqlite.transaction((db) => this.insertPolicyAuditInTx(db, entry));
  }

  /** 读取指定门禁及关联订单状态和一次性授权消耗情况，用于策略鉴权预检。 */
  inspectPolicyGate(gateId: string): PolicyGateInspection | null {
    return this.sqlite.transaction((db) => {
      const row = db
        .prepare(
          `SELECT g.*, o.status AS order_status
           FROM work_gates g
           JOIN work_orders o ON o.id = g.order_id
           WHERE g.gate_id = ?`,
        )
        .get(gateId) as (GateRow & { order_status: string }) | undefined;
      if (!row) return null;
      const used = db
        .prepare("SELECT gate_id FROM policy_grant_uses WHERE gate_id = ?")
        .get(gateId) as { gate_id: string } | undefined;
      return {
        gate: mapGateRow(row),
        orderStatus: row.order_status as WorkOrderStatus,
        alreadyConsumed: used !== undefined,
      };
    });
  }

  /**
   * 原子记录策略放行审计；若放行依赖一次性已批准 grant，则在同事务内复核并发状态并写入 `policy_grant_uses`。
   */
  commitPolicyAllow(input: {
    consumeGate?: { gateId: string; orderId: string; actorId: string; now: string } | null;
    audit: PolicyAuditInsert;
  }): { ok: true; auditId: string } | { ok: false; reason: "already_used" | "invalid_grant" } {
    return this.sqlite.transaction((db) => {
      if (input.consumeGate) {
        const { gateId, orderId, actorId, now } = input.consumeGate;
        const row = db
          .prepare(
            `SELECT g.status AS gate_status, o.status AS order_status
             FROM work_gates g
             JOIN work_orders o ON o.id = g.order_id
             WHERE g.gate_id = ?`,
          )
          .get(gateId) as { gate_status: string; order_status: string } | undefined;
        if (
          !row ||
          row.gate_status !== "resolved" ||
          isTerminalWorkOrderStatus(row.order_status as WorkOrderStatus) ||
          row.order_status === "blocked"
        ) {
          return { ok: false as const, reason: "invalid_grant" as const };
        }
        const inserted = db
          .prepare(
            `INSERT OR IGNORE INTO policy_grant_uses (gate_id, order_id, actor_id, consumed_at)
             VALUES (?, ?, ?, ?)`,
          )
          .run(gateId, orderId, actorId, now);
        if (Number(inserted.changes) === 0) {
          return { ok: false as const, reason: "already_used" as const };
        }
      }
      const auditId = this.insertPolicyAuditInTx(db, input.audit);
      return { ok: true as const, auditId };
    });
  }

  /**
   * 在单事务内按目标 Bot、Payload 摘要、生效意图与请求方身份查找可复用的待审批门禁；
   * 未命中时原子创建新的工作订单、审批门禁与通知投递，并写入审计日志。
   */
  findOrCreatePolicyApprovalGate(input: {
    targetBotId: string;
    requester: Requester;
    payloadDigest: string;
    intent: PolicyIntent;
    createOrder: CreateWorkOrderInput;
    createGate: Omit<CreateGateInput, "orderId">;
    auditBase: Omit<PolicyAuditInsert, "orderId" | "gateId" | "metadata">;
  }): { order: WorkOrder; gate: WorkGate; reused: boolean; auditId: string } {
    return this.sqlite.transaction((db) => {
      const expectedRequester = requesterKey(input.requester);
      const pendingRows = db
        .prepare(
          `SELECT g.*, o.requester_json AS order_requester_json
           FROM work_gates g
           JOIN work_orders o ON o.id = g.order_id
           WHERE g.kind = 'policy_approval'
             AND g.status = 'pending'
             AND o.status NOT IN ('cancelled', 'failed', 'accepted', 'blocked')
             AND o.target_bot_id = ?
           ORDER BY g.created_at DESC`,
        )
        .all(input.targetBotId) as unknown as (GateRow & { order_requester_json: string })[];

      for (const row of pendingRows) {
        if (!row.policy_snapshot_json) continue;
        const snapshot = JSON.parse(row.policy_snapshot_json) as PolicySnapshot;
        if (snapshot.payloadDigest !== input.payloadDigest) continue;
        // 必须同时匹配生效意图与请求方身份，防止 read_only/write 跨意图复用或跨请求方暴露 gateId。
        if (snapshot.intent !== input.intent) continue;
        const orderRequester = JSON.parse(row.order_requester_json) as Requester;
        if (requesterKey(orderRequester) !== expectedRequester) continue;

        const order = this.requireOrder(db, row.order_id);
        const gate = mapGateRow(row);
        const auditId = this.insertPolicyAuditInTx(db, {
          ...input.auditBase,
          orderId: order.id,
          gateId: gate.gateId,
          metadata: { reused: true },
        });
        return { order, gate, reused: true, auditId };
      }

      const { order } = this.createOrderInTx(db, input.createOrder);
      const delivery = input.createGate.delivery
        ? {
            ...input.createGate.delivery,
            deliveryKey: `policy_approval:${order.id}:${input.payloadDigest.slice(0, 16)}`,
          }
        : undefined;
      const createdGate = this.createGateInTx(db, {
        ...input.createGate,
        delivery,
        orderId: order.id,
      });
      const auditId = this.insertPolicyAuditInTx(db, {
        ...input.auditBase,
        orderId: createdGate.order.id,
        gateId: createdGate.gate.gateId,
        metadata: { reused: false },
      });
      return {
        order: createdGate.order,
        gate: createdGate.gate,
        reused: false,
        auditId,
      };
    });
  }

  /** 在单事务内校验并决议 `policy_approval` 门禁，同时写入审批审计日志。 */
  decidePolicyGate(input: {
    gateId: string;
    decision: "approve" | "reject";
    by: "user" | "coordinator";
    note: string | null;
    now: string;
    buildAudit: (ctx: {
      order: WorkOrder;
      gate: WorkGate;
      snapshot: PolicySnapshot | null;
    }) => PolicyAuditInsert;
  }): {
    order: WorkOrder;
    gate: WorkGate;
    alreadyResolved: boolean;
    auditId: string | null;
  } {
    return this.sqlite.transaction((db) => {
      const gateRow = db
        .prepare(
          `SELECT g.gate_id, g.order_id, g.kind, g.status, g.policy_snapshot_json,
                  o.status AS order_status
           FROM work_gates g
           JOIN work_orders o ON o.id = g.order_id
           WHERE g.gate_id = ?`,
        )
        .get(input.gateId) as
        | {
            gate_id: string;
            order_id: string;
            kind: string;
            status: string;
            policy_snapshot_json: string | null;
            order_status: string;
          }
        | undefined;
      if (!gateRow) {
        throw new ControlPlaneError("NOT_FOUND", `Policy gate not found: ${input.gateId}`);
      }
      if (gateRow.kind !== "policy_approval") {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Gate ${input.gateId} is ${gateRow.kind}, not policy_approval.`,
        );
      }
      const orderStatus = gateRow.order_status as WorkOrderStatus;
      if (
        gateRow.status === "pending" &&
        (isTerminalWorkOrderStatus(orderStatus) || orderStatus === "blocked")
      ) {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Work order ${gateRow.order_id} is ${orderStatus}; cannot decide policy gate ${input.gateId}.`,
        );
      }

      const resolved = this.resolveGateInTx(db, {
        gateId: input.gateId,
        value: input.decision,
        note: input.note,
        by: input.by,
        cancelOrder: input.decision === "reject",
        now: input.now,
      });

      if (resolved.alreadyResolved) {
        return {
          order: resolved.order,
          gate: resolved.gate,
          alreadyResolved: true,
          auditId: null,
        };
      }

      const snapshot = gateRow.policy_snapshot_json
        ? (JSON.parse(gateRow.policy_snapshot_json) as PolicySnapshot)
        : null;
      const auditId = this.insertPolicyAuditInTx(
        db,
        input.buildAudit({ order: resolved.order, gate: resolved.gate, snapshot }),
      );
      return {
        order: resolved.order,
        gate: resolved.gate,
        alreadyResolved: false,
        auditId,
      };
    });
  }

  listPolicyAudit(filter: PolicyAuditFilter = {}): PolicyAuditEntry[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (filter.orderId) {
      clauses.push("order_id = ?");
      params.push(filter.orderId);
    }
    if (filter.gateId) {
      clauses.push("gate_id = ?");
      params.push(filter.gateId);
    }
    if (filter.verdict) {
      clauses.push("verdict = ?");
      params.push(filter.verdict);
    }
    if (filter.envTier) {
      clauses.push("env_tier = ?");
      params.push(filter.envTier);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.min(200, Math.max(1, Math.floor(filter.limit ?? 50)));
    const rows = this.sqlite.db
      .prepare(
        `SELECT * FROM policy_audit_log ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(...params, limit) as unknown as PolicyAuditRow[];
    return rows.map(mapPolicyAuditRow);
  }
}
