import { z } from "zod";
import { POLICY_ACTIONS, POLICY_ENV_TIERS, PolicyTargetSchema } from "./policy";
import { EvidenceSchema, PlacementSchema, RequesterSchema } from "./tasks";
import type { WorkGroup } from "./work-items";

// 统一分布式工作控制面契约。
// 供客户端与服务端共享的纯数据 Schema 与状态辅助函数，不包含任何 Node 或 React 依赖。

export const WORK_ORDER_KINDS = ["handoff", "dispatch", "orchestrated"] as const;
export type WorkOrderKind = (typeof WORK_ORDER_KINDS)[number];

export const WORK_TARGET_KINDS = ["local_bot", "remote_agent", "routine"] as const;
export type WorkTargetKind = (typeof WORK_TARGET_KINDS)[number];

export const WORK_ORDER_PURPOSES = ["task", "bootstrap"] as const;
export type WorkOrderPurpose = (typeof WORK_ORDER_PURPOSES)[number];

export const WORK_ORDER_STATUSES = [
  "ready",
  "running",
  "waiting_approval",
  "waiting_gate",
  "awaiting_review",
  "accepted",
  "failed",
  "blocked",
  "cancelled",
] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const EXECUTION_ADAPTERS = ["local_bot", "paseo_remote", "routine"] as const;
export type ExecutionAdapter = (typeof EXECUTION_ADAPTERS)[number];

export const EXECUTION_RUN_STATES = [
  "pending",
  "unknown",
  "dispatched",
  "running",
  "needs_input",
  "host_offline",
  "succeeded",
  "failed",
  "timed_out",
  "interrupted",
  "stopped",
  "lost",
  "abandoned",
] as const;
export type ExecutionRunState = (typeof EXECUTION_RUN_STATES)[number];

export const ACTIVE_EXECUTION_RUN_STATES: readonly ExecutionRunState[] = [
  "pending",
  "unknown",
  "dispatched",
  "running",
  "needs_input",
  "host_offline",
];

export const WORK_GATE_KINDS = ["worker_question", "policy_approval"] as const;
export type WorkGateKind = (typeof WORK_GATE_KINDS)[number];

export const WORK_GATE_STATUSES = ["pending", "resolved", "expired", "cancelled"] as const;
export type WorkGateStatus = (typeof WORK_GATE_STATUSES)[number];

export const WORK_DELIVERY_CHANNELS = ["coordinator_inbox", "origin_chat_report"] as const;
export type WorkDeliveryChannel = (typeof WORK_DELIVERY_CHANNELS)[number];

export const EVIDENCE_VERIFICATIONS = ["self_reported", "runtime_verified"] as const;
export type EvidenceVerification = (typeof EVIDENCE_VERIFICATIONS)[number];

export const HOST_PRESENCE_STATUSES = ["online", "offline", "degraded", "unknown"] as const;
export type HostPresenceStatus = (typeof HOST_PRESENCE_STATUSES)[number];

/** 兼容新 `wo_` ID 与迁移保留的旧 `t-` / `dsp_` / `ho_` ID。 */
export const WORK_ORDER_ID_PATTERN =
  /^(?:wo_[a-z0-9]{12}|t-[a-z0-9]{12}|dsp_[a-f0-9]{16}|ho_[a-f0-9]{16})$/;
export const EXECUTION_RUN_ID_PATTERN = /^(?:run_[a-z0-9_]{8,40}|d-[a-z0-9]{12})$/;
export const WORK_GATE_ID_PATTERN = /^(?:g-[a-z0-9]{12}|pg_[a-z0-9]{12})$/;

/**
 * 工作订单结果/验收/回执中单条订单允许携带的最大证据数量。
 * 与 legacy `TaskResultSchema`（200）保持一致，避免迁移导入产生超限数据。
 */
export const WORK_ORDER_EVIDENCE_LIMIT = 200;

export const WorkEvidenceSchema = EvidenceSchema.extend({
  verification: z.enum(EVIDENCE_VERIFICATIONS).optional(),
});
export type WorkEvidence = z.infer<typeof WorkEvidenceSchema>;

export const WorkPlacementSchema = z.union([
  PlacementSchema,
  z.object({
    kind: z.literal("remote-workspace"),
    serverId: z.string().min(1).max(200),
    workspaceId: z.string().min(1).max(200),
    workspaceName: z.string().max(300).default(""),
  }),
]);
export type WorkPlacement = z.infer<typeof WorkPlacementSchema>;

export const WorkOrderResultSchema = z.object({
  summary: z.string().max(4000),
  files: z.array(z.string().max(1000)).max(200).default([]),
  evidence: z.array(WorkEvidenceSchema).max(WORK_ORDER_EVIDENCE_LIMIT).default([]),
});
export type WorkOrderResult = z.infer<typeof WorkOrderResultSchema>;

export const WorkOrderAcceptanceSchema = z.object({
  at: z.string(),
  by: z.string().min(1).max(200),
  evidence: z.array(WorkEvidenceSchema).max(WORK_ORDER_EVIDENCE_LIMIT).default([]),
  note: z.string().max(2000).nullable().default(null),
});
export type WorkOrderAcceptance = z.infer<typeof WorkOrderAcceptanceSchema>;

export const WorkOrderSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(WORK_ORDER_KINDS),
  goalId: z.string().max(200).nullable().default(null),
  parentOrderId: z.string().max(100).nullable().default(null),
  objective: z.string().min(1).max(2000),
  context: z.string().max(16_000).default(""),
  requester: RequesterSchema,
  targetKind: z.enum(WORK_TARGET_KINDS),
  targetBotId: z.string().min(1).max(200),
  linkId: z.string().max(100).nullable().default(null),
  serverId: z.string().max(200).nullable().default(null),
  projectName: z.string().max(200).default(""),
  env: z.string().max(48).default(""),
  workspaceId: z.string().max(200).nullable().default(null),
  workspaceName: z.string().max(300).default(""),
  purpose: z.enum(WORK_ORDER_PURPOSES).default("task"),
  requestKeyHash: z.string().max(128).nullable().default(null),
  contentDigest: z.string().max(128).nullable().default(null),
  status: z.enum(WORK_ORDER_STATUSES),
  blockedReason: z.string().max(2000).nullable().default(null),
  maxAttempts: z.number().int().min(1).max(10).default(3),
  activeRunId: z.string().max(100).nullable().default(null),
  leaseOwner: z.string().max(200).nullable().default(null),
  leaseExpiresAt: z.string().nullable().default(null),
  result: WorkOrderResultSchema.nullable().default(null),
  acceptance: WorkOrderAcceptanceSchema.nullable().default(null),
  legacySource: z.string().max(100).nullable().default(null),
  legacyId: z.string().max(200).nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkOrder = z.infer<typeof WorkOrderSchema>;

export const FollowUpKeySchema = z.object({
  digest: z.string(),
  confirmed: z.boolean(),
});

export const RunWakeSchema = z.object({
  confirmed: z.boolean().optional(),
  previous: z.enum(["done", "failed"]),
  lastUserMessageAt: z.string().nullable(),
});

export const PendingPermissionSnapshotSchema = z.object({
  id: z.string(),
  title: z.string(),
});

export const ExecutionRunSchema = z.object({
  runId: z.string().min(1).max(100),
  orderId: z.string().min(1).max(100),
  runIndex: z.number().int().min(1),
  retryOfRunId: z.string().max(100).nullable().default(null),
  adapter: z.enum(EXECUTION_ADAPTERS),
  serverId: z.string().max(200).nullable().default(null),
  hostLabel: z.string().max(200).default(""),
  workspaceId: z.string().max(200).nullable().default(null),
  workspaceName: z.string().max(300).default(""),
  agentId: z.string().max(300).nullable().default(null),
  placement: WorkPlacementSchema.nullable().default(null),
  provider: z.string().max(200).default(""),
  thinking: z.string().max(100).nullable().default(null),
  state: z.enum(EXECUTION_RUN_STATES),
  stateReason: z.string().max(2000).nullable().default(null),
  turns: z.number().int().nonnegative().default(0),
  followUps: z.number().int().nonnegative().default(0),
  followUpKeys: z.record(z.string(), FollowUpKeySchema).nullable().default(null),
  wake: RunWakeSchema.nullable().default(null),
  pendingPermission: PendingPermissionSnapshotSchema.nullable().default(null),
  lastReply: z.string().max(8000).nullable().default(null),
  misses: z.number().int().nonnegative().default(0),
  offlineSince: z.string().nullable().default(null),
  offlineNotified: z.boolean().default(false),
  heartbeatAt: z.string().nullable().default(null),
  startedAt: z.string(),
  settledAt: z.string().nullable().default(null),
  updatedAt: z.string(),
});
export type ExecutionRun = z.infer<typeof ExecutionRunSchema>;

export const WorkReceiptSchema = z.object({
  id: z.string().min(1).max(100),
  orderId: z.string().min(1).max(100),
  runId: z.string().min(1).max(100),
  outcome: z.enum(["succeeded", "failed"]),
  summary: z.string().max(4000),
  files: z.array(z.string().max(1000)).max(200).default([]),
  evidence: z.array(WorkEvidenceSchema).max(WORK_ORDER_EVIDENCE_LIMIT).default([]),
  remaining: z.string().max(4000).nullable().default(null),
  reported: z.boolean().default(true),
  createdAt: z.string(),
});
export type WorkReceipt = z.infer<typeof WorkReceiptSchema>;

export const WorkGateResolutionSchema = z.object({
  value: z.string().max(2000),
  note: z.string().max(4000).nullable().default(null),
  by: z.enum(["user", "coordinator"]),
  at: z.string(),
});
export type WorkGateResolution = z.infer<typeof WorkGateResolutionSchema>;

export const PolicySnapshotSchema = z.object({
  // 运行时写入统一取自 POLICY_ACTIONS；保留自由字符串以兼容历史持久化快照与既有测试夹具。
  action: z.union([z.enum(POLICY_ACTIONS), z.string().min(1).max(100)]),
  ...PolicyTargetSchema.shape,
  /** 建门时由 evaluateWorkPolicy 归一化出的环境层级；旧快照可能没有该字段。 */
  envTier: z.enum(POLICY_ENV_TIERS).optional(),
  modeId: z.string().max(100).nullable().default(null),
  intent: z.enum(["read_only", "write"]).default("write"),
  taskSummary: z.string().max(2000).default(""),
  payloadDigest: z.string().max(128).optional(),
});
export type PolicySnapshot = z.infer<typeof PolicySnapshotSchema>;

export const WorkGateSchema = z.object({
  gateId: z.string().min(1).max(100),
  orderId: z.string().min(1).max(100),
  runId: z.string().max(100).nullable().default(null),
  kind: z.enum(WORK_GATE_KINDS),
  question: z.string().min(1).max(4000),
  options: z.array(z.string().max(500)).max(20).default([]),
  policySnapshot: PolicySnapshotSchema.nullable().default(null),
  status: z.enum(WORK_GATE_STATUSES),
  interactionId: z.string().max(300).nullable().default(null),
  chatId: z.string().max(300).nullable().default(null),
  resolution: WorkGateResolutionSchema.nullable().default(null),
  createdAt: z.string(),
  resolvedAt: z.string().nullable().default(null),
});
export type WorkGate = z.infer<typeof WorkGateSchema>;

export const WorkDeliverySchema = z.object({
  deliveryId: z.string().min(1).max(400),
  deliveryKey: z.string().min(1).max(500),
  channel: z.enum(WORK_DELIVERY_CHANNELS),
  kind: z.string().min(1).max(100),
  orderId: z.string().max(100).nullable().default(null),
  runId: z.string().max(100).nullable().default(null),
  targetBotId: z.string().max(200).nullable().default(null),
  targetChatId: z.string().max(300).nullable().default(null),
  messageId: z.string().max(300).nullable().default(null),
  subject: z.string().min(1).max(500),
  body: z.string().max(12_000),
  sentAt: z.string().nullable().default(null),
  orphaned: z.boolean().default(false),
  ackedAt: z.string().nullable().default(null),
  createdAt: z.string(),
});
export type WorkDelivery = z.infer<typeof WorkDeliverySchema>;

export const HostPresenceSchema = z.object({
  serverId: z.string().min(1).max(200),
  hostLabel: z.string().max(200),
  isSelf: z.boolean().default(false),
  status: z.enum(HOST_PRESENCE_STATUSES),
  latencyMs: z.number().int().nonnegative().nullable().default(null),
  providers: z.array(z.string().max(100)).max(50).default([]),
  activeRemoteAgents: z.number().int().nonnegative().default(0),
  consecutiveFailures: z.number().int().nonnegative().default(0),
  nextScanAfter: z.string().nullable().default(null),
  lastError: z.string().max(1000).nullable().default(null),
  lastSeenAt: z.string().nullable().default(null),
  updatedAt: z.string(),
});
export type HostPresence = z.infer<typeof HostPresenceSchema>;

export const BotChatCacheRowSchema = z.object({
  agentId: z.string().min(1).max(300),
  botId: z.string().min(1).max(200),
  title: z.string().max(500).default(""),
  status: z.string().min(1).max(64),
  archived: z.boolean().default(false),
  unread: z.boolean().default(false),
  pendingPermissions: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().nullable().optional(),
        name: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
      }),
    )
    .default([]),
  handoffRequest: z
    .object({
      requesterBotId: z.string(),
      requesterAgentId: z.string(),
      notify: z.boolean(),
    })
    .nullable()
    .default(null),
  isTaskWorker: z.boolean().default(false),
  agentUpdatedAt: z.string(),
  syncedAt: z.string(),
});
export type BotChatCacheRow = z.infer<typeof BotChatCacheRowSchema>;

/** 终态工作订单不可再离开当前状态。 */
export function isTerminalWorkOrderStatus(status: WorkOrderStatus): boolean {
  return status === "accepted" || status === "failed" || status === "cancelled";
}

export function isActiveRunState(state: ExecutionRunState): boolean {
  return ACTIVE_EXECUTION_RUN_STATES.includes(state);
}

/** 将统一工作订单映射到界面的 4 个工作分组。 */
export function workOrderGroup(status: WorkOrderStatus, hasOrphanedDelivery = false): WorkGroup {
  if (hasOrphanedDelivery) return "action";
  switch (status) {
    case "ready":
    case "running":
      return "active";
    case "awaiting_review":
      return "review";
    case "accepted":
    case "cancelled":
      return "finished";
    case "waiting_approval":
    case "waiting_gate":
    case "failed":
    case "blocked":
      return "action";
  }
}

export type WorkOrderCheckoutCheck = { ok: true } | { ok: false; reason: string };

/**
 * 纯函数检查：判断指定工作订单当前是否可以原子检出并启动新的执行轮次。
 */
export function canCheckoutWorkOrder(input: {
  order: Pick<
    WorkOrder,
    "status" | "activeRunId" | "maxAttempts" | "leaseOwner" | "leaseExpiresAt"
  >;
  runs: readonly Pick<ExecutionRun, "state">[];
  gates: readonly Pick<WorkGate, "status">[];
  unresolvedDependencies: readonly string[];
  owner?: string;
  nowMs?: number;
}): WorkOrderCheckoutCheck {
  const { order, runs, gates, unresolvedDependencies, owner, nowMs = Date.now() } = input;
  if (order.status !== "ready") {
    return { ok: false, reason: `Work order is ${order.status}, not ready.` };
  }
  if (unresolvedDependencies.length > 0) {
    return {
      ok: false,
      reason: `Unresolved dependencies: ${unresolvedDependencies.join(", ")}.`,
    };
  }
  if (order.activeRunId !== null || runs.some((run) => isActiveRunState(run.state))) {
    return { ok: false, reason: "An execution run is already active." };
  }
  if (runs.length >= order.maxAttempts) {
    return { ok: false, reason: `All ${order.maxAttempts} attempts are used.` };
  }
  if (gates.some((gate) => gate.status === "pending")) {
    return { ok: false, reason: "A gate is awaiting resolution." };
  }
  if (order.leaseOwner && order.leaseOwner !== owner) {
    const expires = order.leaseExpiresAt ? Date.parse(order.leaseExpiresAt) : Number.NaN;
    if (!Number.isNaN(expires) && expires > nowMs) {
      return { ok: false, reason: `Work order is leased by ${order.leaseOwner}.` };
    }
  }
  return { ok: true };
}
