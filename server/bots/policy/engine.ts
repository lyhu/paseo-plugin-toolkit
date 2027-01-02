import { randomBytes } from "node:crypto";
import { foldText, redactSecrets } from "../../../shared/bots/activity";
import {
  evaluateWorkPolicy,
  normalizeEnvTier,
  type LinkPolicy,
  type PolicyAction,
  type PolicyAuditEntry,
  type PolicyDecision,
  type PolicyEnvTier,
  type PolicyIntent,
} from "../../../shared/bots/policy";
import type { Requester } from "../../../shared/bots/tasks";
import {
  isTerminalWorkOrderStatus,
  type PolicySnapshot,
  type WorkGate,
  type WorkOrder,
  type WorkOrderKind,
  type WorkTargetKind,
} from "../../../shared/bots/work-orders";
import {
  ControlPlaneStore,
  sha256Hex,
  type PolicyAuditFilter,
  type PolicyAuditInsert,
} from "../control-plane/store";

export type { PolicyAuditFilter };

export function newPolicyAuditId(): string {
  return `aud_${randomBytes(6).toString("hex")}`;
}

export interface PolicyPayloadBinding {
  action: PolicyAction;
  targetBotId: string;
  serverId?: string | null;
  linkId?: string | null;
  workspaceId?: string | null;
  env?: string | null;
  modeId?: string | null;
  requestedIntent?: PolicyIntent | null;
  taskText?: string | null;
  extra?: Record<string, string | null | undefined>;
}

/**
 * 计算规范化的 SHA-256 摘要，将审批门禁严格绑定到目标、意图与任务载荷，
 * 防止已批准的授权被篡改、跨意图复用或重定向。
 */
export function computePolicyPayloadDigest(binding: PolicyPayloadBinding): string {
  const sortedExtra = binding.extra
    ? Object.entries(binding.extra)
        .filter(([, value]) => value !== undefined && value !== null && value !== "")
        .sort(([a], [b]) => a.localeCompare(b))
    : [];
  return sha256Hex(
    JSON.stringify([
      binding.action,
      binding.targetBotId,
      binding.serverId ?? null,
      binding.linkId ?? null,
      binding.workspaceId ?? null,
      (binding.env ?? "").trim().toLowerCase(),
      (binding.modeId ?? "").trim().toLowerCase(),
      binding.requestedIntent ?? null,
      (binding.taskText ?? "").trim(),
      sortedExtra,
    ]),
  );
}

export interface PolicyCheckRequest {
  action: PolicyAction;
  requester: Requester;
  targetKind: WorkTargetKind;
  targetBotId: string;
  orderKind?: WorkOrderKind;
  serverId?: string | null;
  hostLabel?: string;
  linkId?: string | null;
  linkAllow?: readonly ("dispatch" | "manage")[] | null;
  linkPolicy?: LinkPolicy | null;
  projectName?: string;
  env?: string;
  rootPath?: string | null;
  workspaceId?: string | null;
  workspaceName?: string;
  modeId?: string | null;
  requestedIntent?: PolicyIntent;
  title?: string;
  taskText?: string;
  extraBinding?: Record<string, string | null | undefined>;
  /** 调用方附带的用户已审批 `pg_*` 门禁 ID。 */
  approvalGateId?: string | null;
  chatId?: string | null;
  now?: string;
}

export type PolicyCheckOutcome =
  | {
      verdict: "allow";
      decision: PolicyDecision;
      auditId: string;
      payloadDigest: string;
      consumedGateId: string | null;
    }
  | {
      verdict: "deny";
      decision: PolicyDecision;
      auditId: string;
      payloadDigest: string;
    }
  | {
      verdict: "require_approval";
      decision: PolicyDecision;
      auditId: string;
      payloadDigest: string;
      order: WorkOrder;
      gate: WorkGate;
      reused: boolean;
    };

export interface DecidePolicyGateInput {
  gateId: string;
  decision: "approve" | "reject";
  by?: "user" | "coordinator";
  note?: string | null;
  now?: string;
}

export interface DecidePolicyGateResult {
  order: WorkOrder;
  gate: WorkGate;
  alreadyResolved: boolean;
  auditId: string | null;
}

export interface PendingPolicyApprovalItem {
  gate: WorkGate;
  order: WorkOrder;
}

function actorFromRequester(requester: Requester): { kind: string; id: string } {
  switch (requester.kind) {
    case "bot":
      return { kind: "bot", id: `${requester.botId}:${requester.agentId}` };
    case "routine":
      return { kind: "routine", id: requester.routineId };
    case "user":
      return { kind: "user", id: "user" };
  }
}

function approvalQuestion(input: {
  action: PolicyAction;
  projectName: string;
  hostLabel: string;
  envTier: PolicyEnvTier;
  workspaceName: string;
  summary: string;
}): string {
  const target = input.projectName
    ? `${input.projectName}@${input.envTier || input.hostLabel || "host"}`
    : input.hostLabel || input.envTier;
  const ws = input.workspaceName ? ` (${input.workspaceName})` : "";
  return foldText(
    redactSecrets(`Approve ${input.action} on ${target}${ws}: ${input.summary}`),
    600,
  );
}

/**
 * 基于 `ControlPlaneStore` 实现的分布式策略引擎。
 * 强制执行生产环境写操作审批门禁、与载荷摘要绑定的一次性授权消费及不可变 SQLite 审计日志。
 */
export class PolicyEngine {
  constructor(private readonly store: ControlPlaneStore) {}

  /** 抽取审计日志中与请求和请求方相关的公共字段，减少各判定分支的重复拼接。 */
  private auditBase(
    request: PolicyCheckRequest,
    actor: { kind: string; id: string },
    payloadDigest: string,
    now: string,
  ) {
    return {
      action: request.action,
      actorKind: actor.kind,
      actorId: actor.id,
      serverId: request.serverId,
      hostLabel: request.hostLabel,
      linkId: request.linkId,
      projectName: request.projectName,
      workspaceId: request.workspaceId,
      payloadDigest,
      createdAt: now,
    };
  }

  /**
   * 对分布式工作请求执行策略判定：
   * 校验传入的 `approvalGateId`（防篡改摘要 + 意图匹配 + 一次性消费），
   * 在需要人工审批时按请求方、意图与载荷去重生成 `policy_approval` 门禁，并落盘审计记录。
   */
  checkAndGate(request: PolicyCheckRequest): PolicyCheckOutcome {
    const now = request.now ?? new Date().toISOString();
    const actor = actorFromRequester(request.requester);
    const payloadDigest = computePolicyPayloadDigest({
      action: request.action,
      targetBotId: request.targetBotId,
      serverId: request.serverId,
      linkId: request.linkId,
      workspaceId: request.workspaceId,
      env: request.env,
      modeId: request.modeId,
      requestedIntent: request.requestedIntent ?? null,
      taskText: request.taskText,
      extra: request.extraBinding,
    });

    const baseline = evaluateWorkPolicy({
      action: request.action,
      env: request.env,
      hostLabel: request.hostLabel,
      projectName: request.projectName,
      workspaceName: request.workspaceName,
      rootPath: request.rootPath,
      linkAllow: request.linkAllow,
      linkPolicy: request.linkPolicy,
      modeId: request.modeId,
      requestedIntent: request.requestedIntent,
      taskText: request.taskText,
      hasApprovedGrant: false,
    });

    const denyWithAudit = (
      ruleId: string,
      reason: string,
      context: {
        orderId?: string | null;
        gateId?: string | null;
        decision?: PolicyDecision;
        metadata?: Record<string, unknown> | null;
      } = {},
    ): PolicyCheckOutcome => {
      const decision: PolicyDecision = {
        ...(context.decision ?? baseline),
        verdict: "deny",
        ruleId,
        reason,
      };
      const auditId = this.store.appendPolicyAudit({
        ...this.auditBase(request, actor, payloadDigest, now),
        orderId: context.orderId ?? null,
        gateId: context.gateId ?? null,
        verdict: "deny",
        ruleId,
        envTier: decision.envTier,
        intent: decision.effectiveIntent,
        reason,
        metadata: context.metadata ?? null,
      });
      return { verdict: "deny", decision, auditId, payloadDigest };
    };

    let verifiedGrantGate: WorkGate | null = null;
    if (request.approvalGateId) {
      const inspected = this.store.inspectPolicyGate(request.approvalGateId);
      if (!inspected || inspected.gate.kind !== "policy_approval") {
        return denyWithAudit(
          "policy.grant_not_found",
          `Approval gate "${request.approvalGateId}" does not exist or is not a policy_approval gate.`,
          {
            orderId: inspected?.gate.orderId ?? null,
            gateId: inspected?.gate.gateId ?? null,
            metadata: { suppliedGateId: request.approvalGateId },
          },
        );
      }
      const { gate, orderStatus, alreadyConsumed } = inspected;
      if (gate.status !== "resolved" || gate.resolution?.value !== "approve") {
        return denyWithAudit(
          "policy.grant_not_approved",
          `Approval gate "${request.approvalGateId}" is ${gate.status} and has not been approved.`,
          {
            orderId: gate.orderId,
            gateId: gate.gateId,
            metadata: { suppliedGateId: request.approvalGateId },
          },
        );
      }
      if (isTerminalWorkOrderStatus(orderStatus) || orderStatus === "blocked") {
        return denyWithAudit(
          "policy.grant_order_closed",
          `Approval gate "${request.approvalGateId}" belongs to work order ${gate.orderId} which is ${orderStatus} and can no longer be executed.`,
          {
            orderId: gate.orderId,
            gateId: gate.gateId,
            metadata: { suppliedGateId: request.approvalGateId },
          },
        );
      }
      const snapshot = gate.policySnapshot;
      if (!snapshot?.payloadDigest || snapshot.payloadDigest !== payloadDigest) {
        return denyWithAudit(
          "policy.grant_payload_mismatch",
          `Approval gate "${request.approvalGateId}" does not match this target or task payload.`,
          {
            orderId: gate.orderId,
            gateId: gate.gateId,
            metadata: { suppliedGateId: request.approvalGateId },
          },
        );
      }
      if (snapshot.intent && snapshot.intent !== baseline.effectiveIntent) {
        return denyWithAudit(
          "policy.grant_payload_mismatch",
          `Approval gate "${request.approvalGateId}" was approved for ${snapshot.intent} intent, not ${baseline.effectiveIntent}.`,
          {
            orderId: gate.orderId,
            gateId: gate.gateId,
            metadata: { suppliedGateId: request.approvalGateId },
          },
        );
      }
      if (alreadyConsumed) {
        return denyWithAudit(
          "policy.grant_already_used",
          `Approval gate "${request.approvalGateId}" was already consumed by an earlier execution.`,
          {
            orderId: gate.orderId,
            gateId: gate.gateId,
            metadata: { suppliedGateId: request.approvalGateId },
          },
        );
      }
      verifiedGrantGate = gate;
    }

    const decision = evaluateWorkPolicy({
      action: request.action,
      env: request.env,
      hostLabel: request.hostLabel,
      projectName: request.projectName,
      workspaceName: request.workspaceName,
      rootPath: request.rootPath,
      linkAllow: request.linkAllow,
      linkPolicy: request.linkPolicy,
      modeId: request.modeId,
      requestedIntent: request.requestedIntent,
      taskText: request.taskText,
      hasApprovedGrant: verifiedGrantGate !== null,
    });

    if (decision.verdict === "allow") {
      const consumeGrant =
        verifiedGrantGate !== null && decision.ruleId === "policy.approved_grant";
      const consumedGateId = consumeGrant ? verifiedGrantGate!.gateId : null;
      const orderId = consumeGrant ? verifiedGrantGate!.orderId : null;
      const committed = this.store.commitPolicyAllow({
        consumeGate: consumeGrant
          ? {
              gateId: verifiedGrantGate!.gateId,
              orderId: verifiedGrantGate!.orderId,
              actorId: actor.id,
              now,
            }
          : null,
        audit: {
          ...this.auditBase(request, actor, payloadDigest, now),
          orderId,
          gateId: consumedGateId,
          verdict: "allow",
          ruleId: decision.ruleId,
          envTier: decision.envTier,
          intent: decision.effectiveIntent,
          reason: decision.reason,
        },
      });
      if (!committed.ok) {
        if (committed.reason === "already_used") {
          return denyWithAudit(
            "policy.grant_already_used",
            `Approval gate "${verifiedGrantGate!.gateId}" was already consumed by an earlier execution.`,
            {
              orderId: verifiedGrantGate!.orderId,
              gateId: verifiedGrantGate!.gateId,
              decision,
              metadata: { suppliedGateId: verifiedGrantGate!.gateId },
            },
          );
        }
        return denyWithAudit(
          "policy.grant_order_closed",
          `Approval gate "${verifiedGrantGate!.gateId}" is no longer valid for execution.`,
          {
            orderId: verifiedGrantGate!.orderId,
            gateId: verifiedGrantGate!.gateId,
            decision,
            metadata: { suppliedGateId: verifiedGrantGate!.gateId },
          },
        );
      }
      return {
        verdict: "allow",
        decision,
        auditId: committed.auditId,
        payloadDigest,
        consumedGateId,
      };
    }

    if (decision.verdict === "deny") {
      return denyWithAudit(decision.ruleId, decision.reason, { decision });
    }

    const summary = foldText(
      redactSecrets(request.title?.trim() || request.taskText?.trim() || request.action),
      200,
    );
    const orderEnv = request.env?.trim() ? request.env.trim() : decision.envTier;
    const snapshot: PolicySnapshot = {
      action: request.action,
      linkId: request.linkId ?? null,
      serverId: request.serverId ?? null,
      hostLabel: request.hostLabel ?? "",
      projectName: request.projectName ?? "",
      env: orderEnv,
      envTier: decision.envTier,
      workspaceId: request.workspaceId ?? null,
      workspaceName: request.workspaceName ?? "",
      modeId: request.modeId ?? null,
      intent: decision.effectiveIntent,
      taskSummary: foldText(redactSecrets(request.taskText ?? summary), 2000),
      payloadDigest,
    };
    const question = approvalQuestion({
      action: request.action,
      projectName: request.projectName ?? "",
      hostLabel: request.hostLabel ?? "",
      envTier: decision.envTier,
      workspaceName: request.workspaceName ?? "",
      summary,
    });

    const result = this.store.findOrCreatePolicyApprovalGate({
      targetBotId: request.targetBotId,
      requester: request.requester,
      payloadDigest,
      intent: decision.effectiveIntent,
      createOrder: {
        kind: request.orderKind ?? "dispatch",
        objective: summary,
        context: redactSecrets(request.taskText ?? "").slice(0, 16_000),
        requester: request.requester,
        targetKind: request.targetKind,
        targetBotId: request.targetBotId,
        linkId: request.linkId ?? null,
        serverId: request.serverId ?? null,
        projectName: request.projectName ?? "",
        env: orderEnv,
        workspaceId: request.workspaceId ?? null,
        workspaceName: request.workspaceName ?? "",
        createdAt: now,
        updatedAt: now,
      },
      createGate: {
        kind: "policy_approval",
        question,
        options: ["Approve", "Reject"],
        policySnapshot: snapshot,
        chatId: request.chatId ?? null,
        delivery: {
          deliveryKey: `policy_approval:${payloadDigest.slice(0, 16)}`,
          channel: "coordinator_inbox",
          kind: "policy_approval_requested",
          targetBotId: request.targetBotId,
          targetChatId: request.chatId ?? null,
          subject: question,
          body: decision.reason,
        },
        now,
      },
      auditBase: {
        ...this.auditBase(request, actor, payloadDigest, now),
        verdict: "require_approval",
        ruleId: decision.ruleId,
        envTier: decision.envTier,
        intent: decision.effectiveIntent,
        reason: decision.reason,
      },
    });

    return {
      verdict: "require_approval",
      decision,
      auditId: result.auditId,
      payloadDigest,
      order: result.order,
      gate: result.gate,
      reused: result.reused,
    };
  }

  /** 批准或拒绝一条待审批 `policy_approval` 门禁，并记录用户审批审计。 */
  decideGate(input: DecidePolicyGateInput): DecidePolicyGateResult {
    const now = input.now ?? new Date().toISOString();
    const by = input.by ?? "user";
    return this.store.decidePolicyGate({
      gateId: input.gateId,
      decision: input.decision,
      by,
      note: input.note ?? null,
      now,
      buildAudit: ({ order, gate, snapshot }): PolicyAuditInsert => {
        const envTier: PolicyEnvTier =
          snapshot?.envTier ??
          normalizeEnvTier(
            snapshot?.env,
            snapshot?.hostLabel,
            snapshot?.workspaceName,
            snapshot?.projectName,
          );
        return {
          orderId: order.id,
          gateId: gate.gateId,
          action: input.decision === "approve" ? "gate_approve" : "gate_reject",
          verdict: input.decision === "approve" ? "allow" : "deny",
          ruleId: input.decision === "approve" ? "policy.user_approved" : "policy.user_rejected",
          envTier,
          intent: snapshot?.intent ?? "write",
          actorKind: by,
          actorId: by,
          serverId: snapshot?.serverId ?? order.serverId,
          hostLabel: snapshot?.hostLabel ?? "",
          linkId: snapshot?.linkId ?? order.linkId,
          projectName: snapshot?.projectName ?? order.projectName,
          workspaceId: snapshot?.workspaceId ?? order.workspaceId,
          payloadDigest: snapshot?.payloadDigest ?? sha256Hex(gate.gateId),
          reason:
            input.note?.trim() ||
            (input.decision === "approve"
              ? "User approved policy gate."
              : "User rejected policy gate."),
          createdAt: now,
        };
      },
    });
  }

  listPendingApprovals(filter: { botId?: string; env?: string } = {}): PendingPolicyApprovalItem[] {
    const gates = this.store.listPendingGates().filter((gate) => gate.kind === "policy_approval");
    const items: PendingPolicyApprovalItem[] = [];
    for (const gate of gates) {
      const order = this.store.getOrder(gate.orderId);
      if (!order) continue;
      // 审批门禁归属请求方 Bot（聊天所在方）；跨 Bot 的运维操作不归到目标 Bot 上。
      const ownerBotId = order.requester.kind === "bot" ? order.requester.botId : order.targetBotId;
      if (filter.botId && ownerBotId !== filter.botId) continue;
      if (filter.env) {
        const wantedTier = normalizeEnvTier(filter.env);
        const snapshot = gate.policySnapshot;
        const orderTier = normalizeEnvTier(
          order.env,
          snapshot?.env,
          snapshot?.hostLabel,
          order.workspaceName,
          snapshot?.workspaceName,
          order.projectName,
          snapshot?.projectName,
        );
        if (wantedTier !== orderTier) continue;
      }
      items.push({ gate, order });
    }
    return items;
  }

  listAuditLog(filter: PolicyAuditFilter = {}): PolicyAuditEntry[] {
    return this.store.listPolicyAudit(filter);
  }
}
