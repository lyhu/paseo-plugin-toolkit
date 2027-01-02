import { foldText } from "../../../shared/bots/activity";
import { BOT_LABEL } from "../../../shared/bots/bot";
import {
  DISPATCH_LABEL,
  ORIGIN_LABEL,
  isActiveDispatch,
  type Activity,
  type Dispatch,
} from "../../../shared/bots/projects";
import { readChatReply } from "../chat-inspection";
import type { BotsHost } from "../host";
import type { PaseoApi } from "../../platform/paseo/types";
import {
  classifyRemoteError,
  countsTowardHostBreaker,
  isTransientRemoteError,
  withHostTimeout,
  type RemoteHosts,
} from "./hosts";
import {
  canRecoverLost,
  nextState,
  recoverLost,
  reportable,
  withReport,
  type AgentView,
  type Observation,
} from "./states";
import type { DispatchStore } from "./stores";

// Keeps the dispatch ledger in step with the hosts and tells the bot chat what
// happened. Two signals only (spike E3: cross-host subscribe delivers nothing):
// one waitForFinish loop per running dispatch, and a reconcile pass every 20 s
// that reads each agent by id or dispatch label. Reports go to the bot
// chat with activeTurnBehavior "queue" and a deterministic message id, so a
// busy chat isn't interrupted and a replay is never a second message (E4).

export interface WatcherDeps {
  host: Pick<BotsHost, "requirePaseo" | "onAttach" | "paseo">;
  hosts: RemoteHosts;
  dispatches: DispatchStore;
  /** Records project activity (memory, daily log) for finished dispatches. */
  record(entries: Omit<Activity, "id">[]): Promise<void>;
}

export interface WatcherOptions {
  reconcileMs?: number;
  waitMs?: number;
  offlineReportMs?: number;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function lastReply(api: PaseoApi, agentId: string): Promise<string | null> {
  const { text } = await readChatReply(api, agentId, { limit: 60 });
  return text.trim() ? text : null;
}

// Paseo may signal lost connectivity as a returned error instead of a rejected wait.
export async function waitForTurn(
  api: PaseoApi,
  agentId: string,
  waitMs: number,
): Promise<Extract<Observation, { kind: "finished" }> | null> {
  const result = await api.agents.ref(agentId).waitForFinish(waitMs);
  if (result.status === "timeout") return null;
  const finalStatus = (result.final as AgentView | null)?.status;
  if (
    result.status === "error" &&
    result.error &&
    finalStatus !== "error" &&
    isTransientRemoteError(classifyRemoteError(new Error(result.error)))
  )
    throw new Error(result.error);
  const reply =
    result.status === "idle"
      ? (result.lastMessage ?? (await lastReply(api, agentId).catch(() => null)))
      : null;
  return {
    kind: "finished",
    status: result.status,
    reply,
    error: result.error,
    agent: (result.final as AgentView | null) ?? null,
  };
}

export class RemoteWatcher {
  private readonly steering = new Map<string, Promise<void>>();
  private readonly deliveries = new Map<string, Promise<void>>();
  private readonly loops = new Map<string, { promise: Promise<void>; active: boolean }>();
  private readonly loopRuns = new Set<Promise<void>>();
  /** Dispatches whose create call is still in flight in this process: their tool call owns them. */
  private readonly creating = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly kicks = new Set<ReturnType<typeof setTimeout>>();
  private detach: (() => void) | null = null;
  private stopped = false;
  private idle = false;
  private stopPromise: Promise<"stopped"> | null = null;
  private releaseStop: (() => void) | null = null;
  private nextLostScan = 0;
  private ticking: Promise<void> | null = null;
  private readonly reconcileMs: number;
  private readonly waitMs: number;
  private readonly offlineReportMs: number;

  constructor(
    private readonly deps: WatcherDeps,
    options: WatcherOptions = {},
  ) {
    this.reconcileMs = options.reconcileMs ?? 20_000;
    this.waitMs = options.waitMs ?? 10 * 60_000;
    this.offlineReportMs = options.offlineReportMs ?? 60_000;
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(): void {
    this.clearTimer();
    if (this.stopped) return;
    // 无活跃派发且无未送达报告时拉长对账间隔（默认 20s -> 120s），减少后台定时唤醒。
    const waitMs = this.idle ? this.reconcileMs * 6 : this.reconcileMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.stopped) return;
      void this.tick().finally(() => this.scheduleNext());
    }, waitMs);
    this.timer.unref?.();
  }

  private wake(): void {
    this.idle = false;
    if (this.timer && !this.stopped) this.scheduleNext();
  }

  start(): void {
    this.stopped = false;
    this.idle = false;
    this.stopPromise = new Promise<"stopped">((resolve) => {
      this.releaseStop = () => resolve("stopped");
    });
    this.scheduleNext();
    // A new API (fallback → borrowed) restarts the loops on the new connection.
    this.detach = this.deps.host.onAttach(() => {
      if (this.stopped) return;
      const kick = setTimeout(() => {
        this.kicks.delete(kick);
        if (!this.stopped) void this.resume();
      }, 500);
      kick.unref?.();
      this.kicks.add(kick);
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.releaseStop?.();
    this.releaseStop = null;
    this.clearTimer();
    for (const kick of this.kicks) clearTimeout(kick);
    this.kicks.clear();
    this.detach?.();
    this.detach = null;
    await this.ticking?.catch(() => {});
    await Promise.allSettled(this.loopRuns);
  }

  /** Starts loops for every running dispatch, then reconciles once. */
  async resume(): Promise<void> {
    if (this.stopped || !this.deps.host.paseo) return;
    this.wake();
    for (const row of await this.deps.dispatches.all())
      if (row.agentId && ["dispatched", "running"].includes(row.state)) this.track(row.id);
    await this.tick();
  }

  /** Watches one dispatch until its turn finishes. One active loop per dispatch. */
  track(id: string): void {
    if (this.stopped || this.creating.has(id) || this.loops.get(id)?.active) return;
    this.wake();
    if (!this.stopPromise) {
      this.stopPromise = new Promise<"stopped">((resolve) => {
        this.releaseStop = () => resolve("stopped");
      });
    }
    const entry = { promise: Promise.resolve(), active: true };
    entry.promise = this.loop(id, entry)
      .catch((error: unknown) =>
        console.error(`toolkit-bots: watching dispatch ${id} failed`, error),
      )
      .finally(() => {
        entry.active = false;
        if (this.loops.get(id) === entry) this.loops.delete(id);
        this.loopRuns.delete(entry.promise);
      });
    this.loops.set(id, entry);
    this.loopRuns.add(entry.promise);
  }

  get watching(): number {
    let count = 0;
    for (const entry of this.loops.values()) if (entry.active) count++;
    return count;
  }

  /** Marks a create call in flight, so a reconcile pass doesn't count the not-yet-created agent as missing. */
  beginCreate(id: string): void {
    this.creating.add(id);
    this.wake();
  }

  endCreate(id: string): void {
    this.creating.delete(id);
  }

  /** Serialize stop and send for one dispatch without holding the ledger lock across network I/O. */
  async steer(id: string, action: () => Promise<Dispatch>): Promise<Dispatch> {
    const previous = this.steering.get(id);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.steering.set(id, gate);
    try {
      await previous;
      return await action();
    } finally {
      if (this.steering.get(id) === gate) this.steering.delete(id);
      release();
    }
  }

  private async loop(
    id: string,
    entry: { promise: Promise<void>; active: boolean },
  ): Promise<void> {
    for (let round = 0; !this.stopped; round++) {
      await this.steering.get(id);
      const row = await this.deps.dispatches.get(id);
      if (!row?.agentId) return;
      if (!row.wake && !["dispatched", "running"].includes(row.state)) return;
      const agentId = row.agentId;
      let observation: Observation | null | "stopped";
      try {
        const work = this.deps.hosts.use(
          row.serverId,
          async (api): Promise<Observation | null> => {
            if (row.wake) {
              const agent = (await api.agents.ref(agentId).refresh())?.agent as
                | AgentView
                | undefined;
              if (!agent) return { kind: "missing" };
              const reply =
                agent.status === "idle" ? await lastReply(api, agentId).catch(() => null) : null;
              return { kind: "snapshot", agent, reply };
            }
            return waitForTurn(api, agentId, this.waitMs);
          },
          { checkOnline: false },
        );
        observation = this.stopPromise
          ? await Promise.race([
              work,
              this.stopPromise.then((flag) => {
                void work.catch(() => {});
                return flag;
              }),
            ])
          : await work;
      } catch (error) {
        if (this.stopped) return;
        const kind = classifyRemoteError(error);
        if (kind === "host_offline")
          await this.apply(
            id,
            { kind: "host_offline", reason: message(error) },
            { loopEntry: entry },
          );
        // Our own connection closing changes nothing; the next attach resumes the loops (K9).
        return;
      }
      if (observation === "stopped" || this.stopped) return;
      if (!observation) continue;
      const updated = await this.apply(id, observation, {
        followUps: row.followUps,
        loopEntry: entry,
      });
      if (updated?.wake) return; // No new turn yet. Let periodic reconciliation retry.
    }
  }

  /** Applies an observation to a row, queues a report when it matters, records activity, and delivers. */
  async apply(
    id: string,
    observation: Observation,
    options: { inline?: boolean; followUps?: number; loopEntry?: { active: boolean } } = {},
  ): Promise<Dispatch | null> {
    let before: Dispatch | null = null;
    const now = new Date().toISOString();
    const after = await this.deps.dispatches.patch(
      id,
      (row) => {
        if (
          this.steering.has(id) ||
          (options.followUps !== undefined && row.followUps !== options.followUps)
        )
          return null;
        // A crash after reserving a slot can leave the previous turn as the only result.
        if (row.wake && observation.kind === "finished") return null;
        if (row.wake && observation.kind === "snapshot") {
          const { agent } = observation;
          const advanced =
            agent.lastUserMessageAt && agent.lastUserMessageAt !== row.wake.lastUserMessageAt;
          const newlyFailed = row.wake.previous === "done" && agent.status === "error";
          if (
            !advanced &&
            !newlyFailed &&
            !agent.pendingPermissions?.length &&
            !agent.archivedAt &&
            agent.status !== "closed" &&
            agent.status !== "running" &&
            agent.status !== "initializing"
          ) {
            // Only an online, unchanged snapshot can expire a send without an acknowledgement.
            if (row.wake.confirmed || Date.now() - Date.parse(row.updatedAt) < 10 * 60_000) {
              if (row.state !== "host_offline" && !row.misses) return null;
              return {
                ...row,
                state: "unknown",
                stateReason: null,
                misses: 0,
                offlineSince: null,
                offlineNotified: false,
              };
            }
            return {
              ...row,
              state: row.wake.previous,
              wake: undefined,
              stateReason: "Follow-up unconfirmed. Check the host before retrying.",
            };
          }
          row = { ...row, wake: undefined };
        }
        before = row;
        let next = nextState(row, observation, now);
        if (next === row) return null;
        if (next.state === "lost" && next.wake) next = { ...next, wake: undefined };
        if (reportable(row, next)) next = withReport(next, "state", now, options.inline === true);
        return next;
      },
      now,
    );
    if (!after || !before) return after;
    const previous: Dispatch = before;
    if (
      after.purpose !== "bootstrap" &&
      reportable(previous, after) &&
      after.state !== "needs_input"
    ) {
      await this.deps
        .record([
          {
            botId: after.botId,
            linkId: after.linkId,
            serverId: after.serverId,
            hostLabel: after.hostLabel,
            projectName: after.projectName,
            env: after.env,
            kind: "dispatch_finished",
            workspaceId: after.workspaceId,
            workspaceName: after.workspaceName || null,
            agentId: after.agentId,
            source: "bot",
            title: `"${foldText(after.title, 80)}" ${after.state}${after.state === "done" && after.turns > 1 ? ` (turn ${after.turns})` : ""}`,
            summary: foldText(
              after.state === "done" ? (after.lastReply ?? "") : (after.stateReason ?? ""),
              500,
            ),
            at: now,
          },
        ])
        .catch((error: unknown) =>
          console.error("toolkit-bots: couldn't record dispatch activity", error),
        );
    }
    if (["dispatched", "running"].includes(after.state)) {
      this.track(id);
    } else if (options.loopEntry) {
      // 仅释放当前调用 loop 的活跃标记，绝不误删并发启动的新 loop。
      options.loopEntry.active = false;
    }
    await this.deliver(after);
    return after;
  }

  /** 等待循环和定期对账可能读到同一份未发送快照。按派发串行投递，轮到时重读账本。 */
  async deliver(row: Dispatch): Promise<void> {
    if (!row.notices.some((notice) => !notice.sent && !notice.orphaned)) return;
    const previous = this.deliveries.get(row.id) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(() => this.deliverPending(row.id));
    this.deliveries.set(row.id, next);
    try {
      await next;
    } finally {
      if (this.deliveries.get(row.id) === next) this.deliveries.delete(row.id);
    }
  }

  private async deliverPending(id: string): Promise<void> {
    const row = await this.deps.dispatches.get(id);
    if (!row) return;
    const unsent = row.notices.filter((notice) => !notice.sent && !notice.orphaned);
    if (unsent.length === 0) return;
    const paseo = this.deps.host.paseo;
    if (!paseo) return;
    const chat = await paseo.agents
      .ref(row.chatId)
      .refresh()
      .catch(() => undefined);
    if (chat === undefined) return; // unreachable now; the next pass retries
    const orphaned =
      chat === null ||
      Boolean(chat.agent.archivedAt) ||
      chat.agent.labels?.[BOT_LABEL] !== row.botId;
    const delivered = new Set<string>();
    if (!orphaned) {
      for (const notice of unsent) {
        try {
          await paseo.agents
            .ref(row.chatId)
            .send(notice.text, { activeTurnBehavior: "queue", messageId: notice.messageId });
          delivered.add(notice.messageId);
        } catch (error) {
          // The same id was already accepted: the report is there.
          if (classifyRemoteError(error) === "key_conflict") delivered.add(notice.messageId);
          else {
            console.error(`toolkit-bots: couldn't deliver a report for ${row.id}`, error);
            break;
          }
        }
      }
    }
    await this.deps.dispatches.patch(
      row.id,
      (current) => ({
        ...current,
        notices: current.notices.map((notice) =>
          delivered.has(notice.messageId)
            ? { ...notice, sent: true }
            : orphaned && !notice.sent
              ? { ...notice, orphaned: true }
              : notice,
        ),
      }),
      new Date().toISOString(),
    );
  }

  /** One reconcile pass; concurrent calls share it. */
  tick(): Promise<void> {
    if (this.ticking) return this.ticking;
    this.ticking = this.reconcile()
      .catch((error: unknown) => {
        if (classifyRemoteError(error) !== "local_disconnected")
          console.error("toolkit-bots: dispatch reconcile failed", error);
      })
      .finally(() => {
        this.ticking = null;
      });
    return this.ticking;
  }

  private async reconcile(): Promise<void> {
    if (this.stopped || !this.deps.host.paseo) return;
    const rows = await this.deps.dispatches.all();
    if (rows.length === 0) {
      this.idle = this.watching === 0 && this.creating.size === 0;
      return;
    }
    // A timed-out create has no live promise after restart. Probe its label once a
    // minute for a day after the lost report, without occupying a concurrency slot.
    const now = Date.now();
    const scanLost = now >= this.nextLostScan;
    const watched = rows.filter(
      (row) => isActiveDispatch(row.state) || (scanLost && canRecoverLost(row, now)),
    );
    if (watched.some((row) => row.state === "lost")) this.nextLostScan = now + 60_000;
    if (watched.length > 0) {
      const entries = await this.deps.hosts.list();
      const self = await this.deps.hosts.selfServerId();
      const servers = new Map<string, Dispatch[]>();
      const activeCounts = new Map<string, number>();
      for (const row of watched) {
        servers.set(row.serverId, [...(servers.get(row.serverId) ?? []), row]);
        if (isActiveDispatch(row.state)) {
          activeCounts.set(row.serverId, (activeCounts.get(row.serverId) ?? 0) + 1);
        }
      }
      this.deps.hosts.updateActiveRemoteAgents(activeCounts);
      for (const [serverId, group] of servers) {
        const entry = entries.find((candidate) => candidate.serverId === serverId);
        if (!entry || entry.status !== "online") {
          const reason = entry
            ? `Host ${entry.label} is ${entry.status}${entry.error ? ` (${entry.error})` : ""}.`
            : `Host ${serverId} isn't registered any more.`;
          for (const row of group) await this.offline(row.id, reason);
          continue;
        }
        const breaker = this.deps.hosts.canScan(serverId);
        if (!breaker.allowed) {
          const reason = `Host ${entry.label} circuit breaker is open until ${breaker.nextScanAfter ?? "later"}${breaker.lastError ? ` (${breaker.lastError})` : ""}.`;
          for (const row of group) await this.offline(row.id, reason);
          continue;
        }
        const started = Date.now();
        try {
          const sample = await withHostTimeout(
            this.reconcileHost(serverId, self, group),
            20_000,
            `Host ${entry.label} timed out while reconciling dispatches.`,
          );
          // 整组巡检只作为一个采样：可计类错误记一次失败，全部成功记一次成功。
          if (sample.failure) {
            this.deps.hosts.recordHostFailure(
              serverId,
              sample.failure.error,
              sample.failure.offline,
            );
          } else if (sample.scanned > 0) {
            this.deps.hosts.recordHostSuccess(serverId, Date.now() - started);
          }
        } catch (error) {
          const kind = classifyRemoteError(error);
          const offline = kind === "host_offline";
          // hosts.use 已记录的失败不再重复计数；超时等未被记录的可计类失败补记一次。
          // 本机断开与应用/本机错误不计入熔断，只记录日志。
          if (countsTowardHostBreaker(kind)) {
            if (!this.deps.hosts.hasRecordedFailure(error)) {
              this.deps.hosts.recordHostFailure(serverId, error, offline);
            }
          } else if (kind !== "local_disconnected") {
            console.error(
              `toolkit-bots: reconciling dispatches on host ${entry.label} failed`,
              error,
            );
          }
          if (offline) {
            const reason = error instanceof Error ? error.message : String(error);
            for (const row of group) await this.offline(row.id, reason);
          }
        }
      }
    } else {
      this.deps.hosts.updateActiveRemoteAgents(new Map());
    }
    // Reports that couldn't be delivered earlier; reuse already-read rows when nothing was watched.
    const latest = watched.length > 0 ? await this.deps.dispatches.all() : rows;
    let hasUnsent = false;
    for (const row of latest) {
      if (row.notices.some((notice) => !notice.sent && !notice.orphaned)) {
        hasUnsent = true;
        await this.deliver(row);
      }
    }
    const hasPendingWork =
      hasUnsent ||
      this.watching > 0 ||
      this.creating.size > 0 ||
      latest.some((row) => isActiveDispatch(row.state) || canRecoverLost(row, now));
    this.idle = !hasPendingWork;
  }

  private async offline(id: string, reason: string): Promise<void> {
    const row = await this.apply(id, { kind: "host_offline", reason });
    if (!row || row.state !== "host_offline" || row.offlineNotified || !row.offlineSince) return;
    if (Date.now() - Date.parse(row.offlineSince) < this.offlineReportMs) return;
    const now = new Date().toISOString();
    const saved = await this.deps.dispatches.patch(
      id,
      (current) =>
        current.state === "host_offline" && !current.offlineNotified
          ? withReport({ ...current, offlineNotified: true }, "offline", now)
          : null,
      now,
    );
    if (saved) await this.deliver(saved);
  }

  /**
   * 巡检一台主机上的所有派发。逐行调用 `hosts.use` 时关闭 presence 记录，
   * 由整组结果汇总为一个采样返回给调用方统一记成功/失败。
   */
  private async reconcileHost(
    serverId: string,
    self: string,
    group: Dispatch[],
  ): Promise<{ scanned: number; failure: { error: unknown; offline: boolean } | null }> {
    let scanned = 0;
    let failure: { error: unknown; offline: boolean } | null = null;
    for (const row of group) {
      // A dispatch still being created belongs to its tool call (in this process, however slow the
      // host is; after a restart, for a minute), and a watched one to its loop: a snapshot read
      // before its turn ended would be stale.
      if (this.creating.has(row.id)) continue;
      if (row.state === "pending" && Date.now() - Date.parse(row.createdAt) < 60_000) continue;
      if (this.loops.get(row.id)?.active) continue;
      scanned += 1;
      try {
        await this.deps.hosts.use(
          serverId,
          async (api) => {
            // An uncertain create may be older than the first page of the host's agents.
            const agent = row.agentId
              ? ((await api.agents.ref(row.agentId).refresh())?.agent as AgentView | undefined)
              : ((
                  await api.agents.list({
                    filter: {
                      labels: { [ORIGIN_LABEL]: self, [DISPATCH_LABEL]: row.id },
                      includeArchived: true,
                      includeBackground: true,
                    },
                  })
                ).entries[0]?.agent as AgentView | undefined);
            if (!agent) {
              if (row.state !== "lost") await this.apply(row.id, { kind: "missing" });
              return;
            }
            if (!row.agentId && agent.id) {
              const agentId = agent.id;
              await this.deps.dispatches.patch(row.id, (current) => {
                if (current.agentId) return null;
                if (current.state === "lost")
                  return recoverLost(current, agentId, new Date().toISOString());
                if (!isActiveDispatch(current.state)) return null;
                return { ...current, agentId, state: "dispatched", misses: 0 };
              });
            }
            const agentId = row.agentId ?? agent.id ?? null;
            const idle =
              (agent.status ?? "idle") === "idle" &&
              !agent.archivedAt &&
              !agent.pendingPermissions?.length;
            const reply = idle && agentId ? await lastReply(api, agentId).catch(() => null) : null;
            await this.apply(
              row.id,
              { kind: "snapshot", agent, reply },
              { followUps: row.followUps },
            );
          },
          { checkOnline: false, recordPresence: false },
        );
      } catch (error) {
        const kind = classifyRemoteError(error);
        if (kind === "host_offline") await this.offline(row.id, message(error));
        if (countsTowardHostBreaker(kind)) {
          const offline = kind === "host_offline";
          if (!failure) failure = { error, offline };
          else if (offline) failure = { error: failure.error, offline: true };
        } else if (kind !== "local_disconnected") {
          console.error(
            `toolkit-bots: reconciling dispatch ${row.id} on host ${serverId} failed`,
            error,
          );
        }
      }
    }
    return { scanned, failure };
  }
}
