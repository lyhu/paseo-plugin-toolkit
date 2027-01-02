import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  controlPlaneCreateOrderRpc,
  controlPlaneGateResolveRpc,
  controlPlaneGetOrderRpc,
  controlPlaneHostResetBreakerRpc,
  controlPlaneHostsListRpc,
  controlPlaneListOrdersRpc,
  controlPlaneOrderActionRpc,
  controlPlaneSummaryRpc,
} from "../../../shared/bots/rpc/control-plane";
import {
  policyAuditListRpc,
  policyDecideRpc,
  policyPendingListRpc,
} from "../../../shared/bots/rpc/policy";
import type { BotsHost } from "../host";
import type { Attach } from "./types";

export interface ControlPlaneRegistrationDeps {
  host: BotsHost;
  attach: Attach;
}

/**
 * 注册统一分布式工作控制面 RPC（`bots.control-plane.*`）与分布式策略 RPC（`bots.policy.*`）。
 */
export function registerControlPlane(
  server: PluginServerContext,
  { host, attach }: ControlPlaneRegistrationDeps,
): void {
  server.handle(controlPlaneListOrdersRpc, (input, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    // 分组计数始终基于非状态、非分页筛选后的全量订单，不受 statuses 与 limit/offset 影响。
    return cp.listOrdersWithCounts(input);
  });

  server.handle(controlPlaneGetOrderRpc, ({ orderId }, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    const detail = cp.store.getOrderDetail(orderId);
    const audit = detail ? cp.policy.listAuditLog({ orderId, limit: 100 }) : [];
    return { detail, audit };
  });

  server.handle(controlPlaneCreateOrderRpc, (input, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    return cp.store.createOrder({
      kind: input.kind,
      goalId: input.goalId ?? null,
      parentOrderId: input.parentOrderId ?? null,
      objective: input.objective,
      context: input.context,
      requester: input.requester ?? { kind: "user" },
      targetKind: input.targetKind,
      targetBotId: input.targetBotId,
      linkId: input.linkId ?? null,
      serverId: input.serverId ?? null,
      projectName: input.projectName,
      env: input.env,
      workspaceId: input.workspaceId ?? null,
      workspaceName: input.workspaceName,
      purpose: input.purpose,
      requestKey: input.requestKey ?? null,
      dependsOn: input.dependsOn,
      maxAttempts: input.maxAttempts,
    });
  });

  server.handle(controlPlaneOrderActionRpc, (input, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    switch (input.action) {
      case "accept": {
        const result = cp.store.acceptOrder(input.orderId, {
          by: input.by,
          evidence: input.evidence,
          note: input.note,
        });
        return { order: result.order, unblockedOrderIds: result.unblockedOrderIds };
      }
      case "block":
        return { order: cp.store.blockOrder(input.orderId, input.reason) };
      case "unblock":
        return { order: cp.store.unblockOrder(input.orderId) };
      case "cancel":
        return { order: cp.store.cancelOrder(input.orderId, input.reason) };
    }
  });

  server.handle(controlPlaneGateResolveRpc, (input, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    return cp.resolveGate({
      gateId: input.gateId,
      value: input.value,
      note: input.note,
      by: input.by,
    });
  });

  server.handle(controlPlaneSummaryRpc, ({ botId }, context) => {
    attach(context);
    return host.requireControlPlane().summary(botId);
  });

  server.handle(controlPlaneHostsListRpc, async ({ refresh, force }, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    const hosts =
      refresh && host.remoteServices && host.paseo
        ? await cp.refreshHostPresence(host.remoteServices.hosts, { force })
        : cp.presence.list();
    return {
      hosts,
      updatedAt: new Date().toISOString(),
    };
  });

  server.handle(controlPlaneHostResetBreakerRpc, ({ serverId }, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    return {
      host: cp.presence.resetBreaker(serverId),
    };
  });

  server.handle(policyPendingListRpc, (input, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    return {
      approvals: cp.policy.listPendingApprovals({
        ...(input.botId ? { botId: input.botId } : {}),
        ...(input.env ? { env: input.env } : {}),
      }),
    };
  });

  server.handle(policyDecideRpc, ({ gateId, decision, note }, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    const result = cp.policy.decideGate({ gateId, decision, note: note ?? null, by: "user" });
    return {
      gate: result.gate,
      order: result.order,
      alreadyResolved: result.alreadyResolved,
    };
  });

  server.handle(policyAuditListRpc, (input, context) => {
    attach(context);
    const cp = host.requireControlPlane();
    return { entries: cp.policy.listAuditLog(input) };
  });
}
