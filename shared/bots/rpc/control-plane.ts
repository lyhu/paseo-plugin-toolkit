import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { PolicyAuditEntrySchema } from "../policy";
import { RequesterSchema } from "../tasks";
import {
  ExecutionRunSchema,
  HostPresenceSchema,
  WORK_ORDER_EVIDENCE_LIMIT,
  WORK_ORDER_KINDS,
  WORK_ORDER_PURPOSES,
  WORK_ORDER_STATUSES,
  WORK_TARGET_KINDS,
  WorkDeliverySchema,
  WorkEvidenceSchema,
  WorkGateSchema,
  WorkOrderSchema,
  WorkReceiptSchema,
} from "../work-orders";

// 统一分布式工作控制面 RPC 契约。
// 为本地任务、远端派发、委派、门禁、回执与主机在线状态提供基于 SQLite 的统一读写接口。

export const WorkGroupCountsSchema = z.object({
  action: z.number().int().nonnegative(),
  active: z.number().int().nonnegative(),
  review: z.number().int().nonnegative(),
  finished: z.number().int().nonnegative(),
});
export type WorkGroupCounts = z.infer<typeof WorkGroupCountsSchema>;

export const WorkOrderDetailSchema = z.object({
  order: WorkOrderSchema,
  dependsOn: z.array(z.string()),
  runs: z.array(ExecutionRunSchema),
  receipts: z.array(WorkReceiptSchema),
  gates: z.array(WorkGateSchema),
  deliveries: z.array(WorkDeliverySchema),
});
export type WorkOrderDetailDto = z.infer<typeof WorkOrderDetailSchema>;

export const controlPlaneListOrdersRpc = defineRpc({
  name: "bots.control-plane.orders.list",
  input: z.object({
    botId: z.string().min(1).max(200).optional(),
    statuses: z.array(z.enum(WORK_ORDER_STATUSES)).max(WORK_ORDER_STATUSES.length).optional(),
    kinds: z.array(z.enum(WORK_ORDER_KINDS)).max(WORK_ORDER_KINDS.length).optional(),
    serverId: z.string().min(1).max(200).optional(),
    env: z.string().max(48).optional(),
    goalId: z.string().max(200).optional(),
    query: z.string().max(200).optional(),
    includeBootstrap: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().nonnegative().optional(),
  }),
  output: z.object({
    orders: z.array(WorkOrderSchema),
    /** 按非状态筛选条件统计的全量分组计数，不受 `statuses` 与 `limit`/`offset` 分页影响。 */
    countsByGroup: WorkGroupCountsSchema,
  }),
});

export const controlPlaneGetOrderRpc = defineRpc({
  name: "bots.control-plane.orders.get",
  input: z.object({
    orderId: z.string().min(1).max(100),
  }),
  output: z.object({
    detail: WorkOrderDetailSchema.nullable(),
    audit: z.array(PolicyAuditEntrySchema),
  }),
});

export const controlPlaneCreateOrderRpc = defineRpc({
  name: "bots.control-plane.orders.create",
  input: z.object({
    kind: z.enum(WORK_ORDER_KINDS).default("orchestrated"),
    goalId: z.string().max(200).nullable().optional(),
    parentOrderId: z.string().max(100).nullable().optional(),
    objective: z.string().min(1).max(2000),
    context: z.string().max(16_000).optional(),
    requester: RequesterSchema.optional(),
    targetKind: z.enum(WORK_TARGET_KINDS).default("local_bot"),
    targetBotId: z.string().min(1).max(200),
    linkId: z.string().max(100).nullable().optional(),
    serverId: z.string().max(200).nullable().optional(),
    projectName: z.string().max(200).optional(),
    env: z.string().max(48).optional(),
    workspaceId: z.string().max(200).nullable().optional(),
    workspaceName: z.string().max(300).optional(),
    purpose: z.enum(WORK_ORDER_PURPOSES).optional(),
    requestKey: z.string().max(300).nullable().optional(),
    dependsOn: z.array(z.string().min(1).max(100)).max(50).optional(),
    maxAttempts: z.number().int().min(1).max(10).optional(),
  }),
  output: z.object({
    order: WorkOrderSchema,
    created: z.boolean(),
  }),
});

export const controlPlaneOrderActionRpc = defineRpc({
  name: "bots.control-plane.orders.action",
  input: z.discriminatedUnion("action", [
    z.object({
      action: z.literal("accept"),
      orderId: z.string().min(1).max(100),
      by: z.string().min(1).max(200).default("user"),
      evidence: z.array(WorkEvidenceSchema).max(WORK_ORDER_EVIDENCE_LIMIT).optional(),
      note: z.string().max(2000).nullable().optional(),
    }),
    z.object({
      action: z.literal("block"),
      orderId: z.string().min(1).max(100),
      reason: z.string().min(1).max(2000),
    }),
    z.object({
      action: z.literal("unblock"),
      orderId: z.string().min(1).max(100),
    }),
    z.object({
      action: z.literal("cancel"),
      orderId: z.string().min(1).max(100),
      reason: z.string().max(2000).optional(),
    }),
  ]),
  output: z.object({
    order: WorkOrderSchema,
    unblockedOrderIds: z.array(z.string()).optional(),
  }),
});

export const controlPlaneGateResolveRpc = defineRpc({
  name: "bots.control-plane.gates.resolve",
  input: z.object({
    gateId: z.string().min(1).max(100),
    value: z.string().min(1).max(2000),
    note: z.string().max(4000).nullable().optional(),
    by: z.enum(["user", "coordinator"]).optional(),
  }),
  output: z.object({
    order: WorkOrderSchema,
    gate: WorkGateSchema,
    alreadyResolved: z.boolean(),
  }),
});

export const controlPlaneSummaryRpc = defineRpc({
  name: "bots.control-plane.summary",
  input: z.object({
    botId: z.string().min(1).max(200).optional(),
  }),
  output: z.object({
    countsByGroup: WorkGroupCountsSchema,
    pendingPolicyApprovals: z.number().int().nonnegative(),
    pendingWorkerGates: z.number().int().nonnegative(),
    hostPresence: z.array(HostPresenceSchema),
    legacyMigrated: z.boolean(),
  }),
});

export const controlPlaneHostsListRpc = defineRpc({
  name: "bots.control-plane.hosts.list",
  input: z.object({
    /** 为 true 时，立即对所有已注册主机执行一次在线探测。 */
    refresh: z.boolean().optional(),
    /** 与 `refresh` 同用且为 true 时，忽略已打开的熔断器并强制重新探测。 */
    force: z.boolean().optional(),
  }),
  output: z.object({
    hosts: z.array(HostPresenceSchema),
    updatedAt: z.string(),
  }),
});

export const controlPlaneHostResetBreakerRpc = defineRpc({
  name: "bots.control-plane.hosts.reset-breaker",
  input: z.object({
    serverId: z.string().min(1).max(200),
  }),
  output: z.object({
    host: HostPresenceSchema.nullable(),
  }),
});
