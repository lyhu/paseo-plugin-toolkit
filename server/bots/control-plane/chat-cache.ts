import { BOT_LABEL } from "../../../shared/bots/bot";
import {
  ASKED_BY_LABEL,
  ASKED_IN_LABEL,
  HANDOFF_REQUEST_METADATA,
  handoffRequest,
} from "../../../shared/bots/handoff";
import type { PendingPermissionInput } from "../../../shared/bots/pending";
import { TASK_WORKER_LABEL } from "../../../shared/bots/tasks";
import { BotChatCacheRowSchema, type BotChatCacheRow } from "../../../shared/bots/work-orders";
import type { PaseoAgent } from "../../platform/paseo/types";
import type { ControlPlaneStore } from "./store";

const SYNC_META_PREFIX = "bot_chat_synced:";
/** 单个未完成扫描 token 的过期时间：超时视为失败/取消的扫描，自动清理。 */
const PENDING_SCAN_TTL_MS = 120_000;
/** 单个 Bot 同时挂起的扫描记录上限，避免异常路径无限堆积。 */
const MAX_PENDING_SCANS_PER_BOT = 8;
const CHAT_STATUS_MAX_LEN = 64;
const CHAT_TITLE_MAX_LEN = 500;

interface PendingScan {
  token: number;
  botId: string;
  startedAt: number;
}

export const DEFAULT_CHAT_CACHE_TTL_MS = 15_000;

export interface BotChatCacheOptions {
  /** 供确定性测试注入的时钟。 */
  now?: () => number;
}

export interface SyncBotAgentsOptions {
  /** 由 `beginScan(botId)` 返回的唯一扫描 token，用于精确绑定扫描起始时间。 */
  token?: number | null;
  /** 显式指定的扫描起始时间（优先于 token）。 */
  startedAt?: number | string;
}

export interface AgentLikeSnapshot {
  id: string;
  title?: string | null;
  status?: string;
  archivedAt?: string | null;
  requiresAttention?: boolean;
  labels?: Record<string, string>;
  metadata?: Record<string, unknown>;
  pendingPermissions?: ReadonlyArray<{
    id: string;
    title?: string | null;
    name?: string | null;
    description?: string | null;
  }>;
  updatedAt?: string;
}

/** 将状态文本规范化并截断至 Schema 允许的 64 字符上限。 */
function normalizeChatStatus(raw: string | undefined): string {
  const value = raw && raw.length > 0 ? raw : "idle";
  return value.length > CHAT_STATUS_MAX_LEN ? value.slice(0, CHAT_STATUS_MAX_LEN) : value;
}

/** 将输入时间戳解析为毫秒数值（非法或缺失时返回 null）。 */
function parseTimestampMs(value: number | string | null | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.length > 0) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

/** 将时间戳规范化为标准 UTC ISO 字符串，保证存储格式统一。 */
function normalizeIsoTimestamp(value: string | null | undefined, fallbackIso: string): string {
  const ms = parseTimestampMs(value);
  return ms !== null ? new Date(ms).toISOString() : fallbackIso;
}

/**
 * 维护 SQLite `bot_chat_cache` 表，为本地 Bot 待处理权限聚合与工作索引提供带 TTL 的事件驱动快路径：
 * - 全量实时扫描写入快照并在 `control_plane_meta` 中记录按 Bot 隔离的同步水位；
 * - 生命周期钩子（`open.before`、`permission.before`、`turn.before`、`turn.after`、`archive.after`）
 *   在全量扫描间隙单事务增量维护单条会话记录；
 * - 当缓存未过期时，`readFreshBot(botId, maxAgeMs)` 可在不触发 Paseo IPC 的情况下毫秒级返回结果。
 */
export class BotChatCacheService {
  private readonly clock: () => number;
  /** 以唯一 token 为键记录尚未完成的全量扫描，避免并发扫描相互覆盖或错配。 */
  private readonly pendingScans = new Map<number, PendingScan>();
  private nextScanToken = 0;

  constructor(
    private readonly store: ControlPlaneStore,
    options: BotChatCacheOptions = {},
  ) {
    this.clock = options.now ?? (() => Date.now());
  }

  /** 清理已超时的扫描记录，并按 `botId` 限制最大挂起数量。 */
  private prunePendingScans(botId: string, nowMs: number): PendingScan[] {
    const matching: PendingScan[] = [];
    for (const [token, scan] of this.pendingScans) {
      if (nowMs - scan.startedAt > PENDING_SCAN_TTL_MS) {
        this.pendingScans.delete(token);
      } else if (scan.botId === botId) {
        matching.push(scan);
      }
    }
    return matching;
  }

  /**
   * 为一次缓存未命中登记独立扫描起始 `token`。
   * 调用方在扫描完成后通过 `syncBotAgents(botId, agents, { token })` 消费该 token，
   * 或在扫描失败/取消时调用 `cancelScan(botId, token)` 精确清理。
   */
  beginScan(botId: string): number | null {
    if (this.store.closed) return null;
    const nowMs = this.clock();
    const existing = this.prunePendingScans(botId, nowMs);
    while (existing.length >= MAX_PENDING_SCANS_PER_BOT) {
      const oldest = existing.shift()!;
      this.pendingScans.delete(oldest.token);
    }
    const token = ++this.nextScanToken;
    this.pendingScans.set(token, { token, botId, startedAt: nowMs });
    return token;
  }

  /** 清理未消费的扫描 token；传入 `token` 时只移除指定记录，缺省时清理该 Bot 全部挂起扫描。 */
  cancelScan(botId: string, token?: number | null): void {
    if (token !== undefined && token !== null) {
      const scan = this.pendingScans.get(token);
      if (scan && scan.botId === botId) {
        this.pendingScans.delete(token);
      }
      return;
    }
    for (const [key, scan] of this.pendingScans) {
      if (scan.botId === botId) this.pendingScans.delete(key);
    }
  }

  /**
   * 解析扫描起始时间：
   * 1. 显式传入的 `startedAt` 优先；
   * 2. 若提供了 `token`，按该 `token` 精确匹配并消费；
   * 3. 兼容未传 `token` 的既有调用方，按 `botId` 消费最早的未过期扫描记录；
   * 4. 均未命中时回退当前时钟。
   */
  private resolveScanStartedMs(
    botId: string,
    options?: number | string | SyncBotAgentsOptions,
  ): number {
    const normalized: SyncBotAgentsOptions =
      typeof options === "object" && options !== null ? options : { startedAt: options };
    const explicitMs = parseTimestampMs(normalized.startedAt);
    if (explicitMs !== null) {
      if (normalized.token !== undefined && normalized.token !== null) {
        this.cancelScan(botId, normalized.token);
      }
      return explicitMs;
    }
    const nowMs = this.clock();
    this.prunePendingScans(botId, nowMs);
    if (normalized.token !== undefined && normalized.token !== null) {
      const exact = this.pendingScans.get(normalized.token);
      if (exact && exact.botId === botId) {
        this.pendingScans.delete(normalized.token);
        return exact.startedAt;
      }
      return nowMs;
    }
    for (const [token, scan] of this.pendingScans) {
      if (scan.botId === botId) {
        this.pendingScans.delete(token);
        return scan.startedAt;
      }
    }
    return nowMs;
  }

  private nowIso(): string {
    return new Date(this.clock()).toISOString();
  }

  private syncMetaKey(botId: string): string {
    return `${SYNC_META_PREFIX}${botId}`;
  }

  /** 返回 `botId` 最近一次完整实时扫描的 ISO 时间戳，未同步时返回 null。 */
  lastSyncedAt(botId: string): string | null {
    if (this.store.closed) return null;
    return this.store.getMeta(this.syncMetaKey(botId));
  }

  /** 判断 `botId` 是否存在不超过 `maxAgeMs` 的新鲜缓存快照。 */
  isFresh(botId: string, maxAgeMs = DEFAULT_CHAT_CACHE_TTL_MS): boolean {
    if (this.store.closed || maxAgeMs <= 0) return false;
    const syncedAt = this.lastSyncedAt(botId);
    if (!syncedAt) return false;
    const syncedMs = Date.parse(syncedAt);
    if (Number.isNaN(syncedMs)) return false;
    return this.clock() - syncedMs < maxAgeMs;
  }

  /** 使指定 Bot（或全部 Bot）的同步水位失效，强制下次读取走实时扫描。 */
  invalidate(botId?: string): void {
    if (this.store.closed) return;
    if (botId) {
      this.cancelScan(botId);
      this.store.deleteMeta(this.syncMetaKey(botId));
    } else {
      this.pendingScans.clear();
      this.store.deleteMetaByPrefix(SYNC_META_PREFIX);
    }
  }

  /**
   * 原子替换 `botId` 的对话缓存快照并推进同步水位。
   * 扫描期间由 lifecycle 钩子增量写入的较新记录（`agent_updated_at > scanStartedAt`）
   * 不会被旧快照覆盖或删除；水位仅推进到扫描起始时间。
   */
  syncBotAgents(
    botId: string,
    agents: readonly AgentLikeSnapshot[],
    options?: number | string | SyncBotAgentsOptions,
  ): BotChatCacheRow[] {
    if (this.store.closed) return [];
    const scanStartedMs = this.resolveScanStartedMs(botId, options);
    const scanStartedAt = new Date(scanStartedMs).toISOString();
    const scanStartedEpochSec = scanStartedMs / 1000;
    const now = this.nowIso();

    // 按时间戳数值去重分页窗口中的同一 Agent，仅保留最新版本。
    const latest = new Map<string, { snapshot: AgentLikeSnapshot; updatedMs: number }>();
    for (const agent of agents) {
      const updatedMs = parseTimestampMs(agent.updatedAt) ?? -Infinity;
      const previous = latest.get(agent.id);
      if (previous && previous.updatedMs > updatedMs) continue;
      latest.set(agent.id, { snapshot: agent, updatedMs });
    }

    const candidateRows: BotChatCacheRow[] = [];
    for (const { snapshot: agent } of latest.values()) {
      const owner = agent.labels?.[BOT_LABEL];
      if (owner && owner !== botId) continue;
      const archived = Boolean(agent.archivedAt);
      const request = handoffRequest(agent.labels, agent.metadata);
      candidateRows.push(
        BotChatCacheRowSchema.parse({
          agentId: agent.id,
          botId,
          title: (agent.title ?? "").slice(0, CHAT_TITLE_MAX_LEN),
          status: normalizeChatStatus(agent.status),
          archived,
          unread: Boolean(agent.requiresAttention),
          pendingPermissions: archived
            ? []
            : (agent.pendingPermissions ?? []).map((permission) => ({
                id: permission.id,
                title: permission.title ?? null,
                name: permission.name ?? null,
                description: permission.description ?? null,
              })),
          handoffRequest: request,
          isTaskWorker: Boolean(agent.labels?.[TASK_WORKER_LABEL]),
          agentUpdatedAt: normalizeIsoTimestamp(agent.updatedAt, now),
          syncedAt: now,
        }),
      );
    }

    return this.store.syncBotChatCacheSnapshot({
      botId,
      rows: candidateRows,
      scanStartedAt,
      scanStartedEpochSec,
      metaKey: this.syncMetaKey(botId),
      metaUpdatedAt: now,
    });
  }

  /**
   * 当 `botId` 缓存新鲜时直接从 SQLite 返回待处理权限与 `WorkIndex` 视图；
   * 缓存未命中时返回 `null` 并自动登记扫描起点。
   */
  readFreshBot(
    botId: string,
    maxAgeMs = DEFAULT_CHAT_CACHE_TTL_MS,
  ): {
    permissions: PendingPermissionInput[];
    agents: PaseoAgent[];
    rows: BotChatCacheRow[];
  } | null {
    if (!this.isFresh(botId, maxAgeMs)) {
      if (maxAgeMs > 0) this.beginScan(botId);
      return null;
    }
    const rows = this.store.listBotChatCache(botId, false);
    const permissions: PendingPermissionInput[] = [];
    const agents: PaseoAgent[] = [];
    for (const row of rows) {
      for (const permission of row.pendingPermissions) {
        permissions.push({
          botId: row.botId,
          agentId: row.agentId,
          requestId: permission.id,
          title: permission.title ?? undefined,
          name: permission.name ?? undefined,
          description: permission.description ?? undefined,
        });
      }
      agents.push(cacheRowToAgentView(row));
    }
    return { permissions, agents, rows };
  }

  /** 响应 `agent.open.before` 的单条增量更新。 */
  onAgentOpened(
    botId: string,
    input: {
      agentId: string;
      title?: string | null;
      labels?: Record<string, string>;
      metadata?: Record<string, unknown>;
    },
  ): void {
    if (this.store.closed) return;
    const now = this.nowIso();
    this.store.updateBotChatCacheEntry(botId, input.agentId, (existing) => {
      const request =
        handoffRequest(input.labels, input.metadata) ?? existing?.handoffRequest ?? null;
      const isTaskWorker =
        Boolean(input.labels?.[TASK_WORKER_LABEL]) || (existing?.isTaskWorker ?? false);
      return {
        agentId: input.agentId,
        botId,
        title: (input.title ?? existing?.title ?? "").slice(0, CHAT_TITLE_MAX_LEN),
        status: normalizeChatStatus(existing?.status),
        archived: false,
        unread: existing?.unread ?? false,
        pendingPermissions: existing?.pendingPermissions ?? [],
        handoffRequest: request,
        isTaskWorker,
        agentUpdatedAt: now,
        syncedAt: now,
      };
    });
  }

  /** 响应 `agent.permission.before` 的单条增量更新。 */
  onPermissionRequested(
    botId: string,
    agentId: string,
    request: {
      id: string;
      title?: string | null;
      name?: string | null;
      description?: string | null;
    },
  ): void {
    if (this.store.closed) return;
    const now = this.nowIso();
    this.store.updateBotChatCacheEntry(botId, agentId, (existing) => {
      const current = existing?.pendingPermissions ?? [];
      const nextPermissions = current.some((item) => item.id === request.id)
        ? current
        : [
            ...current,
            {
              id: request.id,
              title: request.title ?? null,
              name: request.name ?? null,
              description: request.description ?? null,
            },
          ];
      return {
        agentId,
        botId,
        title: existing?.title ?? "",
        status: normalizeChatStatus(existing?.status ?? "running"),
        archived: false,
        unread: existing?.unread ?? false,
        pendingPermissions: nextPermissions,
        handoffRequest: existing?.handoffRequest ?? null,
        isTaskWorker: existing?.isTaskWorker ?? false,
        agentUpdatedAt: now,
        syncedAt: now,
      };
    });
  }

  /** 权限被生命周期钩子自动批准时的单条增量更新。 */
  onPermissionResolved(botId: string, agentId: string, requestId: string): void {
    if (this.store.closed) return;
    const now = this.nowIso();
    this.store.updateBotChatCacheEntry(botId, agentId, (existing) => {
      if (!existing) return null;
      return {
        ...existing,
        pendingPermissions: existing.pendingPermissions.filter((item) => item.id !== requestId),
        agentUpdatedAt: now,
        syncedAt: now,
      };
    });
  }

  /** 响应 `agent.turn.before` 的单条增量更新。 */
  onTurnStarted(botId: string, agent: { id: string; title?: string | null }): void {
    if (this.store.closed) return;
    const now = this.nowIso();
    this.store.updateBotChatCacheEntry(botId, agent.id, (existing) => ({
      agentId: agent.id,
      botId,
      title: (agent.title ?? existing?.title ?? "").slice(0, CHAT_TITLE_MAX_LEN),
      status: "running",
      archived: false,
      unread: false,
      pendingPermissions: existing?.pendingPermissions ?? [],
      handoffRequest: existing?.handoffRequest ?? null,
      isTaskWorker: existing?.isTaskWorker ?? false,
      agentUpdatedAt: now,
      syncedAt: now,
    }));
  }

  /** 响应 `agent.turn.after` 的单条增量更新（清除本轮次已处理的待审批权限）。 */
  onTurnEnded(botId: string, agent: { id: string; title?: string | null }): void {
    if (this.store.closed) return;
    const now = this.nowIso();
    this.store.updateBotChatCacheEntry(botId, agent.id, (existing) => ({
      agentId: agent.id,
      botId,
      title: (agent.title ?? existing?.title ?? "").slice(0, CHAT_TITLE_MAX_LEN),
      status: "idle",
      archived: existing?.archived ?? false,
      unread: existing?.unread ?? false,
      pendingPermissions: [],
      handoffRequest: existing?.handoffRequest ?? null,
      isTaskWorker: existing?.isTaskWorker ?? false,
      agentUpdatedAt: now,
      syncedAt: now,
    }));
  }

  /** 响应 `agent.archive.after` 的单条增量更新。 */
  onAgentArchived(botId: string, agentId: string, archivedAt?: string | null): void {
    if (this.store.closed) return;
    const nowIso = this.nowIso();
    const updatedAt = normalizeIsoTimestamp(archivedAt, nowIso);
    this.store.updateBotChatCacheEntry(botId, agentId, (existing) => ({
      agentId,
      botId,
      title: existing?.title ?? "",
      status: "closed",
      archived: true,
      unread: false,
      pendingPermissions: [],
      handoffRequest: existing?.handoffRequest ?? null,
      isTaskWorker: existing?.isTaskWorker ?? false,
      agentUpdatedAt: updatedAt,
      syncedAt: nowIso,
    }));
  }
}

/** 将缓存行投影回 `WorkIndex` 消费的最小 `PaseoAgent` 视图。 */
export function cacheRowToAgentView(row: BotChatCacheRow): PaseoAgent {
  const labels: Record<string, string> = { [BOT_LABEL]: row.botId };
  const metadata: Record<string, unknown> = {};
  if (row.handoffRequest) {
    labels[ASKED_BY_LABEL] = row.handoffRequest.requesterBotId;
    labels[ASKED_IN_LABEL] = row.handoffRequest.requesterAgentId;
    metadata[HANDOFF_REQUEST_METADATA] = row.handoffRequest;
  }
  if (row.isTaskWorker) {
    labels[TASK_WORKER_LABEL] = "cached";
  }
  return {
    id: row.agentId,
    title: row.title,
    status: row.status,
    archivedAt: row.archived ? row.agentUpdatedAt : null,
    requiresAttention: row.unread,
    labels,
    metadata,
    pendingPermissions: row.pendingPermissions,
    updatedAt: row.agentUpdatedAt,
  } as unknown as PaseoAgent;
}
