import type { BotsHost } from "../host";
import type { CircuitBreakerCheck, HostPresenceService } from "../control-plane/presence";
import type { PaseoApi } from "../../platform/paseo/types";

// 所有跨主机调用的统一入口：维护已知主机目录、在线状态、每台主机的缓存客户端，
// 以及因本插件自身连接关闭而导致的离线识别与恢复。

export type RemoteErrorKind =
  | "host_offline" // 对端主机已断开或不在线
  | "local_disconnected" // 本插件与本地 Paseo daemon 的连接已关闭
  | "transport" // 缓存的主机通道已失效；丢弃后重试
  | "outcome_unknown" // 请求已发出，但远端是否已受理未知
  | "key_conflict" // 幂等键被用于不同内容的请求
  | "not_found"
  | "other";

export interface HostEntry {
  serverId: string;
  label: string;
  self: boolean;
  status: string;
  error: string | null;
}

/** 带有稳定错误码的工具异常，便于调用方与模型据此决策。 */
export class RemoteError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(`[${code}] ${message}`);
  }
}

/** 为远端单次主机扫描加上超时熔断，避免单台挂起主机无限阻塞其余主机的巡检与对账。 */
export function withHostTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new RemoteError("HOST_OFFLINE", timeoutMessage));
    }, timeoutMs);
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

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function release(entry: Promise<PaseoApi>): void {
  void entry
    .then((client) => {
      const closable = client as unknown as { close?: () => unknown; dispose?: () => unknown };
      if (typeof closable.close === "function") return closable.close();
      if (typeof closable.dispose === "function") return closable.dispose();
      return undefined;
    })
    .catch(() => {});
}

export function isTransientRemoteError(kind: RemoteErrorKind): boolean {
  return (
    kind === "outcome_unknown" ||
    kind === "transport" ||
    kind === "host_offline" ||
    kind === "local_disconnected"
  );
}

/** 只有主机不可达、传输中断或结果未知才计入主机熔断；本机断开与应用/本机错误不算。 */
export function countsTowardHostBreaker(kind: RemoteErrorKind): boolean {
  return kind === "host_offline" || kind === "transport" || kind === "outcome_unknown";
}

export function classifyRemoteError(error: unknown): RemoteErrorKind {
  if (
    error instanceof RemoteError &&
    (error.code === "HOST_OFFLINE" || error.code === "host_offline")
  )
    return "host_offline";
  const text = message(error);
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "agent_request_key_conflict" || /agent_request_key_conflict/.test(text))
    return "key_conflict";
  if (
    code === "agent_request_outcome_unknown" ||
    code === "DAEMON_REQUEST_TIMEOUT" ||
    /outcome_unknown/i.test(text)
  )
    return "outcome_unknown";
  // The host answered with an error (DaemonRpcError): a definite refusal even when its text says
  // "timeout" (a provider that timed out starting). Only a missing answer leaves the outcome unknown.
  const answered = (error as { name?: unknown } | null)?.name === "DaemonRpcError";
  if (!answered && /timed? ?out|timeout/i.test(text)) return "outcome_unknown";
  if (/daemon client closed/i.test(text)) return "local_disconnected";
  if (
    /transport not connected|econnreset|econnrefused|epipe|socket hang up|connection reset|connection closed/i.test(
      text,
    )
  )
    return "transport";
  if (
    /\bhost\b.*\b(disconnected|offline|not online|unreachable)\b|paseo host is disconnected|no route to host|host .* not found/i.test(
      text,
    )
  )
    return "host_offline";
  if (/not found|no such|unknown agent/i.test(text)) return "not_found";
  return "other";
}

export class RemoteHosts {
  private readonly clients = new Map<string, Promise<PaseoApi>>();
  /** Settled value of each cached client promise, so a failed call drops only the client it used. */
  private readonly resolved = new WeakMap<Promise<PaseoApi>, PaseoApi>();
  /** 已由 `use` 记录过 presence 失败的错误对象，供外层 catch 避免重复计数。 */
  private readonly recordedFailures = new WeakSet<object>();
  private self: { serverId: string; label: string } | null = null;
  private readonly detach: () => void;

  constructor(
    private readonly host: Pick<BotsHost, "requirePaseo" | "onAttach">,
    private readonly presence?: HostPresenceService,
  ) {
    // A borrowed API replacing the fallback (or the reverse) invalidates every derived client.
    this.detach = host.onAttach(() => this.reset());
  }

  /** Checks the host's circuit breaker state when `HostPresenceService` is attached. */
  canScan(serverId: string): CircuitBreakerCheck {
    return (
      this.presence?.canScan(serverId) ?? {
        allowed: true,
        consecutiveFailures: 0,
        nextScanAfter: null,
        status: "unknown",
        lastError: null,
      }
    );
  }

  /** Records an external timeout/offline failure (e.g. `withHostTimeout`) into the host circuit breaker. */
  recordHostFailure(serverId: string, error: unknown, offline = true): void {
    this.presence?.recordFailure({ serverId, error, offline });
  }

  /** 记录一次主机采样成功（例如整组巡检全部成功时只记一次），关闭已打开的熔断。 */
  recordHostSuccess(serverId: string, latencyMs?: number): void {
    this.presence?.recordSuccess({ serverId, latencyMs });
  }

  /**
   * 判断该错误是否已由 `use` 记录为 presence 失败。
   * 外层 catch 只在返回 false 时补记，避免同一次失败被重复计数导致熔断提前打开。
   */
  hasRecordedFailure(error: unknown): boolean {
    return typeof error === "object" && error !== null && this.recordedFailures.has(error);
  }

  /** Updates cached active remote agent counts per server. */
  updateActiveRemoteAgents(countsByServer: ReadonlyMap<string, number>): void {
    this.presence?.updateActiveRemoteAgents(countsByServer);
  }

  dispose(): void {
    this.detach();
    this.reset();
  }

  reset(): void {
    const pending = [...this.clients.values()];
    this.clients.clear();
    this.self = null;
    for (const entry of pending) release(entry);
  }

  /** Forgets a host's cached client and releases it: a dropped client would otherwise keep its route and reconnect timer. */
  drop(serverId: string, used?: PaseoApi): void {
    const entry = this.clients.get(serverId);
    if (!entry || (used && this.resolved.get(entry) !== used)) return;
    this.clients.delete(serverId);
    release(entry);
  }

  async selfInfo(): Promise<{ serverId: string; label: string }> {
    if (!this.self) {
      const directory = await this.host.requirePaseo().hosts.list();
      if (!directory?.self?.serverId) throw new Error("Paseo didn't report this host's server id.");
      this.self = { serverId: directory.self.serverId, label: directory.self.label || "this host" };
    }
    return this.self;
  }

  async selfServerId(): Promise<string> {
    return (await this.selfInfo()).serverId;
  }

  /** This host first, then every registered host with its status. */
  async list(): Promise<HostEntry[]> {
    const directory = await this.host.requirePaseo().hosts.list();
    this.self = { serverId: directory.self.serverId, label: directory.self.label || "this host" };
    const entries: HostEntry[] = [
      {
        serverId: directory.self.serverId,
        label: this.self.label,
        self: true,
        status: "online",
        error: null,
      },
    ];
    for (const entry of directory.hosts) {
      if (entry.serverId === directory.self.serverId) continue;
      // Before the first handshake only the registration id is available for offline diagnostics.
      const serverId = entry.serverId ?? entry.registrationId;
      entries.push({
        serverId,
        label: entry.label || entry.targetDescription || serverId,
        self: false,
        status: entry.enabled ? entry.status : "disabled",
        error: entry.error?.message ?? null,
      });
    }
    this.presence?.syncFromDirectory(entries);
    return entries;
  }

  async entry(serverId: string): Promise<HostEntry | null> {
    return (await this.list()).find((entry) => entry.serverId === serverId) ?? null;
  }

  /** The API for a host: this plugin's own for this host, a cached host client for others. */
  async api(serverId: string): Promise<PaseoApi> {
    const paseo = this.host.requirePaseo();
    if (serverId === (await this.selfServerId())) return paseo;
    let client = this.clients.get(serverId);
    if (!client) {
      client = paseo.hosts.client(serverId) as Promise<PaseoApi>;
      const pending = client;
      pending.then(
        (value) => this.resolved.set(pending, value),
        () => {
          if (this.clients.get(serverId) === pending) this.clients.delete(serverId);
        },
      );
      this.clients.set(serverId, client);
    }
    return client;
  }

  /** Runs work against an online host; a stale channel is dropped so the next call reconnects. */
  async use<T>(
    serverId: string,
    work: (api: PaseoApi) => Promise<T>,
    options: {
      checkOnline?: boolean;
      respectBreaker?: boolean;
      /** 设为 false 时由调用方自行记录 presence 结果（例如 probeHost 自己记录探测成败）。 */
      recordPresence?: boolean;
    } = {},
  ): Promise<T> {
    if (options.respectBreaker && this.presence) {
      const check = this.presence.canScan(serverId);
      if (!check.allowed) {
        throw new RemoteError(
          "HOST_OFFLINE",
          `Host ${serverId} circuit breaker is open until ${check.nextScanAfter ?? "later"}${check.lastError ? ` (${check.lastError})` : ""}.`,
        );
      }
    }
    if (options.checkOnline !== false) {
      const entry = await this.entry(serverId);
      if (!entry)
        throw new RemoteError(
          "HOST_OFFLINE",
          `Host ${serverId} isn't registered on this Paseo. Add it with "paseo host add" on this machine.`,
        );
      if (entry.status !== "online")
        throw new RemoteError(
          "HOST_OFFLINE",
          `Host ${entry.label} is ${entry.status}${entry.error ? ` (${entry.error})` : ""}.`,
        );
    }
    let used: PaseoApi | undefined;
    const started = Date.now();
    try {
      used = await this.api(serverId);
      const value = await work(used);
      if (options.recordPresence !== false) {
        this.presence?.recordSuccess({ serverId, latencyMs: Date.now() - started });
      }
      return value;
    } catch (error) {
      const kind = classifyRemoteError(error);
      // Only drop the client this call used, not a fresh one another call already reconnected.
      if (kind === "transport" || kind === "host_offline") this.drop(serverId, used);
      if (options.recordPresence !== false && countsTowardHostBreaker(kind)) {
        this.presence?.recordFailure({
          serverId,
          error,
          offline: kind === "host_offline",
        });
        if (typeof error === "object" && error !== null) this.recordedFailures.add(error);
      }
      throw error;
    }
  }
}
