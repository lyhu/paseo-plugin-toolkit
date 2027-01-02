import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { foldText, redactSecrets } from "../../shared/bots/activity";
import type { Bot } from "../../shared/bots/bot";
import { approvalChatTarget } from "../../shared/bots/pending";
import type { PolicyVerdict } from "../../shared/bots/policy";
import {
  controlPlaneGetOrderRpc,
  controlPlaneHostResetBreakerRpc,
  controlPlaneHostsListRpc,
  controlPlaneListOrdersRpc,
  controlPlaneOrderActionRpc,
} from "../../shared/bots/rpc/control-plane";
import {
  policyDecideRpc,
  policyPendingListRpc,
  type PendingPolicyApproval,
} from "../../shared/bots/rpc/policy";
import { WORK_GROUPS, type WorkGroup } from "../../shared/bots/work-items";
import {
  isTerminalWorkOrderStatus,
  type ExecutionAdapter,
  type ExecutionRunState,
  type HostPresence,
  type HostPresenceStatus,
  type WorkOrder,
  type WorkOrderKind,
  type WorkOrderStatus,
  type WorkReceipt,
} from "../../shared/bots/work-orders";
import { confirmDialog, errorText } from "../ui/native";
import { ui } from "../ui/typography";
import { translate, useI18n, useT } from "./i18n";
import { formatRelativeTime } from "./i18n/format";
import { Button, SearchField, StatusBadge, type BadgeVariant } from "./panel/controls";
import type { WorkNavigation } from "./WorkItems";

type Colors = PluginTheme["colors"];

const ORDER_STATUS_LABELS: Record<WorkOrderStatus, string> = {
  ready: "Ready",
  running: "Running",
  waiting_approval: "Waiting for approval",
  waiting_gate: "Waiting for decision",
  awaiting_review: "Awaiting review",
  accepted: "Accepted",
  failed: "Failed",
  blocked: "Blocked",
  cancelled: "Cancelled",
};

const ORDER_KIND_LABELS: Record<WorkOrderKind, string> = {
  dispatch: "Remote agent",
  orchestrated: "Task",
  handoff: "Bot handoff",
};

const HOST_STATUS_LABELS: Record<HostPresenceStatus, string> = {
  online: "Online",
  offline: "Offline",
  degraded: "Degraded",
  unknown: "Unknown",
};

const VERDICT_LABELS: Record<PolicyVerdict, string> = {
  allow: "Allow",
  require_approval: "Require approval",
  deny: "Deny",
};

/** 工单详情里的执行器、运行状态与回执结果枚举，按界面语言显示而不是直接露出技术标识。 */
const EXECUTION_ADAPTER_LABELS: Record<ExecutionAdapter, string> = {
  local_bot: "Local bot",
  paseo_remote: "Remote Paseo",
  routine: "Routine",
};

const EXECUTION_STATE_LABELS: Record<ExecutionRunState, string> = {
  pending: "Pending",
  unknown: "Unknown",
  dispatched: "Dispatched",
  running: "Running",
  needs_input: "Needs input",
  host_offline: "Host offline",
  succeeded: "Succeeded",
  failed: "Failed",
  timed_out: "Timed out",
  interrupted: "Interrupted",
  stopped: "Stopped",
  lost: "Lost",
  abandoned: "Abandoned",
};

const RECEIPT_OUTCOME_LABELS: Record<WorkReceipt["outcome"], string> = {
  succeeded: "Succeeded",
  failed: "Failed",
};

/** 策略快照与审计记录里的操作名；未收录的新值保持原样。 */
const POLICY_ACTION_LABELS: Record<string, string> = {
  project_dispatch: "Project dispatch",
  project_followup: "Project followup",
  project_manage: "Project manage",
  project_create: "Project create",
  task_dispatch: "Task dispatch",
  bot_handoff: "Hand off to bot",
  delegate_task: "Delegate task",
};

/** 分组标签对应的服务端状态筛选，用于把当前分组透传给 orders.list。 */
const GROUP_STATUSES: Record<WorkGroup, readonly WorkOrderStatus[]> = {
  action: ["waiting_approval", "waiting_gate", "failed", "blocked"],
  active: ["ready", "running"],
  review: ["awaiting_review"],
  finished: ["accepted", "cancelled"],
};

const EMPTY_GROUP_COUNTS = { action: 0, active: 0, review: 0, finished: 0 };

function localizedEnum(locale: string, labels: Record<string, string>, value: string): string {
  return translate(locale, labels[value] ?? value);
}

/** 合并分页结果并按 id 去重，避免翻页期间列表刷新产生重复卡片。 */
function mergeOrderPages(pages: readonly { orders: readonly WorkOrder[] }[]): WorkOrder[] {
  const seen = new Set<string>();
  const merged: WorkOrder[] = [];
  for (const page of pages) {
    for (const order of page.orders) {
      if (seen.has(order.id)) continue;
      seen.add(order.id);
      merged.push(order);
    }
  }
  return merged;
}

function orderStatusVariant(status: WorkOrderStatus): BadgeVariant {
  switch (status) {
    case "failed":
      return "error";
    case "waiting_approval":
    case "waiting_gate":
    case "blocked":
      return "warning";
    case "accepted":
      return "success";
    default:
      return "muted";
  }
}

function hostStatusVariant(status: HostPresenceStatus): BadgeVariant {
  switch (status) {
    case "online":
      return "success";
    case "degraded":
      return "warning";
    case "offline":
      return "error";
    default:
      return "muted";
  }
}

function formatLocation(order: WorkOrder): string {
  return [
    order.projectName ? order.projectName + (order.env ? `@${order.env}` : "") : order.env,
    order.serverId,
    order.workspaceName,
  ]
    .filter(Boolean)
    .map((part) => foldText(redactSecrets(String(part)), 80))
    .join(" · ");
}

function formatApprovalLocation(approval: PendingPolicyApproval): string {
  const snap = approval.gate.policySnapshot;
  if (!snap) return formatLocation(approval.order);
  return [
    snap.projectName ? snap.projectName + (snap.env ? `@${snap.env}` : "") : snap.env,
    snap.hostLabel || snap.serverId,
    snap.workspaceName,
  ]
    .filter(Boolean)
    .map((part) => foldText(redactSecrets(String(part)), 80))
    .join(" · ");
}

/** 校验并按界面语言格式化熔断器恢复时间；无效时间返回 null，避免露出 Invalid Date。 */
function formatBreakerTime(iso: string | null | undefined, locale: string): string | null {
  if (!iso) return null;
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return null;
  const tag = locale.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
  return new Intl.DateTimeFormat(tag, { timeStyle: "short" }).format(timestamp);
}

const PAGE_SIZE = 30;

/**
 * 统一分布式工作控制面视图：
 * 1. 策略审批队列：支持就地批准或拒绝高风险写操作；
 * 2. 主机在线态与熔断器条带：支持按需探测主机与手动重置熔断；
 * 3. 统一工单台账：支持搜索、四分组标签筛选、生命周期操作及按需展开详情与审计记录。
 */
export function ControlPlaneView({
  colors,
  bots,
  compact,
  hostId,
  visible = true,
  onOpen,
}: Pick<WorkNavigation, "onOpen"> & {
  colors: Colors;
  bots: readonly Bot[];
  compact: boolean;
  hostId?: string;
  visible?: boolean;
}) {
  const tr = useT();
  const { locale } = useI18n();
  const queryClient = useQueryClient();

  const loadApprovals = useRpc(policyPendingListRpc);
  const decidePolicy = useRpc(policyDecideRpc);
  const loadHosts = useRpc(controlPlaneHostsListRpc);
  const resetBreaker = useRpc(controlPlaneHostResetBreakerRpc);
  const loadOrders = useRpc(controlPlaneListOrdersRpc);
  const orderAction = useRpc(controlPlaneOrderActionRpc);

  const [search, setSearch] = useState("");
  // 防抖后的搜索词：输入停顿 200ms 后再发起服务端查询，避免逐字请求风暴。
  const [appliedSearch, setAppliedSearch] = useState("");
  const [group, setGroup] = useState<WorkGroup | "">("");
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [busyGate, setBusyGate] = useState<{
    gateId: string;
    decision: "approve" | "reject";
  } | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [busyResetServerId, setBusyResetServerId] = useState<string | null>(null);
  const [probingHosts, setProbingHosts] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === appliedSearch) return;
    const timer = setTimeout(() => setAppliedSearch(trimmed), 200);
    return () => clearTimeout(timer);
  }, [search, appliedSearch]);

  const approvalsQuery = useQuery({
    queryKey: ["paseo-bots", "control-plane", "policy-pending", hostId],
    enabled: visible,
    queryFn: () => loadApprovals({}),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const hostsQuery = useQuery({
    queryKey: ["paseo-bots", "control-plane", "hosts", hostId],
    enabled: visible,
    queryFn: () => loadHosts({}),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  // 工单列表：搜索、分组状态筛选与分页都透传给服务端，用 offset 增量加载更多，
  // 服务端同时返回不受 statuses 过滤的全量 countsByGroup。
  const ordersQuery = useInfiniteQuery({
    queryKey: ["paseo-bots", "control-plane", "orders", hostId, appliedSearch, group],
    enabled: visible,
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      loadOrders({
        query: appliedSearch || undefined,
        statuses: group ? [...GROUP_STATUSES[group]] : undefined,
        limit: PAGE_SIZE,
        offset: pageParam,
      }),
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPage.orders.length < PAGE_SIZE ? undefined : lastPageParam + lastPage.orders.length,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const botName = (botId: string) => bots.find((bot) => bot.id === botId)?.name ?? botId;
  const metaStyle = { fontSize: ui(12), color: colors.foregroundMuted };
  const sectionTitleStyle = {
    fontSize: ui(12),
    fontWeight: "600" as const,
    color: colors.foregroundMuted,
  };

  const invalidateControlPlane = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["paseo-bots", "control-plane"] }),
      queryClient.invalidateQueries({ queryKey: ["paseo-bots", "pending"] }),
    ]);
  };

  const handleDecision = async (gateId: string, decision: "approve" | "reject") => {
    if (busyGate) return;
    setActionError(null);
    setBusyGate({ gateId, decision });
    try {
      await decidePolicy({ gateId, decision });
      await invalidateControlPlane();
    } catch (error) {
      setActionError(tr("Couldn't submit decision: {{error}}", { error: errorText(error) }));
    } finally {
      setBusyGate(null);
    }
  };

  const handleProbeHosts = async () => {
    if (probingHosts) return;
    setActionError(null);
    setProbingHosts(true);
    try {
      const fresh = await loadHosts({ refresh: true });
      queryClient.setQueryData(["paseo-bots", "control-plane", "hosts", hostId], fresh);
    } catch (error) {
      setActionError(tr("Couldn't load control plane: {{error}}", { error: errorText(error) }));
    } finally {
      setProbingHosts(false);
    }
  };

  const handleResetBreaker = async (serverId: string) => {
    if (busyResetServerId) return;
    setActionError(null);
    setBusyResetServerId(serverId);
    try {
      await resetBreaker({ serverId });
      await queryClient.invalidateQueries({
        queryKey: ["paseo-bots", "control-plane", "hosts", hostId],
      });
    } catch (error) {
      setActionError(tr("Couldn't reset breaker: {{error}}", { error: errorText(error) }));
    } finally {
      setBusyResetServerId(null);
    }
  };

  const handleCancelOrder = async (order: WorkOrder) => {
    const confirmed = await confirmDialog({
      title: tr("Cancel work order?"),
      message: tr('Cancel "{{objective}}"? Its execution stops and cannot be resumed.', {
        objective: foldText(redactSecrets(order.objective), 120),
      }),
      confirmLabel: tr("Cancel order"),
      cancelLabel: tr("Keep running"),
      destructive: true,
    });
    if (!confirmed) return;
    await handleOrderAction(order.id, "cancel");
  };

  const handleOrderAction = async (orderId: string, action: "accept" | "unblock" | "cancel") => {
    if (busyOrderId) return;
    setActionError(null);
    setBusyOrderId(orderId);
    try {
      await orderAction(
        action === "accept" ? { action: "accept", orderId, by: "user" } : { action, orderId },
      );
      await invalidateControlPlane();
    } catch (error) {
      setActionError(tr("Couldn't update order: {{error}}", { error: errorText(error) }));
    } finally {
      setBusyOrderId(null);
    }
  };

  const approvals = approvalsQuery.data?.approvals ?? [];
  const hosts = hostsQuery.data?.hosts ?? [];
  const orderPages = ordersQuery.data?.pages ?? [];
  const orders = mergeOrderPages(orderPages);
  const counts = orderPages[0]?.countsByGroup ?? EMPTY_GROUP_COUNTS;
  const totalOrders = counts.action + counts.active + counts.review + counts.finished;

  const groupLabels = {
    action: tr("Needs attention"),
    active: tr("In progress"),
    review: tr("Ready to review"),
    finished: tr("Closed"),
  };

  const failedQuery = [approvalsQuery, hostsQuery, ordersQuery].find((query) => query.isError);
  const firstError =
    actionError ??
    (failedQuery
      ? tr("Couldn't load control plane: {{error}}", { error: errorText(failedQuery.error) })
      : null);

  const initialLoading =
    !approvalsQuery.data &&
    !hostsQuery.data &&
    !ordersQuery.data &&
    (approvalsQuery.isLoading || hostsQuery.isLoading || ordersQuery.isLoading);

  if (initialLoading) {
    return (
      <View style={{ padding: 24, alignItems: "center" }}>
        <ActivityIndicator color={colors.foregroundMuted} accessibilityLabel={tr("Loading…")} />
      </View>
    );
  }

  return (
    <View style={{ gap: 20 }}>
      {firstError ? (
        <View style={{ padding: 12, borderRadius: 10, backgroundColor: colors.surface1 }}>
          <Text style={{ fontSize: ui(12), color: colors.statusDanger }}>{firstError}</Text>
        </View>
      ) : null}

      {/* 1. 策略审批队列 */}
      <View style={{ gap: 8 }}>
        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
          <Text style={sectionTitleStyle}>
            {tr("Policy approvals")} ({approvals.length})
          </Text>
        </View>
        {approvals.length === 0 ? (
          <View
            style={{
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              gap: 4,
            }}
          >
            <Text style={{ fontSize: ui(13), color: colors.foreground }}>
              {tr("No pending policy approvals")}
            </Text>
            <Text style={metaStyle}>
              {tr("Production write actions paused by policy appear here for review.")}
            </Text>
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            {approvals.map((approval) => {
              const { gate, order } = approval;
              const isBusy = busyGate?.gateId === gate.gateId;
              const location = formatApprovalLocation(approval);
              const target = approvalChatTarget(order);
              const fallbackChatId = gate.chatId?.trim() || "";
              const chatTarget =
                order.requester.kind === "bot" && target
                  ? target.agentId
                    ? target
                    : fallbackChatId
                      ? { ...target, agentId: fallbackChatId }
                      : null
                  : null;
              return (
                <View
                  key={gate.gateId}
                  style={{
                    gap: 6,
                    padding: 12,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.statusWarning,
                    backgroundColor: colors.surface1,
                  }}
                >
                  <View
                    style={{
                      flexDirection: compact ? "column-reverse" : "row",
                      alignItems: compact ? "flex-start" : "center",
                      gap: 8,
                    }}
                  >
                    <Text
                      style={{
                        flex: compact ? undefined : 1,
                        fontSize: ui(14),
                        fontWeight: "500",
                        color: colors.foreground,
                      }}
                    >
                      {foldText(redactSecrets(gate.question), 240)}
                    </Text>
                    <StatusBadge
                      colors={colors}
                      label={tr("Waiting for approval")}
                      variant="warning"
                    />
                  </View>
                  <Text style={metaStyle}>
                    {[
                      botName(order.targetBotId),
                      gate.policySnapshot?.action
                        ? localizedEnum(locale, POLICY_ACTION_LABELS, gate.policySnapshot.action)
                        : null,
                      location,
                      formatRelativeTime(gate.createdAt, locale),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  {gate.policySnapshot?.taskSummary ? (
                    <Text style={metaStyle} numberOfLines={3}>
                      {foldText(redactSecrets(gate.policySnapshot.taskSummary), 320)}
                    </Text>
                  ) : null}
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
                    <Button
                      colors={colors}
                      size="xs"
                      variant="default"
                      label={
                        isBusy && busyGate?.decision === "approve"
                          ? tr("Approving…")
                          : tr("Approve")
                      }
                      disabled={Boolean(busyGate)}
                      loading={isBusy && busyGate?.decision === "approve"}
                      onPress={() => void handleDecision(gate.gateId, "approve")}
                      style={compact ? { minHeight: 44 } : undefined}
                    />
                    <Button
                      colors={colors}
                      size="xs"
                      variant="outline"
                      label={
                        isBusy && busyGate?.decision === "reject" ? tr("Rejecting…") : tr("Reject")
                      }
                      disabled={Boolean(busyGate)}
                      loading={isBusy && busyGate?.decision === "reject"}
                      onPress={() => void handleDecision(gate.gateId, "reject")}
                      style={compact ? { minHeight: 44 } : undefined}
                    />
                    {chatTarget ? (
                      <Button
                        colors={colors}
                        size="xs"
                        variant="ghost"
                        label={tr("Original chat")}
                        onPress={() => onOpen(chatTarget)}
                        style={compact ? { minHeight: 44 } : undefined}
                      />
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>

      {/* 2. 主机在线态与熔断器状态 */}
      <View style={{ gap: 8 }}>
        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
          <Text style={sectionTitleStyle}>
            {tr("Host presence")} ({hosts.length})
          </Text>
          <Button
            colors={colors}
            size="xs"
            variant="secondary"
            label={probingHosts ? tr("Probing…") : tr("Probe hosts")}
            loading={probingHosts}
            disabled={probingHosts}
            onPress={() => void handleProbeHosts()}
            style={compact ? { minHeight: 44 } : undefined}
          />
        </View>
        {hosts.length === 0 ? (
          <Text style={metaStyle}>{tr("No hosts recorded yet")}</Text>
        ) : (
          <View style={{ gap: 8 }}>
            {hosts.map((hostRow) => (
              <HostPresenceCard
                key={hostRow.serverId}
                colors={colors}
                host={hostRow}
                locale={locale}
                compact={compact}
                resetting={busyResetServerId === hostRow.serverId}
                resetBlocked={busyResetServerId !== null}
                onResetBreaker={() => void handleResetBreaker(hostRow.serverId)}
              />
            ))}
          </View>
        )}
      </View>

      {/* 3. 统一工单台账 */}
      <View style={{ gap: 10 }}>
        <Text style={sectionTitleStyle}>
          {tr("Work orders")} ({totalOrders})
        </Text>
        {orders.length === 0 && !appliedSearch && !group ? (
          <View
            style={{
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: colors.border,
              gap: 4,
            }}
          >
            <Text style={{ fontSize: ui(13), color: colors.foreground }}>
              {tr("No work orders yet")}
            </Text>
            <Text style={metaStyle}>
              {tr("Work orders from remote dispatches, local tasks and handoffs appear here.")}
            </Text>
          </View>
        ) : (
          <>
            <SearchField
              colors={colors}
              placeholder={tr("Find orders by objective, project, environment or ID")}
              value={search}
              onChangeText={(value) => {
                setSearch(value);
                setExpandedOrderId(null);
              }}
            />
            <View style={{ flexDirection: "row", gap: 4, flexWrap: "wrap" }}>
              {(["", ...WORK_GROUPS] as const).map((key) => {
                const count = key ? counts[key] : totalOrders;
                return (
                  <Button
                    key={key}
                    colors={colors}
                    size="xs"
                    label={(key ? groupLabels[key] : tr("All")) + " " + count}
                    variant={group === key ? "default" : "ghost"}
                    style={compact ? { minHeight: 44, paddingHorizontal: 6 } : undefined}
                    onPress={() => {
                      setGroup(key);
                      setExpandedOrderId(null);
                    }}
                  />
                );
              })}
            </View>
            {orders.length === 0 ? <Text style={metaStyle}>{tr("No matches")}</Text> : null}
            {orders.map((order) => {
              const isExpanded = expandedOrderId === order.id;
              const isBusy = busyOrderId === order.id;
              const location = formatLocation(order);
              return (
                <View
                  key={order.id}
                  style={{
                    gap: 6,
                    padding: 12,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <View
                    style={{
                      flexDirection: compact ? "column-reverse" : "row",
                      alignItems: compact ? "flex-start" : "center",
                      gap: 8,
                    }}
                  >
                    <Text
                      style={{
                        flex: compact ? undefined : 1,
                        fontSize: ui(14),
                        fontWeight: "500",
                        color: colors.foreground,
                      }}
                      numberOfLines={2}
                    >
                      {foldText(redactSecrets(order.objective), 240)}
                    </Text>
                    <StatusBadge
                      colors={colors}
                      label={translate(locale, ORDER_STATUS_LABELS[order.status])}
                      variant={orderStatusVariant(order.status)}
                    />
                  </View>
                  <Text style={metaStyle}>
                    {[
                      translate(locale, ORDER_KIND_LABELS[order.kind]),
                      botName(order.targetBotId),
                      location,
                      formatRelativeTime(order.updatedAt, locale),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                  <Text selectable style={metaStyle}>
                    {order.id}
                  </Text>
                  {order.blockedReason ? (
                    <Text style={{ ...metaStyle, color: colors.statusWarning }} numberOfLines={2}>
                      {foldText(redactSecrets(order.blockedReason), 240)}
                    </Text>
                  ) : null}
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                    <Button
                      colors={colors}
                      size="xs"
                      variant="secondary"
                      label={isExpanded ? tr("Hide details") : tr("Order details")}
                      onPress={() => setExpandedOrderId(isExpanded ? null : order.id)}
                      style={compact ? { minHeight: 44 } : undefined}
                    />
                    {order.status === "awaiting_review" ? (
                      <Button
                        colors={colors}
                        size="xs"
                        variant="default"
                        label={isBusy ? tr("Working…") : tr("Accept")}
                        disabled={Boolean(busyOrderId)}
                        loading={isBusy}
                        onPress={() => void handleOrderAction(order.id, "accept")}
                        style={compact ? { minHeight: 44 } : undefined}
                      />
                    ) : null}
                    {order.status === "blocked" ? (
                      <Button
                        colors={colors}
                        size="xs"
                        variant="secondary"
                        label={isBusy ? tr("Working…") : tr("Unblock")}
                        disabled={Boolean(busyOrderId)}
                        loading={isBusy}
                        onPress={() => void handleOrderAction(order.id, "unblock")}
                        style={compact ? { minHeight: 44 } : undefined}
                      />
                    ) : null}
                    {!isTerminalWorkOrderStatus(order.status) ? (
                      <Button
                        colors={colors}
                        size="xs"
                        variant="ghost"
                        label={tr("Cancel")}
                        disabled={Boolean(busyOrderId)}
                        onPress={() => void handleCancelOrder(order)}
                        style={compact ? { minHeight: 44 } : undefined}
                      />
                    ) : null}
                  </View>
                  {isExpanded ? (
                    <WorkOrderDetails
                      colors={colors}
                      hostId={hostId}
                      orderId={order.id}
                      updatedAt={order.updatedAt}
                    />
                  ) : null}
                </View>
              );
            })}
            {ordersQuery.hasNextPage ? (
              <Button
                colors={colors}
                label={tr("Show more")}
                loading={ordersQuery.isFetchingNextPage}
                disabled={ordersQuery.isFetchingNextPage}
                onPress={() => void ordersQuery.fetchNextPage()}
              />
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}

function HostPresenceCard({
  colors,
  host,
  locale,
  compact,
  resetting,
  resetBlocked,
  onResetBreaker,
}: {
  colors: Colors;
  host: HostPresence;
  locale: string;
  compact: boolean;
  resetting: boolean;
  /** 其他主机正在重置熔断时禁用按钮，避免点击被全局互斥守卫吞掉而无反馈。 */
  resetBlocked: boolean;
  onResetBreaker(): void;
}) {
  const tr = useT();
  const metaStyle = { fontSize: ui(12), color: colors.foregroundMuted };
  const breakerOpen = Boolean(host.nextScanAfter);
  const breakerTime = formatBreakerTime(host.nextScanAfter, locale);
  const canReset = breakerOpen || host.consecutiveFailures > 0;
  let breakerNotice: { text: string; color: string } | null = null;
  if (breakerTime) {
    breakerNotice = {
      text: tr("Circuit breaker open until {{time}} ({{count}} failures)", {
        time: breakerTime,
        count: host.consecutiveFailures,
      }),
      color: colors.statusDanger,
    };
  } else if (host.consecutiveFailures > 0) {
    breakerNotice = {
      text: tr("{{count}} consecutive failures", { count: host.consecutiveFailures }),
      color: colors.statusWarning,
    };
  }
  return (
    <View
      style={{
        gap: 6,
        padding: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: breakerOpen ? colors.statusDanger : colors.border,
      }}
    >
      <View
        style={{
          flexDirection: compact ? "column-reverse" : "row",
          alignItems: compact ? "flex-start" : "center",
          gap: 8,
        }}
      >
        <View
          style={{
            flex: compact ? undefined : 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Text style={{ fontSize: ui(14), fontWeight: "500", color: colors.foreground }}>
            {host.hostLabel || host.serverId}
          </Text>
          {host.isSelf ? <StatusBadge colors={colors} label={tr("Local")} variant="muted" /> : null}
        </View>
        <StatusBadge
          colors={colors}
          label={translate(locale, HOST_STATUS_LABELS[host.status])}
          variant={hostStatusVariant(host.status)}
        />
      </View>
      <Text style={metaStyle}>
        {[
          host.latencyMs !== null ? tr("{{ms}} ms", { ms: host.latencyMs }) : null,
          host.activeRemoteAgents > 0
            ? tr("{{count}} active", { count: host.activeRemoteAgents })
            : null,
          host.providers.length > 0
            ? tr("Providers: {{list}}", { list: host.providers.join(", ") })
            : null,
          formatRelativeTime(host.updatedAt, locale),
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      {breakerNotice ? (
        <Text style={{ ...metaStyle, color: breakerNotice.color }}>{breakerNotice.text}</Text>
      ) : null}
      {host.lastError ? (
        <Text style={{ ...metaStyle, color: colors.statusDanger }} numberOfLines={2}>
          {foldText(redactSecrets(host.lastError), 240)}
        </Text>
      ) : null}
      {canReset ? (
        <View style={{ flexDirection: "row", marginTop: 2 }}>
          <Button
            colors={colors}
            size="xs"
            variant="outline"
            label={resetting ? tr("Resetting…") : tr("Reset breaker")}
            loading={resetting}
            disabled={resetting || resetBlocked}
            onPress={onResetBreaker}
            style={compact ? { minHeight: 44 } : undefined}
          />
        </View>
      ) : null}
    </View>
  );
}

/** 按需拉取完整工单详情（执行记录、回执、依赖与策略审计记录）。 */
function WorkOrderDetails({
  colors,
  hostId,
  orderId,
  updatedAt,
}: {
  colors: Colors;
  hostId?: string;
  orderId: string;
  /** 列表中该工单的 updatedAt：变化时自动重新读取详情，与列表刷新保持同步。 */
  updatedAt?: string;
}) {
  const tr = useT();
  const { locale } = useI18n();
  const load = useRpc(controlPlaneGetOrderRpc);
  const query = useQuery({
    queryKey: ["paseo-bots", "control-plane", "order-detail", hostId, orderId, updatedAt],
    queryFn: () => load({ orderId }),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const style = { fontSize: ui(12), color: colors.foregroundMuted };
  if (query.isLoading) return <Text style={style}>{tr("Loading…")}</Text>;
  const detail = query.data?.detail;
  const audit = query.data?.audit ?? [];
  if (!detail) return <Text style={style}>{tr("Order details unavailable")}</Text>;

  return (
    <View
      style={{
        gap: 8,
        marginTop: 4,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      {detail.dependsOn.length > 0 ? (
        <Text selectable style={style}>
          {tr("Depends on: {{ids}}", { ids: detail.dependsOn.join(", ") })}
        </Text>
      ) : null}

      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: ui(12), fontWeight: "500", color: colors.foreground }}>
          {tr("Execution runs ({{count}})", { count: detail.runs.length })}
        </Text>
        {detail.runs.length === 0 ? (
          <Text style={style}>{tr("No runs recorded")}</Text>
        ) : (
          detail.runs.map((run) => (
            <Text key={run.runId} selectable style={style}>
              {foldText(
                redactSecrets(
                  [
                    `#${run.runIndex}`,
                    localizedEnum(locale, EXECUTION_ADAPTER_LABELS, run.adapter),
                    localizedEnum(locale, EXECUTION_STATE_LABELS, run.state),
                    run.hostLabel || run.serverId,
                    run.workspaceName,
                    run.stateReason,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ),
                320,
              )}
            </Text>
          ))
        )}
      </View>

      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: ui(12), fontWeight: "500", color: colors.foreground }}>
          {tr("Receipts ({{count}})", { count: detail.receipts.length })}
        </Text>
        {detail.receipts.length === 0 ? (
          <Text style={style}>{tr("No receipts recorded")}</Text>
        ) : (
          detail.receipts.map((receipt) => (
            <View key={receipt.id} style={{ gap: 2 }}>
              <Text selectable style={style}>
                {foldText(
                  redactSecrets(
                    `${localizedEnum(locale, RECEIPT_OUTCOME_LABELS, receipt.outcome)}: ${receipt.summary}`,
                  ),
                  400,
                )}
              </Text>
              {receipt.files.length > 0 ? (
                <Text selectable style={style}>
                  {tr("Files: {{files}}", { files: receipt.files.join(", ") })}
                </Text>
              ) : null}
              {receipt.evidence.length > 0 ? (
                <Text selectable style={style}>
                  {tr("Evidence: {{text}}", {
                    text: receipt.evidence
                      .map((entry) => {
                        const tag =
                          entry.verification === "runtime_verified"
                            ? tr("Runtime verified")
                            : tr("Self-reported");
                        return `[${tag}] ${foldText(redactSecrets(entry.text), 200)}`;
                      })
                      .join(" · "),
                  })}
                </Text>
              ) : null}
            </View>
          ))
        )}
      </View>

      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: ui(12), fontWeight: "500", color: colors.foreground }}>
          {tr("Policy audit ({{count}})", { count: audit.length })}
        </Text>
        {audit.length === 0 ? (
          <Text style={style}>{tr("No policy audit entries")}</Text>
        ) : (
          audit.map((entry) => (
            <Text key={entry.id} selectable style={style}>
              {foldText(
                redactSecrets(
                  [
                    translate(locale, VERDICT_LABELS[entry.verdict]),
                    localizedEnum(locale, POLICY_ACTION_LABELS, entry.action),
                    entry.envTier,
                    entry.ruleId,
                    entry.reason,
                    formatRelativeTime(entry.createdAt, locale),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ),
                360,
              )}
            </Text>
          ))
        )}
      </View>
    </View>
  );
}
