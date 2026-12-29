import { readdir, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  BOT_CHATS_FOLDER,
  ChatLedgerSchema,
  ChatTranscriptSchema,
  LEGACY_BOT_CHATS_DIR,
  PendingImportSchema,
  type ChatLedger,
  type ChatTranscript,
  type PendingImport,
  type StoredBotChatMeta,
  type StoredChatMessage,
} from "../../../shared/bots/chat-records";
import { pluginDataPath } from "../bot-home";
import { atomicWrite, ensureRealDirectory, missingFile, readRegularText } from "../files";

// 会话存档的文件层：每个机器人一个目录，账本 index.json + 每会话一个正文文件。
// 同一机器人的全部读写都经过一条串行队列；写入原子化、权限 0600。

const LEDGER_FILE = "index.json";
const TRANSCRIPTS = "transcripts";
const PENDING_IMPORT = "pending-import.json";
const MAX_LEDGER_BYTES = 16 * 1024 * 1024;
const MAX_TRANSCRIPT_READ_BYTES = 8 * 1024 * 1024;
const MAX_IMPORT_BYTES = 4 * 1024 * 1024;

const BOT_ID_PATTERN = /^[a-z0-9-]{1,200}$/;
const CHAT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

function paseoHome(): string {
  return process.env.PASEO_HOME || join(homedir(), ".paseo");
}

/** `$PASEO_HOME/plugin-data/toolkit-bots/chats`。 */
export function chatArchiveRoot(): string {
  return join(pluginDataPath(), BOT_CHATS_FOLDER);
}

/** v1 未发布格式的目录：`$PASEO_HOME/toolkit/bots/chats`。 */
export function legacyChatRecordsDir(): string {
  return join(paseoHome(), ...LEGACY_BOT_CHATS_DIR);
}

export function validBotId(botId: string): boolean {
  return BOT_ID_PATTERN.test(botId);
}

export function validChatId(chatId: string): boolean {
  return CHAT_ID_PATTERN.test(chatId);
}

function emptyLedger(): ChatLedger {
  return { version: 2, chats: [] };
}

function corruptName(path: string): string {
  return `${path}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class ChatArchiveStore {
  private readonly queues = new Map<string, Promise<unknown>>();
  /** 本次运行中发现并改名保留的损坏文件数。 */
  corrupt = 0;
  lastError: string | null = null;

  constructor(readonly root: string = chatArchiveRoot()) {}

  private botDir(botId: string): string {
    if (!validBotId(botId)) throw new Error(`Invalid bot id: ${botId}`);
    return join(this.root, botId);
  }

  private ledgerPath(botId: string): string {
    return join(this.botDir(botId), LEDGER_FILE);
  }

  private transcriptPath(botId: string, chatId: string): string {
    if (!validChatId(chatId)) throw new Error(`Invalid chat id: ${chatId}`);
    return join(this.botDir(botId), TRANSCRIPTS, `${chatId}.json`);
  }

  private noteError(context: string, error: unknown): void {
    this.lastError = `${context}: ${errorMessage(error)}`;
    console.warn(`toolkit-bots: ${context}`, error);
  }

  private async quarantine(path: string, error: unknown): Promise<void> {
    this.corrupt += 1;
    this.noteError("a saved chat file was unreadable and was set aside", error);
    await rename(path, corruptName(path)).catch(() => {});
  }

  /** 在该机器人的串行队列中执行；失败不会阻塞后续任务。 */
  enqueue<T>(botId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(botId) ?? Promise.resolve();
    const next = previous.then(work);
    this.queues.set(
      botId,
      next.catch(() => {}),
    );
    return next;
  }

  /** 读取账本；内容损坏时改名保留，并从正文文件自带的元数据重建。只在队列内调用。 */
  private async loadLedger(botId: string): Promise<ChatLedger> {
    const path = this.ledgerPath(botId);
    const text = await readRegularText(path, MAX_LEDGER_BYTES);
    if (text === null) return emptyLedger();
    try {
      return ChatLedgerSchema.parse(JSON.parse(text));
    } catch (error) {
      await this.quarantine(path, error);
      const rebuilt = await this.rebuildLedger(botId);
      await this.writeLedger(botId, rebuilt);
      return rebuilt;
    }
  }

  private async rebuildLedger(botId: string): Promise<ChatLedger> {
    const ledger = emptyLedger();
    const dir = join(this.botDir(botId), TRANSCRIPTS);
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const transcript = await this.loadTranscript(botId, name.slice(0, -5));
      if (transcript && transcript.chat.botId === botId) ledger.chats.push(transcript.chat);
    }
    return ledger;
  }

  private async writeLedger(botId: string, ledger: ChatLedger): Promise<void> {
    await ensureRealDirectory(this.root, this.botDir(botId));
    await atomicWrite(this.ledgerPath(botId), JSON.stringify(ledger, null, 2));
  }

  private async loadTranscript(botId: string, chatId: string): Promise<ChatTranscript | null> {
    if (!validChatId(chatId)) return null;
    const path = this.transcriptPath(botId, chatId);
    let text: string | null;
    try {
      text = await readRegularText(path, MAX_TRANSCRIPT_READ_BYTES);
    } catch (error) {
      this.noteError("couldn't read a saved chat transcript", error);
      return null;
    }
    if (text === null) return null;
    try {
      return ChatTranscriptSchema.parse(JSON.parse(text));
    } catch (error) {
      await this.quarantine(path, error);
      return null;
    }
  }

  /** 读取账本（经过队列，保证与写入有序）。 */
  readLedger(botId: string): Promise<ChatLedger> {
    return this.enqueue(botId, () => this.loadLedger(botId));
  }

  /**
   * 在队列中修改账本。`work` 返回 `false` 表示没有变化、不写盘；
   * `work` 内可调用 {@link ChatArchiveStore.writeTranscriptUnsafe} 写正文（同在队列中）。
   */
  mutate(
    botId: string,
    work: (ledger: ChatLedger) => Promise<boolean | void> | boolean | void,
  ): Promise<void> {
    return this.enqueue(botId, async () => {
      const ledger = await this.loadLedger(botId);
      const draft: ChatLedger = { version: 2, chats: ledger.chats.map((chat) => ({ ...chat })) };
      if ((await work(draft)) === false) return;
      await this.writeLedger(botId, draft);
    });
  }

  /** 读取正文；不存在或损坏时返回 null（损坏文件会被改名保留）。 */
  readTranscript(botId: string, chatId: string): Promise<ChatTranscript | null> {
    return this.enqueue(botId, () => this.loadTranscript(botId, chatId));
  }

  /** 只在 {@link mutate} 的 `work` 内部调用：读取正文而不重新排队。 */
  readTranscriptUnsafe(botId: string, chatId: string): Promise<ChatTranscript | null> {
    return this.loadTranscript(botId, chatId);
  }

  /** 只在 {@link mutate} 的 `work` 内部调用：写入正文而不重新排队。 */
  async writeTranscriptUnsafe(
    botId: string,
    chat: StoredBotChatMeta,
    messages: StoredChatMessage[],
  ): Promise<void> {
    const path = this.transcriptPath(botId, chat.id);
    await ensureRealDirectory(this.root, join(this.botDir(botId), TRANSCRIPTS));
    const transcript: ChatTranscript = { version: 2, chat, messages };
    await atomicWrite(path, JSON.stringify(transcript));
  }

  /** 列出有存档目录的机器人。 */
  async listBots(): Promise<string[]> {
    const names = await readdir(this.root, { withFileTypes: true }).catch((error: unknown) => {
      if (missingFile(error)) return [];
      throw error;
    });
    return names
      .filter((entry) => entry.isDirectory() && validBotId(entry.name))
      .map((entry) => entry.name);
  }

  /** 取出导入脚本留下的待合并文件；读取成功后由调用方在合并完成时删除。 */
  async readPendingImport(botId: string): Promise<PendingImport | null> {
    const path = join(this.botDir(botId), PENDING_IMPORT);
    let text: string | null;
    try {
      text = await readRegularText(path, MAX_IMPORT_BYTES);
    } catch (error) {
      this.noteError("couldn't read a pending chat import", error);
      return null;
    }
    if (text === null) return null;
    try {
      return PendingImportSchema.parse(JSON.parse(text));
    } catch (error) {
      await this.quarantine(path, error);
      return null;
    }
  }

  async removePendingImport(botId: string): Promise<void> {
    await rm(join(this.botDir(botId), PENDING_IMPORT), { force: true });
  }

  /** 删除全部（或指定机器人的）正文副本，账本保留并把正文状态重置为 none。 */
  async purgeTranscripts(): Promise<number> {
    let removed = 0;
    for (const botId of await this.listBots()) {
      await this.mutate(botId, async (ledger) => {
        const dir = join(this.botDir(botId), TRANSCRIPTS);
        const names = await readdir(dir).catch(() => [] as string[]);
        removed += names.filter((name) => name.endsWith(".json")).length;
        await rm(dir, { recursive: true, force: true });
        for (const chat of ledger.chats) {
          chat.transcript = { state: "none", capturedAt: null, activityAt: null, truncated: false };
          chat.messageCount = 0;
          delete chat.preview;
        }
      });
    }
    return removed;
  }

  /** 磁盘占用与正文文件数。 */
  async usage(): Promise<{ bytes: number; transcripts: number }> {
    let bytes = 0;
    let transcripts = 0;
    for (const botId of await this.listBots()) {
      const dir = this.botDir(botId);
      const ledger = await stat(join(dir, LEDGER_FILE)).catch(() => null);
      bytes += ledger?.size ?? 0;
      const names = await readdir(join(dir, TRANSCRIPTS)).catch(() => [] as string[]);
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const info = await stat(join(dir, TRANSCRIPTS, name)).catch(() => null);
        if (!info) continue;
        bytes += info.size;
        transcripts += 1;
      }
    }
    return { bytes, transcripts };
  }

  /** 仅测试用：等待某个机器人的排队任务完成。 */
  async flush(botId: string): Promise<void> {
    await this.queues.get(botId);
  }
}
