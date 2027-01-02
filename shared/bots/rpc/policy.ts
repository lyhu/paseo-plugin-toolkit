import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { POLICY_ENV_TIERS, POLICY_VERDICTS, PolicyAuditEntrySchema } from "../policy";
import { WorkGateSchema, WorkOrderSchema } from "../work-orders";

// 分布式策略与审批门禁 RPC 契约。
// 已接入服务端运行时（PolicyEngine）与 Control Plane 界面（ControlPlaneView）。

export const PendingPolicyApprovalSchema = z.object({
  gate: WorkGateSchema,
  order: WorkOrderSchema,
});
export type PendingPolicyApproval = z.infer<typeof PendingPolicyApprovalSchema>;

export const policyPendingListRpc = defineRpc({
  name: "bots.policy.pending.list",
  input: z.object({
    botId: z.string().min(1).max(200).optional(),
    env: z.string().max(48).optional(),
  }),
  output: z.object({
    approvals: z.array(PendingPolicyApprovalSchema),
  }),
});

export const policyDecideRpc = defineRpc({
  name: "bots.policy.decide",
  input: z.object({
    gateId: z.string().regex(/^pg_[a-z0-9]{12}$/),
    decision: z.enum(["approve", "reject"]),
    note: z.string().max(2000).nullable().optional(),
  }),
  output: z.object({
    gate: WorkGateSchema,
    order: WorkOrderSchema,
    alreadyResolved: z.boolean(),
  }),
});

export const policyAuditListRpc = defineRpc({
  name: "bots.policy.audit.list",
  input: z.object({
    orderId: z.string().max(100).optional(),
    gateId: z.string().max(100).optional(),
    verdict: z.enum(POLICY_VERDICTS).optional(),
    envTier: z.enum(POLICY_ENV_TIERS).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.object({
    entries: z.array(PolicyAuditEntrySchema),
  }),
});
