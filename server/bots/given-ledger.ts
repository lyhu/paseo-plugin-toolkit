import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Bot } from "../../shared/bots/bot";
import { contextNote, type ContextNoteResult } from "../../shared/bots/context-note";
import { pluginDataPath } from "./bot-home";
import { atomicWrite, missingFile, readRegularText } from "./files";
import { MAIN_MEMORY, MAX_MEMORY_FILE_BYTES, memoryFilePath } from "./memory";

// 轻量「已给账本」：记住每个会话上次拿到的人设/常驻指令和 MEMORY.md 的指纹。
// - 第一次见到一个会话（它的首个回合开始）时记下当前指纹，视为系统提示词里已经给过；
// - 会话的每个回合结束时更新记忆指纹：回合里 Bot 自己改的记忆它当然知道；
// - 应用代发消息前调用 take()：指纹变了就生成一段上下文更新，并把账本更新为当前值，
//   所以同一个变化只提示一次。
// 只覆盖经由插件发出的消息（Bots 输入框）；在 Paseo 原生界面直接输入的消息无法加注。

const MAX_ENTRIES = 500;

/** 已生成但尚未确认送达的上下文更新；客户端 ack 前不推进已给指纹。 */
interface Pending {
  token: string;
  persona: string;
  memory: string | null;
  at: number;
}

interface Given {
  persona: string;
  memory: string | null;
  at: number;
  pending?: Pending;
}

function parsePending(value: unknown): Pending | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const { token, persona, memory, at } = record;
  if (typeof token !== "string" || !token) return null;
  if (typeof persona !== "string") return null;
  if (memory !== null && typeof memory !== "string") return null;
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  return { token, persona, memory, at };
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

function personaPrint(bot: Bot): string {
  return hash(JSON.stringify([bot.name, bot.title, bot.description, bot.soul]));
}

async function memoryPrint(botId: string): Promise<string | null> {
  const text = await readRegularText(
    memoryFilePath(botId, MAIN_MEMORY),
    MAX_MEMORY_FILE_BYTES,
  ).catch(() => null);
  return text === null ? null : hash(text);
}

export class GivenLedger {
  private entries: Map<string, Given> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly path: string = join(pluginDataPath(), "given.json")) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }

  private async load(): Promise<Map<string, Given>> {
    if (this.entries) return this.entries;
    const text = await readFile(this.path, "utf8").catch((error: unknown) => {
      if (missingFile(error)) return "";
      throw error;
    });
    const entries = new Map<string, Given>();
    try {
      const parsed = text ? (JSON.parse(text) as Record<string, Given>) : {};
      for (const [agentId, given] of Object.entries(parsed)) {
        if (!given || typeof given.persona !== "string") continue;
        const pending = parsePending(given.pending);
        entries.set(agentId, {
          persona: given.persona,
          memory: typeof given.memory === "string" ? given.memory : null,
          at: typeof given.at === "number" ? given.at : 0,
          ...(pending ? { pending } : {}),
        });
      }
    } catch {
      // 账本损坏只会让下一条消息少一次提示，从头再记。
    }
    this.entries = entries;
    return entries;
  }

  private async save(entries: Map<string, Given>): Promise<void> {
    while (entries.size > MAX_ENTRIES) {
      const oldest = [...entries].sort((a, b) => a[1].at - b[1].at)[0]?.[0];
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
    await atomicWrite(this.path, JSON.stringify(Object.fromEntries(entries)));
  }

  private async current(bot: Bot, local: boolean): Promise<Given> {
    return {
      persona: personaPrint(bot),
      memory: local ? await memoryPrint(bot.id) : null,
      at: Date.now(),
    };
  }

  /** 会话的回合开始：第一次见到它时记下当前指纹。 */
  observe(agentId: string, bot: Bot, local = true): Promise<void> {
    return this.serial(async () => {
      const entries = await this.load();
      if (entries.has(agentId)) return;
      entries.set(agentId, await this.current(bot, local));
      await this.save(entries);
    });
  }

  /** 会话的回合结束：它自己改的记忆算已知。 */
  absorbMemory(agentId: string, bot: Bot, local = true): Promise<void> {
    return this.serial(async () => {
      const entries = await this.load();
      const given = entries.get(agentId);
      // 有未确认的上下文更新时不推进也不丢弃 pending：下一条消息仍会重发同一提示，
      // 回合中的新变化则由下一次 peek 基于旧 given 重新生成并替换 pending。
      if (given?.pending) return;
      const now = await this.current(bot, local);
      if (given && given.memory === now.memory) return;
      entries.set(agentId, {
        persona: given?.persona ?? now.persona,
        memory: now.memory,
        at: now.at,
      });
      await this.save(entries);
    });
  }

  private noteFor(given: Given, now: Given, bot: Bot, memoryPath?: string): string | null {
    return contextNote({
      persona:
        given.persona === now.persona
          ? null
          : { name: bot.name, title: bot.title, description: bot.description, soul: bot.soul },
      memoryPath:
        given.memory !== now.memory && now.memory !== null
          ? (memoryPath ?? memoryFilePath(bot.id, MAIN_MEMORY))
          : null,
    });
  }

  /**
   * 应用要往这个会话发消息：返回需要加在前面的上下文更新（没有变化时为 null），
   * 并把账本更新为当前值。第一次见到的会话只记下指纹，不提示。
   * 旧客户端（不传 defer）沿用这一立即推进账本的语义。
   */
  take(
    agentId: string,
    bot: Bot,
    { local = true, memoryPath }: { local?: boolean; memoryPath?: string } = {},
  ): Promise<string | null> {
    return this.serial(async () => {
      const entries = await this.load();
      const given = entries.get(agentId);
      const now = await this.current(bot, local);
      if (given && given.persona === now.persona && given.memory === now.memory) return null;
      entries.set(agentId, now);
      await this.save(entries);
      if (!given) return null;
      return this.noteFor(given, now, bot, memoryPath);
    });
  }

  /**
   * 读取上下文更新但不推进已给账本：返回本次提示与确认凭据 token。
   * 同一变化在确认前重复读取会复用同一个 token，多窗口同时取到也不会重复推进；
   * 客户端超时或发送失败时账本保持原值，下一条消息仍能拿到同一段提示。
   */
  peek(
    agentId: string,
    bot: Bot,
    { local = true, memoryPath }: { local?: boolean; memoryPath?: string } = {},
  ): Promise<ContextNoteResult> {
    return this.serial(async () => {
      const entries = await this.load();
      const given = entries.get(agentId);
      const now = await this.current(bot, local);
      if (!given) {
        // 第一次见到的会话只记下基线指纹，不提示。
        entries.set(agentId, now);
        await this.save(entries);
        return { note: null, token: null };
      }
      if (given.persona === now.persona && given.memory === now.memory) {
        // 变化已确认送达（或已由回合结束吸收），清掉遗留的未确认记录。
        if (given.pending) {
          delete given.pending;
          await this.save(entries);
        }
        return { note: null, token: null };
      }
      const pending = given.pending;
      const sameChange =
        pending !== undefined && pending.persona === now.persona && pending.memory === now.memory;
      const token = sameChange && pending ? pending.token : randomUUID();
      entries.set(agentId, {
        persona: given.persona,
        memory: given.memory,
        at: given.at,
        pending: { token, persona: now.persona, memory: now.memory, at: now.at },
      });
      await this.save(entries);
      return { note: this.noteFor(given, now, bot, memoryPath), token };
    });
  }

  /**
   * 客户端确认带上下文更新的消息已成功发出：仅当 token 仍是当前未确认记录时推进账本。
   * 旧 token（已被更新的变化替换或已确认过）直接忽略，避免回退账本造成重复提示。
   */
  ack(agentId: string, token: string): Promise<boolean> {
    if (!token) return Promise.resolve(false);
    return this.serial(async () => {
      const entries = await this.load();
      const given = entries.get(agentId);
      const pending = given?.pending;
      if (!given || !pending || pending.token !== token) return false;
      entries.set(agentId, {
        persona: pending.persona,
        memory: pending.memory,
        at: Math.max(pending.at, Date.now()),
      });
      await this.save(entries);
      return true;
    });
  }
}
