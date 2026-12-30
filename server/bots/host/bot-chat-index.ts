import { BOT_LABEL } from "../../../shared/bots/bot";
import { ROUTINE_LABEL } from "../../../shared/bots/chat";
import type { PaseoApi } from "../../platform/paseo/types";
import { inspectBotChat } from "../chat-inspection";

// chat -> bot 的归属索引。
// 1. 从 agent.open.before 的 request.labels 直接预热缓存（普通 dsh/agy/codex 会话记为 null，后续零 IPC）；
// 2. 对同一 agentId 的并发查询做 in-flight Promise 去重；
// 3. 对已确认的 Bot 会话短时缓存 BotChatInfo，减少权限检查等热路径上的 refresh()。

const MAX_CACHE_ENTRIES = 500;
const CHAT_INFO_TTL_MS = 30_000;

export interface BotChatInfo {
  botId: string;
  title: string | null;
  routineId: string | null;
  labels: Record<string, string>;
}

interface CachedInfo {
  info: BotChatInfo;
  expiresAt: number;
}

export class BotChatIndex {
  private readonly chatBots = new Map<string, string | null>();
  private readonly chatInfos = new Map<string, CachedInfo>();
  private readonly inFlight = new Map<string, Promise<BotChatInfo | null>>();

  constructor(private readonly currentPaseo: () => PaseoApi | null) {}

  private rememberBotId(agentId: string, botId: string | null): void {
    this.chatBots.delete(agentId);
    this.chatBots.set(agentId, botId);
    if (botId === null) this.chatInfos.delete(agentId);
    // 局部 LRU 淘汰最旧条目，避免整表 .clear() 引发负缓存雪崩。
    while (this.chatBots.size > MAX_CACHE_ENTRIES) {
      const oldest = this.chatBots.keys().next().value;
      if (oldest === undefined) break;
      this.chatBots.delete(oldest);
      this.chatInfos.delete(oldest);
    }
  }

  /** 在 agent.open.before 等已携带 labels 的钩子中预热归属缓存，避免后续多余 IPC。 */
  rememberFromLabels(
    agentId: string,
    labels: Record<string, string>,
    title?: string | null,
  ): string | null {
    const botId = labels[BOT_LABEL] || null;
    this.rememberBotId(agentId, botId);
    if (botId && title !== undefined) {
      this.chatInfos.set(agentId, {
        info: {
          botId,
          title,
          routineId: labels[ROUTINE_LABEL] ?? null,
          labels: { ...labels },
        },
        expiresAt: Date.now() + CHAT_INFO_TTL_MS,
      });
    }
    return botId;
  }

  /** 使指定会话的 BotChatInfo 短时缓存失效（保留已确认的 botId 归属）。 */
  invalidateInfo(agentId: string): void {
    this.chatInfos.delete(agentId);
  }

  /** 一个 bot chat 的 bot、当前标题（Paseo 用首条消息给 chat 命名）、routine 与 labels；其他 agent 返回 null。 */
  async chatOf(agentId: string, options?: { forceRefresh?: boolean }): Promise<BotChatInfo | null> {
    if (this.chatBots.get(agentId) === null) return null;
    if (!options?.forceRefresh) {
      const cached = this.chatInfos.get(agentId);
      if (cached && cached.expiresAt > Date.now()) return cached.info;
    }
    const existing = this.inFlight.get(agentId);
    if (existing) return existing;
    const paseo = this.currentPaseo();
    if (!paseo) return null;
    const task = inspectBotChat(paseo, agentId)
      .then((chat): BotChatInfo | null => {
        if (!chat) return null;
        const botId = chat.labels[BOT_LABEL] || null;
        this.rememberBotId(agentId, botId);
        if (!botId) return null;
        const info: BotChatInfo = {
          botId,
          title: chat.title,
          routineId: chat.labels[ROUTINE_LABEL] ?? null,
          labels: chat.labels,
        };
        this.chatInfos.set(agentId, { info, expiresAt: Date.now() + CHAT_INFO_TTL_MS });
        return info;
      })
      .finally(() => {
        if (this.inFlight.get(agentId) === task) this.inFlight.delete(agentId);
      });
    this.inFlight.set(agentId, task);
    return task;
  }

  /** chat 创建时 label 里带的 bot；其他 agent 返回 null。 */
  async botIdOf(agentId: string): Promise<string | null> {
    const known = this.chatBots.get(agentId);
    if (known !== undefined) {
      // 命中后刷新 LRU 顺序。
      this.chatBots.delete(agentId);
      this.chatBots.set(agentId, known);
      return known;
    }
    return (await this.chatOf(agentId))?.botId ?? null;
  }
}
