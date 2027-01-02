import { isBotPlugin } from "../../shared/bots/version";
import { createHash, randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { BOT_LABEL, isBotActive } from "../../shared/bots/bot";
import {
  INTERACTION_CARD,
  INTERACTION_DATA_BYTES,
  InteractionIdSchema,
  InteractionSchema,
  InteractionSpecSchema,
  interactionGetRpc,
  interactionMessageId,
  interactionReplyText,
  interactionReplySummary,
  interactionRespondRpc,
  interactionRestoreRpc,
  responseSignature,
  validateInteractionResponse,
  type Interaction,
  type InteractionResponse,
  type InteractionSpec,
} from "../../shared/bots/interaction";
import { pluginDataPath } from "./bot-home";
import { isOutcomeUnknownError } from "../../shared/bots/sdk";
import { inspectBotChat } from "./chat-inspection";
import type { BotsHost } from "./host";
import type { PaseoApi } from "../platform/paseo/types";
import { taskStore, tasksEnabled } from "./tasks";
import { atomicWrite, ensureRealDirectory, readRegularText } from "./files";
import { TimelineWalkError, walkTimelineBackwards } from "../platform/paseo/timeline";

/** Durable card state is separate from the timeline, which is a projection that can be republished. */
export class InteractionStore {
  private readonly locks = new Map<string, Promise<unknown>>();
  /**
   * 轻量目录指纹 + 关联 agentId 索引：
   * 绝大多数常规会话从未产生过交互卡片，turn.before / turn.after 只需一次目录 lstat 即可 O(1) 跳过全目录扫描。
   * `allAgents` 供 restore 判断会话是否有任何卡片（含已结算与任务 Gate）；
   * `openChatAgents` 仅收录存在 pending/submitting 普通卡的会话，避免历史卡片让每次回合结束都退化成全目录扫描。
   */
  private agentIndex: {
    dir: string;
    stamp: string;
    allAgents: Set<string>;
    openChatAgents: Set<string>;
  } | null = null;

  constructor(
    private readonly directory: () => string = () => join(pluginDataPath(), "interactions"),
  ) {}

  private invalidateIndex(): void {
    this.agentIndex = null;
  }

  private async dirStamp(dir: string): Promise<string | null> {
    try {
      const info = await lstat(dir, { bigint: true });
      if (!info.isDirectory() || info.isSymbolicLink()) return null;
      return `${info.ino}:${info.mtimeNs}:${info.ctimeNs}`;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "ENOENT";
      return null;
    }
  }

  /** 普通聊天互动卡是否仍在等待回答或提交中；任务 Gate 卡与旧卡不计入。 */
  private isOpenChatCard(card: Interaction): boolean {
    return card.taskId === null && (card.status === "pending" || card.status === "submitting");
  }

  private indexFromRecords(records: Interaction[]): {
    allAgents: Set<string>;
    openChatAgents: Set<string>;
  } {
    const allAgents = new Set<string>();
    const openChatAgents = new Set<string>();
    for (const card of records) {
      allAgents.add(card.agentId);
      if (this.isOpenChatCard(card)) openChatAgents.add(card.agentId);
    }
    return { allAgents, openChatAgents };
  }

  /**
   * 取得当前目录指纹对应的 agentId 索引。
   * 读取期间可能有新卡片写入（invalidateIndex 先于赋值）：只有读前读后的指纹一致才写入缓存，
   * 否则丢弃结果并重读，避免把缺少新 agentId 的旧集合配到新指纹上造成长期误判。
   */
  private async loadAgentIndex(): Promise<{
    allAgents: Set<string>;
    openChatAgents: Set<string>;
  }> {
    const dir = this.directory();
    const stamp = await this.dirStamp(dir);
    if (stamp === "ENOENT") {
      this.agentIndex = { dir, stamp, allAgents: new Set(), openChatAgents: new Set() };
      return this.agentIndex;
    }
    if (stamp !== null && this.agentIndex?.dir === dir && this.agentIndex.stamp === stamp) {
      return this.agentIndex;
    }
    // 无法取指纹（例如路径异常）时读取一次但不使用缓存。
    if (stamp === null) return this.indexFromRecords(await this.records());

    let last: { allAgents: Set<string>; openChatAgents: Set<string> } | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const before = await this.dirStamp(dir);
      if (before === null) break;
      if (before === "ENOENT") {
        this.agentIndex = { dir, stamp: before, allAgents: new Set(), openChatAgents: new Set() };
        return this.agentIndex;
      }
      if (this.agentIndex?.dir === dir && this.agentIndex.stamp === before) {
        return this.agentIndex;
      }
      const snapshot = this.indexFromRecords(await this.records());
      last = snapshot;
      const after = await this.dirStamp(dir);
      if (after !== null && after === before) {
        this.agentIndex = { dir, stamp: after, ...snapshot };
        return this.agentIndex;
      }
    }
    if (last) return last;
    return { allAgents: new Set(), openChatAgents: new Set() };
  }

  private async agentMayHaveCards(agentId: string): Promise<boolean> {
    return (await this.loadAgentIndex()).allAgents.has(agentId);
  }

  private path(id: string): string {
    return join(this.directory(), `${InteractionIdSchema.parse(id)}.json`);
  }

  private async ensureDirectory(): Promise<void> {
    await mkdir(this.directory(), { recursive: true, mode: 0o700 });
    await ensureRealDirectory(this.directory());
  }

  private exclusive<T>(key: string, work: () => Promise<T>): Promise<T> {
    const next = (this.locks.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
    this.locks.set(key, next);
    void next
      .finally(() => {
        if (this.locks.get(key) === next) this.locks.delete(key);
      })
      .catch(() => {});
    return next;
  }

  private async read(id: string): Promise<Interaction | null> {
    await this.ensureDirectory();
    const text = await readRegularText(this.path(id), INTERACTION_DATA_BYTES);
    if (text === null) return null;
    const card = InteractionSchema.parse(JSON.parse(text));
    if (card.id !== id) throw new Error("The stored card has a different id.");
    return card;
  }

  private async write(card: Interaction): Promise<void> {
    InteractionSchema.parse(card);
    await this.ensureDirectory();
    await atomicWrite(this.path(card.id), JSON.stringify(card));
    this.invalidateIndex();
  }

  /** A damaged record must not prevent unrelated chats from presenting new cards. */
  private async records(): Promise<Interaction[]> {
    await this.ensureDirectory();
    let names: string[];
    try {
      names = (await readdir(this.directory())).filter((name) =>
        /^i-[a-f0-9]{24}\.json$/.test(name),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return [];
    }
    const records: Interaction[] = [];
    // Bound open file descriptors as retention can contain thousands of cards.
    for (let index = 0; index < names.length; index += 16) {
      const batch = await Promise.all(
        names.slice(index, index + 16).map(async (name) => {
          try {
            return await this.read(name.slice(0, -5));
          } catch (error) {
            // Leave the file in place. Direct access fails closed; an idempotent
            // create cannot overwrite a record the owner may need to recover.
            console.error(`toolkit-bots: could not read interactive card ${name}`, error);
            return null;
          }
        }),
      );
      records.push(...batch.filter((card): card is Interaction => !!card));
    }
    return records;
  }

  /** 只读：仍在等待用户回答的交互卡片，复用 `records()` 的解析与容错。 */
  async listPending(): Promise<Interaction[]> {
    return (await this.records()).filter((card) => card.status === "pending");
  }

  /**
   * 会话是否还有待回答（或提交中）的普通互动卡。任务 Gate 卡的回答写入任务存储，
   * 不会唤醒会话，因此不计入；缺少 taskId 字段的旧卡无法确定类型，也不计入，
   * 宁可沿用旧行为提前通知，也不让委派永远挂起。无卡会话走目录指纹快路径。
   */
  async hasOpenChatCard(agentId: string): Promise<boolean> {
    const index = await this.loadAgentIndex();
    if (!index.openChatAgents.has(agentId)) return false;
    // 索引给出肯定线索后再核对磁盘记录，防止指纹异常时误判。
    return (await this.records()).some(
      (card) => card.agentId === agentId && this.isOpenChatCard(card),
    );
  }

  /** Deleted bots cannot receive a response; do not let their pending cards exhaust retention. */
  async pruneDeletedBots(botIds: ReadonlySet<string>): Promise<void> {
    await this.exclusive(`create:${this.directory()}`, async () => {
      const records = await this.records();
      await Promise.all(
        records
          .filter((card) => !botIds.has(card.botId))
          .map((card) =>
            this.exclusive(this.path(card.id), async () => {
              await rm(this.path(card.id), { force: true });
            }),
          ),
      );
      this.invalidateIndex();
    });
  }

  private async publish(card: Interaction, paseo: PaseoApi): Promise<void> {
    await paseo.agents
      .ref(card.agentId)
      .timeline.append({ type: "plugin", id: card.id, ...INTERACTION_CARD, data: { ...card } });
  }

  /** A failed projection must never make a successfully delivered answer look unsent. */
  private async publishQuietly(card: Interaction, paseo: PaseoApi): Promise<void> {
    await this.publish(card, paseo).catch((error: unknown) =>
      console.error("toolkit-bots: could not update an interactive card", error),
    );
  }

  async create(
    input: { botId: string; agentId: string; spec: InteractionSpec; key?: string; taskId?: string },
    paseo: PaseoApi,
  ): Promise<Interaction> {
    const spec = InteractionSpecSchema.parse(input.spec);
    const id = `i-${input.key ? createHash("sha256").update(`${input.agentId}\0${input.key}`).digest("hex").slice(0, 24) : randomBytes(12).toString("hex")}`;
    return this.exclusive(`create:${this.directory()}`, () =>
      this.exclusive(this.path(id), async () => {
        const existing = await this.read(id);
        if (existing) {
          if (
            existing.agentId !== input.agentId ||
            existing.botId !== input.botId ||
            (existing.taskId !== undefined && existing.taskId !== (input.taskId ?? null)) ||
            JSON.stringify(existing.spec) !== JSON.stringify(spec)
          )
            throw new Error(
              "This card key is already used for a different card. Choose another key.",
            );
          await this.publish(existing, paseo);
          return existing;
        }
        const records = await this.records();
        const active = records.filter(
          (card): card is Interaction =>
            !!card && (card.status === "pending" || card.status === "submitting"),
        );
        if (active.filter((card) => card.agentId === input.agentId).length >= 20)
          throw new Error(
            "This chat already has 20 unanswered cards. Wait for the user to answer or dismiss them.",
          );
        if (active.length >= 2000)
          throw new Error(
            "There are too many unanswered cards. Dismiss old cards before creating more.",
          );
        const card: Interaction = {
          id,
          botId: input.botId,
          agentId: input.agentId,
          taskId: input.taskId ?? null,
          ...(input.key ? { key: input.key } : {}),
          spec,
          status: "pending",
          response: null,
          createdAt: new Date().toISOString(),
          resolvedAt: null,
          error: null,
        };
        await this.write(card);
        try {
          await this.publish(card, paseo);
        } catch (error) {
          await rm(this.path(id), { force: true });
          throw error;
        }
        // Keep pending cards and the latest 500 answered cards. Old timeline snapshots still show their outcome.
        const settled = records
          .filter(
            (entry): entry is Interaction =>
              !!entry && (entry.status === "answered" || entry.status === "dismissed"),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        await Promise.all(
          settled
            .slice(500)
            .map((entry) => rm(this.path(entry.id), { force: true }).catch(() => {})),
        );
        return card;
      }),
    );
  }

  async get(id: string, agentId: string): Promise<Interaction | null> {
    const card = await this.read(id);
    if (card && card.agentId !== agentId) throw new Error("This card belongs to another chat.");
    return card;
  }

  /** Provider reopen/replacement can discard native rows. Restore from durable state without delivering an answer. */
  async restore(agentId: string, host: BotsHost, id?: string): Promise<number> {
    if (!id && !(await this.agentMayHaveCards(agentId))) return 0;
    return this.exclusive(`restore:${agentId}`, async () => {
      const paseo = host.requirePaseo();
      const snapshot = await paseo.agents.ref(agentId).refresh();
      const botId = snapshot?.agent.labels?.[BOT_LABEL];
      if (!botId || !(await host.bot(botId))) return 0;
      const records = id
        ? [await this.get(id, agentId)].filter((card): card is Interaction => !!card)
        : await this.records();
      const candidates = records
        .filter((card) => card.agentId === agentId && card.botId === botId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      if (!candidates.length) return 0;
      // Re-appending an unchanged item emits another timeline update. Check the
      // projection first so recovery is idempotent, including after replacement.
      const wanted = new Set(candidates.map((card) => card.id));
      const projected = new Map<string, string>();
      const awaiting = new Map(
        candidates
          .filter((card) => card.status === "submitting" && !card.taskId)
          .map((card) => [`bots-card-${card.id}`, card]),
      );
      const confirmed = new Set<string>();
      const timeline = paseo.agents.ref(agentId).timeline;
      let pages = 0;
      try {
        await walkTimelineBackwards(
          timeline,
          {
            signal: new AbortController().signal,
            limit: 200,
            projection: "projected",
            maxPages: 100,
          },
          (page) => {
            pages += 1;
            for (const { item } of page.entries) {
              if (item.type === "user_message" && awaiting.size) {
                const card = awaiting.get(interactionMessageId(item) ?? "");
                if (card && interactionReplySummary(card, item.text, item)) confirmed.add(card.id);
              }
              if (
                item.type !== "plugin" ||
                !isBotPlugin(item.pluginId) ||
                item.kind !== INTERACTION_CARD.kind ||
                item.version !== INTERACTION_CARD.version
              )
                continue;
              const parsed = InteractionSchema.safeParse(item.data);
              if (parsed.success && wanted.has(parsed.data.id))
                projected.set(parsed.data.id, JSON.stringify(parsed.data));
            }
            if (projected.size === wanted.size && confirmed.size === awaiting.size) return false;
          },
        );
      } catch (error) {
        if (error instanceof TimelineWalkError) {
          if (error.code === "readFailed") throw error.cause ?? error;
          if (error.code === "noProgress")
            throw new Error("Could not verify the saved card history. Reopen this chat to retry.", {
              cause: error,
            });
          if (error.code === "incomplete") {
            const cause = error.cause as
              | { pageError?: string | null; reset?: boolean; staleCursor?: boolean }
              | undefined;
            if (cause?.pageError) throw new Error(cause.pageError, { cause: error });
            if (cause?.reset || cause?.staleCursor)
              throw new Error("The chat changed while restoring its cards. Retry the chat.", {
                cause: error,
              });
          }
        }
        throw error;
      }
      if (pages >= 100 && projected.size < wanted.size) {
        throw new Error("Could not verify the saved card history. Reopen this chat to retry.");
      }
      let restored = 0;
      for (const candidate of candidates) {
        // Read under the same lock as respond, so recovery can never overwrite
        // a newly accepted answer with the earlier pending snapshot.
        await this.exclusive(this.path(candidate.id), async () => {
          let card = await this.get(candidate.id, agentId);
          if (!card || card.botId !== botId) return;
          if (card.status === "submitting" && card.response) {
            const gate = await this.gateFor(card);
            if (
              gate
                ? gate.delivered &&
                  gate.resolution?.value === this.decision(card, card.response).value
                : confirmed.has(card.id)
            ) {
              card = await this.settle(card, card.response);
            }
          }
          if (projected.get(card.id) === JSON.stringify(card)) return;
          await this.publish(card, paseo);
          restored++;
        });
      }
      return restored;
    });
  }

  async respond(
    id: string,
    agentId: string,
    input: InteractionResponse | undefined,
    host: BotsHost,
    resend = false,
  ): Promise<Interaction> {
    // 手动重试前先核对回执。恢复只更新卡片，不发送消息或推进任务。
    const retry = (await this.get(id, agentId))?.status === "submitting";
    if (retry) await this.restore(agentId, host, id);
    return this.exclusive(this.path(id), async () => {
      let card = await this.get(id, agentId);
      if (!card) throw new Error("This card is no longer available.");
      const response = input ? validateInteractionResponse(card.spec, input) : card.response;
      if (!response) throw new Error("Choose an answer before submitting this card.");
      if (card.response && responseSignature(card.response) !== responseSignature(response))
        throw new Error("This card has already received a different answer.");
      if (card.status === "answered" || card.status === "dismissed") return card;

      const paseo = host.requirePaseo();
      const bot = await host.bot(card.botId);
      if (!isBotActive(bot))
        throw new Error("This bot is no longer available. You can still copy the card's content.");
      const agent = paseo.agents.ref(agentId);
      const chat = await inspectBotChat(paseo, agentId, {
        access: { kind: "owner", botId: card.botId },
        deniedMessage: "The card's original chat is no longer available.",
        throwOnError: true,
      });
      if (!chat) throw new Error("The card's original chat is no longer available.");
      if (chat.archived) throw new Error("Restore this chat before answering its card.");

      const gate = await this.gateFor(card);
      // 结果未知的卡片只有在核对回执未果、且用户确认重发时才再次投递；仍在发送中的卡片（无错误）始终拒绝。
      const unknown =
        card.unconfirmed === true || !!card.error?.startsWith("Paseo received the response");
      if (!gate && card.status === "submitting" && (!retry || !card.error || (unknown && !resend)))
        throw new Error(
          "Delivery could not be confirmed. Check this chat before taking further action.",
        );
      if (gate && !tasksEnabled())
        throw new Error(
          "Task orchestration is disabled. Enable it before answering this decision.",
        );
      card = { ...card, taskId: gate?.taskId ?? null, status: "submitting", response, error: null };
      await this.write(card);
      await this.publishQuietly(card, paseo);
      try {
        if (gate) {
          const decision = this.decision(card, response);
          const result = await taskStore().resolveGate({
            gateId: gate.gateId,
            ...decision,
            by: "user",
          });
          if (result.gate.resolution?.value !== decision.value)
            throw new Error("A different decision was already recorded.");
        } else {
          await agent.send(interactionReplyText(card, response), {
            messageId: `bots-card-${card.id}`,
            activeTurnBehavior: "steer",
          });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        card = {
          ...card,
          unconfirmed: isOutcomeUnknownError(error),
          error: isOutcomeUnknownError(error)
            ? "Delivery could not be confirmed. Check this chat before taking further action."
            : message.slice(0, 1000) ||
              "The answer could not be delivered. Retry when the host reconnects.",
        };
        await this.write(card);
        await this.publishQuietly(card, paseo);
        throw error;
      }
      const settled = await this.settle(card, response);
      await this.publishQuietly(settled, paseo);
      return settled;
    });
  }

  private async settle(card: Interaction, response: InteractionResponse): Promise<Interaction> {
    const settled: Interaction = {
      ...card,
      unconfirmed: undefined,
      status: response.action === "dismiss" ? "dismissed" : "answered",
      resolvedAt: new Date().toISOString(),
      error: null,
    };
    await this.write(settled);
    return settled;
  }

  private async gateFor(card: Interaction) {
    if (card.taskId === null) return null;
    const linked = await taskStore().taskForInteraction(card.id);
    if (
      !linked &&
      !card.taskId &&
      !/^Task t-[a-z0-9]{12} is blocked until you answer\.$/.test(card.spec.description)
    )
      return null;
    if (
      !linked ||
      linked.gate.chatId !== card.agentId ||
      linked.task.targetBotId !== card.botId ||
      (card.taskId && card.taskId !== linked.task.taskId)
    )
      throw new Error(
        "The card's original task could not be verified. Check its decision before retrying.",
      );
    return { ...linked.gate, delivered: linked.delivered };
  }

  private decision(card: Interaction, response: InteractionResponse) {
    const text = response.text.trim();
    const options = card.spec.kind === "choice" ? card.spec.options : [];
    const selected = response.selected
      .map((id) => options.find((option) => option.id === id)?.label ?? id)
      .join(", ");
    return {
      value: (response.action === "dismiss"
        ? "dismissed"
        : text || selected || response.action
      ).slice(0, 2000),
      note: text ? response.text.slice(0, 4000) : null,
    };
  }
}

export const interactions = new InteractionStore();

export interface InteractionsHandle {
  stop: () => void;
  recover: (agentId: string) => void;
}

export function registerInteractions(
  server: PluginServerContext,
  host: BotsHost,
): InteractionsHandle {
  server.handle(interactionGetRpc, async ({ id, agentId, restore }, context) => {
    if (restore) {
      host.attach(context.paseo);
      await interactions.restore(agentId, host, id);
    }
    return { interaction: await interactions.get(id, agentId) };
  });
  server.handle(interactionRestoreRpc, async ({ agentId }, context) => {
    host.attach(context.paseo);
    return { restored: await interactions.restore(agentId, host) };
  });
  server.handle(interactionRespondRpc, async ({ id, agentId, response, resend }, context) => {
    host.attach(context.paseo);
    return { interaction: await interactions.respond(id, agentId, response, host, resend) };
  });
  let stopped = false;
  // send() may await lifecycle hooks while respond owns the card lock. Recovery
  // must stay detached from that send, or the two operations wait on each other.
  const recover = (agentId: string) => {
    if (stopped) return;
    void interactions
      .restore(agentId, host)
      .catch((error: unknown) =>
        console.error("toolkit-bots: could not restore interactive cards", error),
      );
  };
  let observedUpdate = false;
  // A settings update is authoritative only when it parsed successfully. Archived
  // bots remain in this set because restoring them also restores their pending cards.
  const prune = (state: Awaited<ReturnType<typeof host.settings.read>>) => {
    if (stopped || state.status !== "ready") return;
    void interactions
      .pruneDeletedBots(new Set(state.values.bots.map((bot) => bot.id)))
      .catch((error: unknown) =>
        console.error("toolkit-bots: could not prune deleted bots' interactive cards", error),
      );
  };
  const unsubscribe = host.settings.subscribe((state) => {
    observedUpdate = true;
    prune(state);
  });
  void host.settings
    .read()
    .then((state) => {
      if (!observedUpdate) prune(state);
    })
    .catch((error: unknown) =>
      console.error("toolkit-bots: could not read bots for card retention", error),
    );
  return {
    stop: () => {
      stopped = true;
      unsubscribe();
    },
    recover,
  };
}
