import { redactSecrets } from "../../../shared/bots/activity";
import { providerEntries } from "../../../shared/bots/providers";
import {
  HostPresenceSchema,
  type HostPresence,
  type HostPresenceStatus,
} from "../../../shared/bots/work-orders";
import type { PaseoApi } from "../../platform/paseo/types";
import type { HostEntry, RemoteHosts } from "../remote/hosts";
import { PROJECTION_LIMITS, truncateText } from "./evidence";
import type { ControlPlaneStore } from "./store";

export interface HostPresenceOptions {
  /** 连续失败达到该阈值后打开熔断器（默认 3）。 */
  openThreshold?: number;
  /** 熔断器打开后的初始退避时长（默认 15_000 ms）。 */
  baseBackoffMs?: number;
  /** 连续失败指数退避的上限时长（默认 300_000 ms）。 */
  maxBackoffMs?: number;
  /** 单台主机主动探测的超时时长（默认 5_000 ms）。 */
  probeTimeoutMs?: number;
  /** 后台定期刷新间隔（默认 60_000 ms）。 */
  refreshIntervalMs?: number;
  /** 供确定性测试注入的时钟。 */
  now?: () => number;
}

interface RefreshOptions {
  force?: boolean;
  activeRemoteAgentsByServer?: ReadonlyMap<string, number>;
}

export interface CircuitBreakerCheck {
  allowed: boolean;
  consecutiveFailures: number;
  nextScanAfter: string | null;
  status: HostPresenceStatus;
  lastError: string | null;
}

const BACKGROUND_ERROR_LOG_INTERVAL_MS = 60_000;
const HOST_PROVIDER_LIMIT = 100;

function normalizeHostStatus(raw: string): HostPresenceStatus {
  const lower = raw.trim().toLowerCase();
  if (lower === "online") return "online";
  if (lower === "offline" || lower === "disabled" || lower === "disconnected" || lower === "error")
    return "offline";
  if (lower === "degraded") return "degraded";
  return "unknown";
}

function normalizeProviders(providers: readonly string[]): string[] {
  return [
    ...new Set(providers.map((item) => truncateText(item, HOST_PROVIDER_LIMIT)).filter(Boolean)),
  ].slice(0, 50);
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    timer.unref?.();
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function safeErrorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return redactSecrets(raw).slice(0, 1000);
}

/**
 * 管理 SQLite `host_presence_cache` 表与按主机隔离的熔断器：
 * - 持久化主机状态、探测延迟、可用 provider 与活跃远端 Agent 数量；
 * - 连续失败达到 `openThreshold` 后打开熔断器并按指数退避冷却，
 *   避免失联或挂死主机在每轮巡检中反复消耗超时等待。
 */
export class HostPresenceService {
  private readonly openThreshold: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly probeTimeoutMs: number;
  private readonly refreshIntervalMs: number;
  private readonly clock: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private probing: Promise<HostPresence[]> | null = null;
  /** 上次记录后台探测定时器错误的时间，用于限频避免持续失败时日志刷屏。 */
  private lastTimerErrorLogAt = -Infinity;
  /** 探测进行中收到的补跑请求（合并 force 与最新的 activeRemoteAgents 数据）。 */
  private queuedRefresh: RefreshOptions | null = null;
  private stopped = false;

  constructor(
    private readonly store: ControlPlaneStore,
    options: HostPresenceOptions = {},
  ) {
    this.openThreshold = Math.max(1, options.openThreshold ?? 3);
    this.baseBackoffMs = Math.max(50, options.baseBackoffMs ?? 15_000);
    this.maxBackoffMs = Math.max(this.baseBackoffMs, options.maxBackoffMs ?? 300_000);
    this.probeTimeoutMs = Math.max(100, options.probeTimeoutMs ?? 5_000);
    this.refreshIntervalMs = Math.max(1_000, options.refreshIntervalMs ?? 60_000);
    this.clock = options.now ?? (() => Date.now());
  }

  private nowIso(): string {
    return new Date(this.clock()).toISOString();
  }

  list(): HostPresence[] {
    if (this.store.closed) return [];
    return this.store.listHostPresence();
  }

  get(serverId: string): HostPresence | null {
    return this.list().find((row) => row.serverId === serverId) ?? null;
  }

  /** 判断当前是否允许对 `serverId` 发起后台扫描或探测。 */
  canScan(serverId: string, nowMs = this.clock()): CircuitBreakerCheck {
    const existing = this.get(serverId);
    if (!existing) {
      return {
        allowed: true,
        consecutiveFailures: 0,
        nextScanAfter: null,
        status: "unknown",
        lastError: null,
      };
    }
    const nextMs = existing.nextScanAfter ? Date.parse(existing.nextScanAfter) : Number.NaN;
    const allowed = Number.isNaN(nextMs) || nowMs >= nextMs;
    return {
      allowed,
      consecutiveFailures: existing.consecutiveFailures,
      nextScanAfter: existing.nextScanAfter,
      status: existing.status,
      lastError: existing.lastError,
    };
  }

  /** 在连续失败达到 `openThreshold` 后计算指数退避时长。 */
  computeBackoffMs(consecutiveFailures: number): number | null {
    if (consecutiveFailures < this.openThreshold) return null;
    const exponent = Math.min(16, consecutiveFailures - this.openThreshold);
    return Math.min(this.maxBackoffMs, this.baseBackoffMs * 2 ** exponent);
  }

  /**
   * 将 Paseo 主机目录（`paseo.hosts.list()`）原子投影到 `host_presence_cache`。
   * 保留已有探测延迟、provider 与熔断器状态（不论目录报告在线还是非在线，均不丢弃未关闭的失败计数/冷却窗口）。
   */
  syncFromDirectory(
    entries: readonly HostEntry[],
    activeRemoteAgentsByServer?: ReadonlyMap<string, number>,
  ): HostPresence[] {
    if (this.store.closed || entries.length === 0) return [];
    const now = this.nowIso();
    return this.store.updateHostPresenceBatch((existingById) => {
      const updated: HostPresence[] = [];
      for (const entry of entries) {
        const prev = existingById.get(entry.serverId);
        const directoryStatus = normalizeHostStatus(entry.status);
        const activeRemoteAgents = activeRemoteAgentsByServer
          ? (activeRemoteAgentsByServer.get(entry.serverId) ?? 0)
          : (prev?.activeRemoteAgents ?? 0);

        const directoryOnline = directoryStatus === "online";
        const hasFailures = Boolean(prev && prev.consecutiveFailures > 0);
        let status: HostPresenceStatus = directoryStatus;
        let consecutiveFailures = prev?.consecutiveFailures ?? 0;
        let nextScanAfter: string | null = prev?.nextScanAfter ?? null;
        let lastError: string | null = prev?.lastError ?? null;
        let lastSeenAt: string | null = prev?.lastSeenAt ?? null;

        if (directoryOnline) {
          if (hasFailures && prev) {
            // 已有探测/RPC 失败记录时保留 degraded/offline 与退避窗口，避免目录同步把失败计数覆盖成矛盾的 online。
            status = prev.status;
            consecutiveFailures = prev.consecutiveFailures;
            nextScanAfter = prev.nextScanAfter;
            lastError = prev.lastError;
          } else {
            status = "online";
            consecutiveFailures = 0;
            nextScanAfter = null;
            lastError = prev?.status === "offline" ? null : (prev?.lastError ?? null);
          }
          lastSeenAt = prev?.lastSeenAt ?? now;
        } else {
          // 目录非 online 时按目录状态记录，同时完整保留既有的熔断器失败计数与冷却截止时间。
          if (entry.error) {
            lastError = safeErrorText(entry.error);
          } else {
            lastError = prev?.lastError ?? `Host is ${entry.status}`;
          }
        }

        updated.push(
          HostPresenceSchema.parse({
            serverId: entry.serverId,
            hostLabel: truncateText(
              entry.label || prev?.hostLabel || entry.serverId,
              PROJECTION_LIMITS.runHostLabel,
            ),
            isSelf: entry.self,
            status,
            latencyMs: prev?.latencyMs ?? null,
            providers: normalizeProviders(prev?.providers ?? []),
            activeRemoteAgents,
            consecutiveFailures,
            nextScanAfter,
            lastError,
            lastSeenAt,
            updatedAt: now,
          }),
        );
      }
      return updated;
    });
  }

  /** 在单事务内记录探测或 RPC 成功，并关闭已打开的熔断器。 */
  recordSuccess(input: {
    serverId: string;
    hostLabel?: string;
    isSelf?: boolean;
    latencyMs?: number | null;
    providers?: readonly string[];
    activeRemoteAgents?: number;
  }): HostPresence | null {
    if (this.store.closed) return null;
    const now = this.nowIso();
    return this.store.mutateHostPresence(input.serverId, (prev) => {
      const latency =
        input.latencyMs !== undefined && input.latencyMs !== null
          ? Math.max(0, Math.round(input.latencyMs))
          : (prev?.latencyMs ?? null);
      return {
        serverId: input.serverId,
        hostLabel: truncateText(
          input.hostLabel || prev?.hostLabel || input.serverId,
          PROJECTION_LIMITS.runHostLabel,
        ),
        isSelf: input.isSelf ?? prev?.isSelf ?? false,
        status: "online",
        latencyMs: latency,
        providers: normalizeProviders(
          input.providers ? [...input.providers] : (prev?.providers ?? []),
        ),
        activeRemoteAgents: input.activeRemoteAgents ?? prev?.activeRemoteAgents ?? 0,
        consecutiveFailures: 0,
        nextScanAfter: null,
        lastError: null,
        lastSeenAt: now,
        updatedAt: now,
      };
    });
  }

  /**
   * 在单事务内记录探测或 RPC 失败、递增连续失败计数，并在达到 `openThreshold` 时开启指数退避熔断。
   */
  recordFailure(input: {
    serverId: string;
    hostLabel?: string;
    isSelf?: boolean;
    error: unknown;
    offline?: boolean;
  }): HostPresence | null {
    if (this.store.closed) return null;
    const nowMs = this.clock();
    const now = new Date(nowMs).toISOString();
    return this.store.mutateHostPresence(input.serverId, (prev) => {
      const failures = (prev?.consecutiveFailures ?? 0) + 1;
      const backoffMs = this.computeBackoffMs(failures);
      const nextScanAfter = backoffMs !== null ? new Date(nowMs + backoffMs).toISOString() : null;
      const status: HostPresenceStatus =
        input.offline || failures >= this.openThreshold ? "offline" : "degraded";
      return {
        serverId: input.serverId,
        hostLabel: truncateText(
          input.hostLabel || prev?.hostLabel || input.serverId,
          PROJECTION_LIMITS.runHostLabel,
        ),
        isSelf: input.isSelf ?? prev?.isSelf ?? false,
        status,
        latencyMs: prev?.latencyMs ?? null,
        providers: normalizeProviders(prev?.providers ?? []),
        activeRemoteAgents: prev?.activeRemoteAgents ?? 0,
        consecutiveFailures: failures,
        nextScanAfter,
        lastError: safeErrorText(input.error),
        lastSeenAt: prev?.lastSeenAt ?? null,
        updatedAt: now,
      };
    });
  }

  /** 在单事务内批量更新各主机的活跃远端 Agent 计数，不扰动熔断器状态。 */
  updateActiveRemoteAgents(countsByServer: ReadonlyMap<string, number>): void {
    if (this.store.closed) return;
    const now = this.nowIso();
    this.store.updateHostPresenceBatch((existingById) => {
      const changed: HostPresence[] = [];
      for (const row of existingById.values()) {
        const nextCount = countsByServer.get(row.serverId) ?? 0;
        if (row.activeRemoteAgents === nextCount) continue;
        changed.push({
          ...row,
          activeRemoteAgents: nextCount,
          updatedAt: now,
        });
      }
      return changed;
    });
  }

  /** 在单事务内手动重置主机熔断器，使下一次扫描/探测立即生效。 */
  resetBreaker(serverId: string): HostPresence | null {
    if (this.store.closed) return null;
    const now = this.nowIso();
    return this.store.mutateHostPresence(serverId, (prev) => {
      if (!prev) return null;
      return {
        ...prev,
        status: prev.status === "online" ? "online" : "unknown",
        consecutiveFailures: 0,
        nextScanAfter: null,
        lastError: null,
        updatedAt: now,
      };
    });
  }

  /** 主动探测单台主机的 RPC 连通性、延迟与可用 provider 列表。 */
  async probeHost(
    entry: HostEntry,
    api: PaseoApi,
    activeRemoteAgents?: number,
  ): Promise<HostPresence | null> {
    const started = this.clock();
    try {
      const snapshot = await withTimeout(
        api.providers.snapshot(),
        this.probeTimeoutMs,
        `Host ${entry.label} timed out during presence probe.`,
      );
      const latencyMs = Math.max(0, this.clock() - started);
      const entries = providerEntries(snapshot);
      const providers = normalizeProviders(
        entries
          .filter((item) => item && item.enabled !== false && item.status !== "unavailable")
          .map((item) => String(item.provider)),
      );
      return this.recordSuccess({
        serverId: entry.serverId,
        hostLabel: entry.label,
        isSelf: entry.self,
        latencyMs,
        providers,
        activeRemoteAgents,
      });
    } catch (error) {
      return this.recordFailure({
        serverId: entry.serverId,
        hostLabel: entry.label,
        isSelf: entry.self,
        error,
        offline: false,
      });
    }
  }

  /**
   * 列出所有已注册主机并并行探测在线主机；除非传入 `force: true`，否则跳过仍处于冷却期的熔断主机。
   */
  refreshAll(
    hosts: Pick<RemoteHosts, "list" | "use">,
    options: RefreshOptions = {},
  ): Promise<HostPresence[]> {
    if (this.probing) {
      const needsRerun = options.force === true || options.activeRemoteAgentsByServer !== undefined;
      if (needsRerun) {
        const pending = this.queuedRefresh;
        this.queuedRefresh = {
          force: Boolean(pending?.force || options.force),
          activeRemoteAgentsByServer:
            options.activeRemoteAgentsByServer ?? pending?.activeRemoteAgentsByServer,
        };
      }
      return this.probing;
    }
    this.probing = this.drainRefresh(hosts, options).finally(() => {
      this.probing = null;
    });
    return this.probing;
  }

  private async drainRefresh(
    hosts: Pick<RemoteHosts, "list" | "use">,
    initialOptions: RefreshOptions,
  ): Promise<HostPresence[]> {
    let options = initialOptions;
    for (;;) {
      const result = await this.runRefresh(hosts, options);
      if (!this.queuedRefresh) return result;
      options = this.queuedRefresh;
      this.queuedRefresh = null;
    }
  }

  private async runRefresh(
    hosts: Pick<RemoteHosts, "list" | "use">,
    options: RefreshOptions,
  ): Promise<HostPresence[]> {
    if (this.store.closed) return [];
    const entries = await hosts.list();
    this.syncFromDirectory(entries, options.activeRemoteAgentsByServer);

    await Promise.all(
      entries.map(async (entry) => {
        if (this.store.closed) return;
        const activeCount = options.activeRemoteAgentsByServer?.get(entry.serverId);
        if (entry.status !== "online") return;
        if (!options.force && !this.canScan(entry.serverId).allowed) {
          return;
        }
        try {
          await hosts.use(
            entry.serverId,
            (api) => this.probeHost(entry, api, activeCount).then(() => undefined),
            // probeHost 自行按探测成败记录 presence，禁止 hosts.use 重复计数或覆盖失败记录。
            { checkOnline: false, recordPresence: false },
          );
        } catch (error) {
          this.recordFailure({
            serverId: entry.serverId,
            hostLabel: entry.label,
            isSelf: entry.self,
            error,
            offline: true,
          });
        }
      }),
    );

    return this.list();
  }

  /** 启动周期性后台主机在线探测，重复调用幂等。 */
  start(
    hosts: Pick<RemoteHosts, "list" | "use">,
    hasApi: () => boolean,
    activeCounts?: () => ReadonlyMap<string, number>,
  ): void {
    this.stopped = false;
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.stopped || this.store.closed || !hasApi()) return;
      void this.refreshAll(hosts, {
        activeRemoteAgentsByServer: activeCounts?.(),
      }).catch((error: unknown) => {
        const nowMs = this.clock();
        if (nowMs - this.lastTimerErrorLogAt < BACKGROUND_ERROR_LOG_INTERVAL_MS) return;
        this.lastTimerErrorLogAt = nowMs;
        console.error("toolkit-bots: background host presence probe failed", error);
      });
    }, this.refreshIntervalMs);
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.queuedRefresh = null;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.probing?.catch(() => {});
  }
}
