import { readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import {
  EMPTY_TRANSCRIPT_INFO,
  LegacyChatDocumentSchema,
  type ChatArchiveStats,
  type ChatLedger,
  type StoredBotChatMeta,
  type StoredChatMessage,
} from "../../../shared/bots/chat-records";
import { listBotAgents } from "../../../shared/bots/sdk";
import { readRegularText } from "../files";
import type { PaseoApi } from "../../platform/paseo/types";
import {
  fetchFullTranscript,
  fetchTurn,
  probeAgent,
  type FullCapture,
  type SnapshotAgent,
} from "./capture";
import { ChatArchiveStore, validBotId, validChatId } from "./store";

// 会话存档服务：
// - register：会话创建/打开时登记归属（只写本地，不访问 Paseo）。
// - captureTurn：每轮结束增量追加该回合的正文。
// - captureArchived：会话被归档（含项目被强制移除）时最后一次完整抓取。
// - reconcile：与 Paseo 列表对账，探测脱离列表的会话，补齐缺失的正文。

const MAX_MESSAGES = 5_000;
const MAX_TRANSCRIPT_BYTES = 4 * 1024 * 1024;
const MAX_PREVIEW_CHARS = 160;
const PROBE_BASE_MS = 10 * 60 * 1000;
const PROBE_MAX_MS = 24 * 60 * 60 * 1000;
const MAX_PROBES_PER_RECONCILE = 20;
const MAX_CAPTURES_PER_RECONCILE = 10;
/** 回合结束后 Paseo 仍会更新状态时间；在此宽限内的活动不触发重新抓取。 */
const ACTIVITY_GRACE_MS = 2 * 60 * 1000;
const DEFAULT_RECONCILE_BUDGET_MS = 1_500;

type ListedAgent = SnapshotAgent & {
  id: string;
  createdAt: string;
  updatedAt: string;
};

export interface ChatRegistration {
  agentId: string;
  title?: string | null;
  provider?: string;
  cwd?: string;
  workspaceId?: string | null;
  /** 新建的会话：从第一轮起逐轮追加即可得到完整正文。 */
  fresh: boolean;
}

export interface HookAgent {
  id: string;
  title: string | null;
  provider: string;
  cwd: string;
  workspaceId: string | null;
}

export interface BotChatArchiveOptions {
  store?: ChatArchiveStore;
  /** 是否保存正文副本（账本始终保存）；默认开启。 */
  transcriptsEnabled?: () => Promise<boolean>;
  now?: () => number;
  reconcileBudgetMs?: number;
}

function time(value: string | null | undefined): number {
  return value ? Date.parse(value) || 0 : 0;
}

function activityOf(agent: SnapshotAgent): string | null {
  const candidates = [agent.lastActivityAt, agent.updatedAt].filter(
    (value): value is string => typeof value === "string" && !!value,
  );
  if (!candidates.length) return null;
  return candidates.reduce((latest, value) => (time(value) > time(latest) ? value : latest));
}

function previewOf(messages: readonly StoredChatMessage[]): string | undefined {
  const last = messages.at(-1);
  if (!last) return undefined;
  const text = last.text.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, MAX_PREVIEW_CHARS) : undefined;
}

function sortChats(chats: StoredBotChatMeta[]): StoredBotChatMeta[] {
  const at = (chat: StoredBotChatMeta) =>
    time(chat.lastUserMessageAt) || time(chat.updatedAt) || time(chat.createdAt);
  return chats.sort((a, b) => at(b) - at(a) || a.id.localeCompare(b.id));
}

/** 超过条数或字节上限时丢弃最早的消息。 */
function fitMessages(messages: StoredChatMessage[]): {
  messages: StoredChatMessage[];
  truncated: boolean;
} {
  let kept = messages.length > MAX_MESSAGES ? messages.slice(-MAX_MESSAGES) : messages;
  let truncated = kept.length < messages.length;
  let bytes = Buffer.byteLength(JSON.stringify(kept));
  while (bytes > MAX_TRANSCRIPT_BYTES && kept.length > 1) {
    const drop = Math.max(1, Math.ceil(kept.length * 0.1));
    kept = kept.slice(drop);
    truncated = true;
    bytes = Buffer.byteLength(JSON.stringify(kept));
  }
  return { messages: kept, truncated };
}

/** 追加一个回合：同 id 覆盖（助手消息可能被更新），新消息按序号插入。 */
export function appendMessages(
  existing: readonly StoredChatMessage[],
  incoming: readonly StoredChatMessage[],
): StoredChatMessage[] {
  const byId = new Map(existing.map((message, index) => [message.id, index]));
  const result = [...existing];
  for (const message of incoming) {
    const index = byId.get(message.id);
    if (index !== undefined) result[index] = message;
    else {
      byId.set(message.id, result.length);
      result.push(message);
    }
  }
  return result
    .map((message, index) => ({ message, index }))
    .sort((a, b) => {
      const sa = a.message.seq;
      const sb = b.message.seq;
      return sa !== undefined && sb !== undefined
        ? sa - sb || a.index - b.index
        : a.index - b.index;
    })
    .map(({ message }) => message);
}

/** 完整抓取覆盖已有正文；只抓到最近一段时保留更早的已存消息。 */
export function mergeCapture(
  existing: readonly StoredChatMessage[],
  capture: Pick<FullCapture, "messages" | "complete">,
): StoredChatMessage[] {
  if (capture.complete) return [...capture.messages];
  const fetchedIds = new Set(capture.messages.map((message) => message.id));
  const firstSeq = capture.messages.find((message) => message.seq !== undefined)?.seq;
  const older = existing.filter(
    (message) =>
      !fetchedIds.has(message.id) &&
      (firstSeq === undefined || message.seq === undefined || message.seq < firstSeq),
  );
  return [...older, ...capture.messages];
}

function createLimiter(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    active += 1;
    try {
      return await work();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

export class BotChatArchive {
  readonly store: ChatArchiveStore;
  private readonly transcriptsEnabled: () => Promise<boolean>;
  private readonly now: () => number;
  private readonly budgetMs: number;
  private readonly reconciles = new Map<string, Promise<void>>();
  private readonly limit = createLimiter(2);
  private lastReconcileError: string | null = null;

  constructor(options: BotChatArchiveOptions = {}) {
    this.store = options.store ?? new ChatArchiveStore();
    this.transcriptsEnabled = options.transcriptsEnabled ?? (async () => true);
    this.now = options.now ?? Date.now;
    this.budgetMs = options.reconcileBudgetMs ?? DEFAULT_RECONCILE_BUDGET_MS;
  }

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private async transcriptsOn(): Promise<boolean> {
    try {
      return await this.transcriptsEnabled();
    } catch {
      return true;
    }
  }

  private newEntry(botId: string, id: string, patch: Partial<StoredBotChatMeta> = {}) {
    const now = this.iso();
    const entry: StoredBotChatMeta = {
      id,
      botId,
      title: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      workspaceId: null,
      lastUserMessageAt: null,
      lastActivityAt: null,
      presence: "listed",
      lastSeenAt: now,
      lastProbedAt: null,
      probeStreak: 0,
      messageCount: 0,
      transcript: { ...EMPTY_TRANSCRIPT_INFO },
      ...patch,
    };
    return entry;
  }

  /** 把 Paseo 快照写进账本条目（只覆盖快照里有的字段）。 */
  private applySnapshot(entry: StoredBotChatMeta, agent: SnapshotAgent): void {
    if (agent.title !== undefined) entry.title = agent.title ?? null;
    if (agent.provider) entry.provider = agent.provider;
    if (agent.cwd) entry.cwd = agent.cwd;
    if (agent.workspaceId !== undefined) entry.workspaceId = agent.workspaceId ?? null;
    if (agent.createdAt) entry.createdAt = agent.createdAt;
    if (agent.updatedAt) entry.updatedAt = agent.updatedAt;
    if (agent.archivedAt !== undefined) entry.archivedAt = agent.archivedAt ?? null;
    if (agent.lastUserMessageAt !== undefined)
      entry.lastUserMessageAt = agent.lastUserMessageAt ?? null;
    if (agent.lastActivityAt !== undefined) entry.lastActivityAt = agent.lastActivityAt ?? null;
    if (agent.status) entry.status = agent.status;
  }

  private upsert(ledger: ChatLedger, botId: string, id: string): StoredBotChatMeta {
    let entry = ledger.chats.find((chat) => chat.id === id);
    if (!entry) {
      entry = this.newEntry(botId, id);
      ledger.chats.push(entry);
    }
    return entry;
  }

  /** 在队列中把一次抓取写入正文与账本。 */
  private async storeCapture(
    botId: string,
    chatId: string,
    capture:
      | { mode: "full"; result: FullCapture }
      | { mode: "turn"; messages: StoredChatMessage[]; agent: SnapshotAgent | null }
      | { mode: "stale" },
    patch?: (entry: StoredBotChatMeta) => void,
  ): Promise<void> {
    if (!validChatId(chatId)) return;
    const transcripts = await this.transcriptsOn();
    await this.store.mutate(botId, async (ledger) => {
      const entry = this.upsert(ledger, botId, chatId);
      patch?.(entry);
      if (capture.mode === "stale") {
        if (entry.transcript.state === "complete")
          entry.transcript = { ...entry.transcript, state: "partial" };
        return;
      }
      const agent = capture.mode === "full" ? capture.result.agent : capture.agent;
      if (agent) this.applySnapshot(entry, agent);
      if (!transcripts) return;
      const existing = (await this.store.readTranscriptUnsafe(botId, chatId))?.messages ?? [];
      const merged =
        capture.mode === "full"
          ? mergeCapture(existing, capture.result)
          : appendMessages(existing, capture.messages);
      const fitted = fitMessages(merged);
      const state =
        capture.mode === "full"
          ? capture.result.complete
            ? "complete"
            : "partial"
          : entry.transcript.state;
      entry.transcript = {
        state,
        capturedAt: this.iso(),
        activityAt: (agent && activityOf(agent)) ?? this.iso(),
        truncated:
          fitted.truncated || (capture.mode === "turn" && entry.transcript.truncated) || false,
      };
      entry.messageCount = fitted.messages.length;
      const preview = previewOf(fitted.messages);
      if (preview) entry.preview = preview;
      else delete entry.preview;
      await this.store.writeTranscriptUnsafe(botId, entry, fitted.messages);
    });
  }

  /** 登记会话归属。只写本地账本，不访问 Paseo；已登记的会话只补全缺失字段。 */
  register(botId: string, info: ChatRegistration): Promise<void> {
    if (!validChatId(info.agentId)) return Promise.resolve();
    return this.transcriptsOn().then((transcripts) =>
      this.store.mutate(botId, (ledger) => {
        const existing = ledger.chats.find((chat) => chat.id === info.agentId);
        if (existing) {
          let changed = false;
          if (existing.presence !== "listed") {
            // 再次打开说明 Paseo 又能提供它（例如恢复了工作区）。
            existing.presence = "listed";
            existing.probeStreak = 0;
            existing.lastProbedAt = null;
            changed = true;
          }
          if (!existing.title && info.title) {
            existing.title = info.title;
            changed = true;
          }
          if (info.workspaceId && existing.workspaceId !== info.workspaceId) {
            existing.workspaceId = info.workspaceId;
            changed = true;
          }
          return changed;
        }
        const now = this.iso();
        ledger.chats.push(
          this.newEntry(botId, info.agentId, {
            title: info.title ?? null,
            ...(info.provider ? { provider: info.provider } : {}),
            ...(info.cwd ? { cwd: info.cwd } : {}),
            workspaceId: info.workspaceId ?? null,
            transcript:
              info.fresh && transcripts
                ? { state: "complete", capturedAt: now, activityAt: now, truncated: false }
                : { ...EMPTY_TRANSCRIPT_INFO },
          }),
        );
      }),
    );
  }

  /**
   * 回合结束：正文已完整时只追加这一回合；否则（老会话、之前抓取失败）做一次完整抓取。
   * 读不到该回合时标记为待对账，由下次列表同步补齐。
   */
  async captureTurn(
    paseo: PaseoApi,
    botId: string,
    agent: HookAgent,
    turnId: string | null,
  ): Promise<void> {
    if (!validChatId(agent.id)) return;
    const ledger = await this.store.readLedger(botId);
    const saved = ledger.chats.find((chat) => chat.id === agent.id);
    const patch = (entry: StoredBotChatMeta) => {
      if (agent.title) entry.title = agent.title;
      entry.provider = agent.provider;
      if (agent.cwd) entry.cwd = agent.cwd;
      if (agent.workspaceId) entry.workspaceId = agent.workspaceId;
      entry.presence = "listed";
      entry.lastSeenAt = this.iso();
      entry.probeStreak = 0;
      entry.lastProbedAt = null;
    };
    if (!(await this.transcriptsOn())) {
      await this.storeCapture(botId, agent.id, { mode: "stale" }, patch);
      return;
    }
    if (saved?.transcript.state === "complete") {
      const turn = await this.limit(() => fetchTurn(paseo, agent.id, turnId));
      await this.storeCapture(
        botId,
        agent.id,
        turn ? { mode: "turn", messages: turn.messages, agent: turn.agent } : { mode: "stale" },
        patch,
      );
      return;
    }
    const full = await this.limit(() => fetchFullTranscript(paseo, agent.id));
    await this.storeCapture(
      botId,
      agent.id,
      full ? { mode: "full", result: full } : { mode: "stale" },
      patch,
    );
  }

  /** 会话被归档：记录归档时间并做最后一次完整抓取（项目被强制移除时尤其重要）。 */
  async captureArchived(
    paseo: PaseoApi,
    botId: string,
    agent: HookAgent,
    archivedAt: string,
  ): Promise<void> {
    if (!validChatId(agent.id)) return;
    const full = (await this.transcriptsOn())
      ? await this.limit(() => fetchFullTranscript(paseo, agent.id))
      : null;
    // 快照可能早于归档写入：始终以钩子给出的归档时间为准。
    if (full?.agent) full.agent = { ...full.agent, archivedAt };
    await this.storeCapture(
      botId,
      agent.id,
      full ? { mode: "full", result: full } : { mode: "stale" },
      (entry) => {
        entry.archivedAt = archivedAt;
        if (agent.title) entry.title = agent.title;
        if (agent.workspaceId) entry.workspaceId = agent.workspaceId;
      },
    );
  }

  /**
   * 把 v1（未发布）存档 `$PASEO_HOME/toolkit/bots/chats/<botId>.json` 迁移到 v2：
   * 账本条目先标记为已脱离（对账会更正），正文作为部分抓取保存；完成后原文件改名保留。
   */
  async migrateLegacy(dir: string): Promise<number> {
    const names = await readdir(dir).catch(() => [] as string[]);
    let migrated = 0;
    for (const name of names) {
      const botId = name.endsWith(".json") ? name.slice(0, -5) : "";
      if (!validBotId(botId)) continue;
      const path = join(dir, name);
      try {
        const text = await readRegularText(path, 32 * 1024 * 1024);
        if (text === null) continue;
        const doc = LegacyChatDocumentSchema.parse(JSON.parse(text));
        await this.store.mutate(botId, async (ledger) => {
          for (const chat of doc.chats) {
            if (!validChatId(chat.id) || ledger.chats.some((entry) => entry.id === chat.id))
              continue;
            const fitted = fitMessages(chat.messages);
            const entry = this.newEntry(botId, chat.id, {
              title: chat.title,
              createdAt: chat.createdAt,
              updatedAt: chat.updatedAt,
              archivedAt: typeof chat.archivedAt === "string" ? chat.archivedAt : null,
              workspaceId: typeof chat.workspaceId === "string" ? chat.workspaceId : null,
              ...(typeof chat.provider === "string" ? { provider: chat.provider } : {}),
              lastUserMessageAt:
                typeof chat.lastUserMessageAt === "string" ? chat.lastUserMessageAt : null,
              presence: "detached",
              lastSeenAt: null,
              messageCount: fitted.messages.length,
              transcript: {
                state: fitted.messages.length ? "partial" : "none",
                capturedAt: this.iso(),
                activityAt: null,
                truncated: fitted.truncated,
              },
            });
            const preview = previewOf(fitted.messages);
            if (preview) entry.preview = preview;
            ledger.chats.push(entry);
            if (fitted.messages.length)
              await this.store.writeTranscriptUnsafe(botId, entry, fitted.messages);
            migrated += 1;
          }
        });
        await rename(path, `${path}.migrated-v1`);
      } catch (error) {
        console.warn("toolkit-bots: couldn't migrate a v1 chat archive", path, error);
      }
    }
    return migrated;
  }

  /** 同一机器人同时只跑一个对账任务。 */
  reconcile(paseo: PaseoApi, botId: string): Promise<void> {
    const running = this.reconciles.get(botId);
    if (running) return running;
    const task = this.runReconcile(paseo, botId)
      .catch((error: unknown) => {
        this.lastReconcileError = error instanceof Error ? error.message : String(error);
        console.warn("toolkit-bots: couldn't reconcile the saved chat directory", error);
      })
      .finally(() => this.reconciles.delete(botId));
    this.reconciles.set(botId, task);
    return task;
  }

  private probeDue(entry: StoredBotChatMeta, now: number): boolean {
    if (!entry.lastProbedAt) return true;
    const wait = Math.min(PROBE_BASE_MS * 2 ** Math.min(entry.probeStreak, 16), PROBE_MAX_MS);
    return now - time(entry.lastProbedAt) >= wait;
  }

  private needsCapture(entry: StoredBotChatMeta, agent: SnapshotAgent | null): boolean {
    if (entry.transcript.state !== "complete") return true;
    if (!agent) return false;
    const activity = time(activityOf(agent));
    return activity > time(entry.transcript.activityAt) + ACTIVITY_GRACE_MS;
  }

  private async runReconcile(paseo: PaseoApi, botId: string): Promise<void> {
    const pending = await this.store.readPendingImport(botId);
    if (pending) {
      await this.store.mutate(botId, (ledger) => {
        for (const chat of pending.chats) {
          if (!validChatId(chat.id) || ledger.chats.some((entry) => entry.id === chat.id)) continue;
          ledger.chats.push(
            this.newEntry(botId, chat.id, {
              title: chat.title ?? null,
              ...(chat.provider ? { provider: chat.provider } : {}),
              ...(chat.cwd ? { cwd: chat.cwd } : {}),
              workspaceId: chat.workspaceId ?? null,
              createdAt: chat.createdAt,
              updatedAt: chat.updatedAt,
              archivedAt: chat.archivedAt ?? null,
              lastUserMessageAt: chat.lastUserMessageAt ?? null,
              lastActivityAt: chat.lastActivityAt ?? null,
              // 先当作已脱离，下面的列表对账与探测会更正。
              presence: "detached",
              lastSeenAt: null,
            }),
          );
        }
      });
      await this.store.removePendingImport(botId);
    }

    const agents = await listBotAgents<ListedAgent>(paseo as never, botId, {
      includeArchived: true,
    });
    const listed = new Map(agents.map((agent) => [agent.id, agent]));
    const now = this.now();
    const nowIso = this.iso();

    await this.store.mutate(botId, (ledger) => {
      for (const agent of agents) {
        if (!validChatId(agent.id)) continue;
        const entry = this.upsert(ledger, botId, agent.id);
        this.applySnapshot(entry, agent);
        entry.presence = "listed";
        entry.lastSeenAt = nowIso;
        entry.probeStreak = 0;
        entry.lastProbedAt = null;
      }
    });

    const ledger = await this.store.readLedger(botId);
    const toProbe = ledger.chats
      .filter((entry) => !listed.has(entry.id) && this.probeDue(entry, now))
      .slice(0, MAX_PROBES_PER_RECONCILE);
    const probes = await Promise.all(
      toProbe.map(
        async (entry) => [entry.id, await this.limit(() => probeAgent(paseo, entry.id))] as const,
      ),
    );
    const found = new Map<string, SnapshotAgent>();
    if (probes.length)
      await this.store.mutate(botId, (draft) => {
        for (const [id, result] of probes) {
          const entry = draft.chats.find((chat) => chat.id === id);
          if (!entry) continue;
          entry.lastProbedAt = nowIso;
          entry.probeStreak += 1;
          if (result.kind === "found") {
            this.applySnapshot(entry, result.agent);
            entry.presence = "detached";
            found.set(id, result.agent);
          } else if (result.kind === "missing") entry.presence = "gone";
        }
      });

    if (!(await this.transcriptsOn())) return;
    const latest = await this.store.readLedger(botId);
    const toCapture = latest.chats
      .filter((entry) => {
        if (entry.presence === "gone") return false;
        const agent = listed.get(entry.id) ?? found.get(entry.id) ?? null;
        if (entry.presence === "listed" && !agent) return false;
        if (agent?.status === "running" || agent?.status === "initializing") return false;
        return this.needsCapture(entry, agent);
      })
      .slice(0, MAX_CAPTURES_PER_RECONCILE);
    await Promise.all(
      toCapture.map(async (entry) => {
        const full = await this.limit(() => fetchFullTranscript(paseo, entry.id));
        if (!full) return;
        // 脱离列表的会话保持 detached，不让快照把它改回 listed。
        await this.storeCapture(botId, entry.id, { mode: "full", result: full });
      }),
    );
  }

  /**
   * 列表 RPC：先对账（最多等待片刻），再返回账本。对账未完成时继续在后台运行，
   * 返回 `reconciling: true` 让客户端稍后再取。
   */
  async records(
    paseo: PaseoApi,
    botId: string,
  ): Promise<{ chats: StoredBotChatMeta[]; reconciling: boolean }> {
    const task = this.reconcile(paseo, botId);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settled = await Promise.race([
      task.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), this.budgetMs);
        (timer as { unref?: () => void }).unref?.();
      }),
    ]);
    if (timer) clearTimeout(timer);
    return { chats: await this.list(botId), reconciling: !settled };
  }

  async list(botId: string): Promise<StoredBotChatMeta[]> {
    try {
      return sortChats((await this.store.readLedger(botId)).chats);
    } catch (error) {
      console.warn("toolkit-bots: couldn't read the saved chat directory", error);
      return [];
    }
  }

  async get(
    botId: string,
    chatId: string,
    withMessages: boolean,
  ): Promise<{ chat: StoredBotChatMeta | null; messages: StoredChatMessage[] | null }> {
    try {
      const ledger = await this.store.readLedger(botId);
      const chat = ledger.chats.find((entry) => entry.id === chatId) ?? null;
      if (!withMessages || !validChatId(chatId)) return { chat, messages: null };
      const transcript = await this.store.readTranscript(botId, chatId);
      return { chat: chat ?? transcript?.chat ?? null, messages: transcript?.messages ?? null };
    } catch (error) {
      console.warn("toolkit-bots: couldn't read a saved chat", error);
      return { chat: null, messages: null };
    }
  }

  /** 哪个机器人的账本里有这个会话（钩子拿不到标签时的兜底）。 */
  async botOf(agentId: string): Promise<string | null> {
    for (const botId of await this.store.listBots().catch(() => [] as string[])) {
      const ledger = await this.store.readLedger(botId).catch(() => null);
      if (ledger?.chats.some((chat) => chat.id === agentId)) return botId;
    }
    return null;
  }

  /** 某个工作区里仍在 Paseo 列表中、未归档的机器人会话数（归档预警用）。 */
  async activeChatsIn(workspaceId: string): Promise<number> {
    let count = 0;
    for (const botId of await this.store.listBots().catch(() => [] as string[])) {
      const ledger = await this.store.readLedger(botId).catch(() => null);
      count +=
        ledger?.chats.filter(
          (chat) =>
            chat.workspaceId === workspaceId && chat.presence === "listed" && !chat.archivedAt,
        ).length ?? 0;
    }
    return count;
  }

  async stats(): Promise<ChatArchiveStats> {
    const bots = await this.store.listBots().catch(() => [] as string[]);
    let chats = 0;
    let detached = 0;
    let gone = 0;
    for (const botId of bots) {
      const ledger = await this.store.readLedger(botId).catch(() => null);
      for (const chat of ledger?.chats ?? []) {
        chats += 1;
        if (chat.presence === "detached") detached += 1;
        if (chat.presence === "gone") gone += 1;
      }
    }
    const usage = await this.store.usage().catch(() => ({ bytes: 0, transcripts: 0 }));
    return {
      enabled: await this.transcriptsOn(),
      bots: bots.length,
      chats,
      detached,
      gone,
      transcripts: usage.transcripts,
      bytes: usage.bytes,
      corrupt: this.store.corrupt,
      lastError: this.store.lastError ?? this.lastReconcileError,
    };
  }

  purgeTranscripts(): Promise<number> {
    return this.store.purgeTranscripts();
  }
}
