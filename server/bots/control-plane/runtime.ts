import { join } from "node:path";
import type { Dispatch } from "../../../shared/bots/projects";
import type { Receipt, Task } from "../../../shared/bots/tasks";
import type { HostPresence, WorkGate, WorkOrder } from "../../../shared/bots/work-orders";
import { pluginDataPath } from "../bot-home";
import { PolicyEngine } from "../policy/engine";
import type { RemoteHosts } from "../remote/hosts";
import { BotChatCacheService, type BotChatCacheOptions } from "./chat-cache";
import {
  projectDelegation,
  projectDispatch,
  projectLocalTask,
  type DelegationRecord,
} from "./evidence";
import { migrateLegacyControlPlane, type LegacyMigrationResult } from "./migrate-legacy";
import { HostPresenceService, type HostPresenceOptions } from "./presence";
import {
  ControlPlaneError,
  ControlPlaneStore,
  controlPlaneDbPath,
  type ListWorkOrdersFilter,
  type WorkGroupCounts,
} from "./store";

export interface ControlPlaneRuntimeOptions {
  dataDir?: string;
  dbPath?: string;
  presence?: HostPresenceOptions;
  chatCache?: BotChatCacheOptions;
}

export interface CheckoutNextReadyOrderInput {
  owner: string;
  ttlMs?: number;
  botId?: string;
  serverId?: string;
  env?: string;
  now?: Date;
}

export interface ControlPlaneSummary {
  countsByGroup: WorkGroupCounts;
  pendingPolicyApprovals: number;
  pendingWorkerGates: number;
  hostPresence: HostPresence[];
  legacyMigrated: boolean;
}

/** 明确视为通过的 policy_approval 决议值（大小写与首尾空白会被归一化）。 */
const POLICY_APPROVE_VALUES = new Set(["approve", "approved", "yes"]);
/** 明确视为拒绝的 policy_approval 决议值。 */
const POLICY_REJECT_VALUES = new Set(["reject", "rejected", "no"]);

/** 迁移未完成或失败期间缓冲的实时投影请求（按同类型主键合并为最新快照）。 */
type PendingSyncEntry =
  | { kind: "dispatch"; id: string; row: Dispatch }
  | { kind: "task"; id: string; task: Task; receipts: Map<string, Receipt> }
  | { kind: "delegation"; id: string; binding: DelegationRecord };

type MigrationPhase = "idle" | "pending" | "ready" | "failed";

/**
 * 统一控制面运行时门面：
 * 持有 `ControlPlaneStore`、`PolicyEngine`、`HostPresenceService`、`BotChatCacheService`，
 * 负责启动期旧版 JSON 零丢失迁移以及远端派发、本地任务与委派的实时投影同步。
 */
export class ControlPlaneRuntime {
  readonly store: ControlPlaneStore;
  readonly policy: PolicyEngine;
  readonly presence: HostPresenceService;
  readonly chatCache: BotChatCacheService;
  private readonly dataDir: string;
  private migration: Promise<LegacyMigrationResult> | null = null;
  private migrationPhase: MigrationPhase = "idle";
  private lastMigration: LegacyMigrationResult | null = null;
  /**
   * 迁移就绪（`ready`）前到达的实时投影请求。迁移成功后按到达顺序落盘，
   * 避免 `idle` / `pending` / `failed` 期间写入与旧版迁移交错造成覆盖或外键失败。
   */
  private pendingSyncs: PendingSyncEntry[] = [];
  /** 记录等待父订单落库的延迟依赖边：`missingParentOrderId -> Set<childOrderId>`。 */
  private readonly pendingTaskDeps = new Map<string, Set<string>>();

  constructor(options: ControlPlaneRuntimeOptions = {}) {
    this.dataDir = options.dataDir ?? pluginDataPath();
    const dbPath = options.dbPath ?? join(this.dataDir, "control-plane.sqlite");
    this.store = new ControlPlaneStore(options.dbPath ? dbPath : controlPlaneDbPath(this.dataDir));
    this.policy = new PolicyEngine(this.store);
    this.presence = new HostPresenceService(this.store, options.presence);
    this.chatCache = new BotChatCacheService(this.store, options.chatCache);
  }

  /**
   * 幂等执行先备份后导入的旧版 JSON 迁移，可安全重复调用。
   * 失败时不缓存 rejected promise，后续调用可重试且保留已缓冲的实时投影队列。
   */
  start(): Promise<LegacyMigrationResult> {
    if (this.migration) return this.migration;
    if (this.migrationPhase === "ready" && this.lastMigration) {
      return Promise.resolve(this.lastMigration);
    }
    this.migrationPhase = "pending";
    const running = migrateLegacyControlPlane(this.store, { dataDir: this.dataDir }).then(
      (result) => {
        this.lastMigration = result;
        this.migrationPhase = "ready";
        this.flushPendingSyncs();
        return result;
      },
      (error: unknown) => {
        this.migrationPhase = "failed";
        this.migration = null;
        console.error("toolkit-bots: legacy control-plane migration failed", error);
        throw error;
      },
    );
    this.migration = running;
    return running;
  }

  /** 在 `idle`、`pending`、`failed` 阶段均阻塞直接落库，统一进入缓冲队列。 */
  private isMigrationBlockingProjection(): boolean {
    return this.migrationPhase !== "ready";
  }

  private enqueueDispatch(row: Dispatch): void {
    const existing = this.pendingSyncs.find(
      (entry) => entry.kind === "dispatch" && entry.id === row.id,
    );
    if (existing && existing.kind === "dispatch") {
      existing.row = row;
      return;
    }
    this.pendingSyncs.push({ kind: "dispatch", id: row.id, row });
  }

  private enqueueTask(task: Task, receipts: readonly Receipt[]): void {
    const existing = this.pendingSyncs.find(
      (entry) => entry.kind === "task" && entry.id === task.taskId,
    );
    if (existing && existing.kind === "task") {
      existing.task = task;
      for (const receipt of receipts) existing.receipts.set(receipt.dispatchId, receipt);
      return;
    }
    const receiptMap = new Map<string, Receipt>();
    for (const receipt of receipts) receiptMap.set(receipt.dispatchId, receipt);
    this.pendingSyncs.push({ kind: "task", id: task.taskId, task, receipts: receiptMap });
  }

  private enqueueDelegation(binding: DelegationRecord): void {
    const existing = this.pendingSyncs.find(
      (entry) => entry.kind === "delegation" && entry.id === binding.key,
    );
    if (existing && existing.kind === "delegation") {
      existing.binding = binding;
      return;
    }
    this.pendingSyncs.push({ kind: "delegation", id: binding.key, binding });
  }

  /** 迁移成功后按到达顺序刷盘缓冲的投影请求；单条失败仅记录日志，不影响后续请求。 */
  private flushPendingSyncs(): void {
    if (this.store.closed) {
      this.pendingSyncs = [];
      return;
    }
    if (this.pendingSyncs.length === 0) return;
    const pending = this.pendingSyncs;
    this.pendingSyncs = [];
    for (const entry of pending) {
      try {
        if (entry.kind === "dispatch") this.syncRemoteDispatches([entry.row]);
        else if (entry.kind === "task")
          this.syncLocalTask(entry.task, [...entry.receipts.values()]);
        else this.syncDelegation(entry.binding);
      } catch (error) {
        console.error(
          `toolkit-bots: failed to project buffered ${entry.kind} ${entry.id} after migration`,
          error,
        );
      }
    }
  }

  /** 将远端派发账本（`projects/dispatches.json`）的实时变更投影到控制面 SQLite。 */
  syncRemoteDispatches(rows: readonly Dispatch[]): void {
    if (this.store.closed || rows.length === 0) return;
    if (this.isMigrationBlockingProjection()) {
      for (const row of rows) this.enqueueDispatch(row);
      return;
    }
    this.store.projectRemoteDispatches(rows.map((row) => projectDispatch(row)));
  }

  /**
   * 将本地编排任务（`tasks.json`）及其回执和 `dependsOn` 依赖边实时投影到控制面 SQLite。
   * 若前置父任务尚未落库，会登记延迟依赖并在父任务随后同步时自动补齐 `work_order_deps`。
   */
  syncLocalTask(task: Task, receipts: readonly Receipt[] = []): void {
    if (this.store.closed) return;
    if (this.isMigrationBlockingProjection()) {
      this.enqueueTask(task, receipts);
      return;
    }
    const projected = projectLocalTask(task, receipts);
    const { missingDepIds } = this.store.projectLocalTask(projected);
    for (const depId of missingDepIds) {
      const waitingChildren = this.pendingTaskDeps.get(depId) ?? new Set<string>();
      waitingChildren.add(projected.id);
      this.pendingTaskDeps.set(depId, waitingChildren);
    }
    const waiting = this.pendingTaskDeps.get(projected.id);
    if (waiting && waiting.size > 0) {
      this.pendingTaskDeps.delete(projected.id);
      for (const childOrderId of waiting) {
        this.store.syncOrderDeps(childOrderId, [projected.id]);
      }
    }
  }

  /** 将单条 Bot 委派（`delegations.json` / `handoff`）实时投影到控制面 SQLite。 */
  syncDelegation(binding: DelegationRecord): void {
    this.syncDelegations([binding]);
  }

  /** 批量将 Bot 委派记录实时投影到控制面 SQLite。 */
  syncDelegations(bindings: readonly DelegationRecord[]): void {
    if (this.store.closed || bindings.length === 0) return;
    if (this.isMigrationBlockingProjection()) {
      for (const binding of bindings) this.enqueueDelegation(binding);
      return;
    }
    this.store.projectDelegations(bindings.map((binding) => projectDelegation(binding)));
  }

  /**
   * 统一决议门禁入口：
   * `policy_approval` 路由至 `PolicyEngine.decideGate` 写入审计日志，
   * `worker_question` 路由至 `ControlPlaneStore.resolveGate`。
   */
  resolveGate(input: {
    gateId: string;
    value: string;
    note?: string | null;
    by?: "user" | "coordinator";
  }): { order: WorkOrder; gate: WorkGate; alreadyResolved: boolean } {
    const existing = this.store.getGate(input.gateId);
    if (existing?.kind === "policy_approval") {
      const normalized = input.value.trim().toLowerCase();
      let decision: "approve" | "reject";
      if (POLICY_APPROVE_VALUES.has(normalized)) {
        decision = "approve";
      } else if (POLICY_REJECT_VALUES.has(normalized)) {
        decision = "reject";
      } else {
        throw new ControlPlaneError(
          "INVALID_STATE",
          `Invalid policy gate decision "${input.value}": expected approve/approved/yes or reject/rejected/no.`,
        );
      }
      const result = this.policy.decideGate({
        gateId: input.gateId,
        decision,
        note: input.note,
        by: input.by,
      });
      return {
        order: result.order,
        gate: result.gate,
        alreadyResolved: result.alreadyResolved,
      };
    }
    const result = this.store.resolveGate({
      gateId: input.gateId,
      value: input.value,
      note: input.note,
      by: input.by,
    });
    return {
      order: result.order,
      gate: result.gate,
      alreadyResolved: result.alreadyResolved,
    };
  }

  /** 查询订单列表并附带不受 `statuses`/`limit`/`offset` 过滤的全量分组计数。 */
  listOrdersWithCounts(filter: ListWorkOrdersFilter = {}): {
    orders: WorkOrder[];
    countsByGroup: WorkGroupCounts;
  } {
    return this.store.listOrdersWithCounts(filter);
  }

  /** 按非状态、非分页筛选条件统计全量订单分组计数。 */
  countsByGroup(filter: ListWorkOrdersFilter = {}): WorkGroupCounts {
    return this.store.countsByGroup(filter);
  }

  /** 返回控制面总览摘要（在单事务内复用单次订单查询）。 */
  summary(botId?: string): ControlPlaneSummary {
    return this.store.getSummarySnapshot(botId);
  }

  /** 从控制面订单表统计每台主机当前的活跃远端 Agent 数量。 */
  activeRemoteAgentCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    if (this.store.closed) return counts;
    const activeOrders = this.store.listOrders({
      kinds: ["dispatch"],
      statuses: ["running", "waiting_approval"],
      includeBootstrap: false,
      limit: 500,
    });
    for (const order of activeOrders) {
      if (!order.serverId) continue;
      counts.set(order.serverId, (counts.get(order.serverId) ?? 0) + 1);
    }
    return counts;
  }

  /** 原子查找下一条 DAG 依赖已就绪的待执行订单，并为 `owner` 抢占排他租约。 */
  checkoutNextReadyOrder(input: CheckoutNextReadyOrderInput): WorkOrder | null {
    const now = input.now ?? new Date();
    const ttlMs = input.ttlMs ?? 60_000;
    const ready = this.store.listReadyOrders(
      {
        ...(input.botId ? { botId: input.botId } : {}),
        ...(input.serverId ? { serverId: input.serverId } : {}),
        ...(input.env ? { env: input.env } : {}),
      },
      now.getTime(),
    );
    for (const candidate of ready) {
      const result = this.store.acquireLease(candidate.id, input.owner, ttlMs, now);
      if (result.acquired) return result.order;
    }
    return null;
  }

  /** 通过 `RemoteHosts` 主动刷新主机在线状态，默认尊重打开的熔断器。 */
  refreshHostPresence(
    hosts: Pick<RemoteHosts, "list" | "use">,
    options: { force?: boolean } = {},
  ): Promise<HostPresence[]> {
    return this.presence.refreshAll(hosts, {
      force: options.force,
      activeRemoteAgentsByServer: this.activeRemoteAgentCounts(),
    });
  }

  /** 启动所有已注册主机的周期性后台在线探测。 */
  startPresenceProbe(hosts: Pick<RemoteHosts, "list" | "use">, hasApi: () => boolean): void {
    this.presence.start(hosts, hasApi, () => this.activeRemoteAgentCounts());
  }

  async close(): Promise<void> {
    await this.presence.stop();
    if (this.migration) {
      await this.migration.catch(() => {});
    }
    this.store.close();
  }
}
