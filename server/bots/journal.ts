import { randomBytes } from "node:crypto";
import { readdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { redactSecrets } from "../../shared/bots/activity";
import { lineDiff } from "../../shared/bots/diff";
import { mergeConcurrentLines } from "../../shared/bots/memory-merge";
import { pluginDataPath } from "./bot-home";
import {
  MAIN_MEMORY,
  MAX_MEMORY_FILE_BYTES,
  memoryFilePath,
  memoryFolder,
  memoryRevision,
  ownsProjectsTopic,
} from "./memory";
import { atomicWrite, ensureRealDirectory, missingFile, readRegularText } from "./files";

// OpenMausBot's memory journal: every change to a bot's MEMORY.md and topic
// files, with the earlier text so it can be undone. Bots edit their memory with
// their own file tools, so their changes are found by comparing the files when
// a turn starts and ends. The journal lives outside the bots' folders so a bot
// can't rewrite its own history. The daily log is the app's own and isn't journaled.

const KEEP = 200;
const MAX_BEFORE_BYTES = 512 * 1024;

export interface JournalEntry {
  id: string;
  at: string;
  /** "MEMORY.md" or a topic file's name, as the memory RPCs name them. */
  file: string;
  actor: "bot" | "you";
  /** "merge"：并行会话按旧副本写回后，回合结束时放回被覆盖的行或再删掉被带回的行。 */
  via: "chat" | "app" | "disk" | "undo" | "merge";
  chat: { id: string; title: string } | null;
  kind: "created" | "edited" | "deleted";
  /** The text before the change; null for a new file or one too large to keep. */
  before: string | null;
  diff: string;
  added: number;
  removed: number;
}

type Snapshot = Map<string, string>;

function journalPath(botId: string): string {
  return join(pluginDataPath(), "journal", `${botId}.ndjson`);
}

/** MEMORY.md (when it exists) and every topic file, by name. */
async function snapshot(botId: string): Promise<Snapshot> {
  const files: Snapshot = new Map();
  const main = await readRegularText(memoryFilePath(botId, MAIN_MEMORY), MAX_MEMORY_FILE_BYTES);
  if (main !== null) files.set(MAIN_MEMORY, main);
  const entries = await readdir(join(memoryFolder(botId), "memory"), { withFileTypes: true }).catch(
    (error: unknown) => {
      if (missingFile(error)) return [];
      throw error;
    },
  );
  for (const name of entries
    .filter((entry) => entry.isFile() && /^[A-Za-z0-9 ._-]+\.md$/.test(entry.name))
    .map((entry) => entry.name)
    .sort()) {
    const text = await readRegularText(memoryFilePath(botId, name), MAX_MEMORY_FILE_BYTES);
    if (text !== null && !ownsProjectsTopic(name, text)) files.set(name, text);
  }
  return files;
}

const MAX_SEEN_BOTS = 64;
/** 每个 Bot 最多记住这么多个进行中的回合；再多就丢掉最早的。 */
const MAX_OPEN_TURNS = 32;
/** 超过这个时长仍未结束的回合视为已丢失（例如守护进程崩溃后没有收到结束事件）。 */
const OPEN_TURN_TTL_MS = 6 * 60 * 60 * 1000;

/** 一个进行中的回合：开始时磁盘上的记忆（start）和 journal 当时已记下的状态（base）。 */
interface OpenTurn {
  at: number;
  start: Snapshot;
  base: Snapshot;
}

export class MemoryJournal {
  /** What each bot's memory looked like when the journal last checked. */
  private readonly seen = new Map<string, Snapshot>();
  /** 每个 Bot 正在进行的回合，按会话 id；用于并行会话的归属和写丢补救。 */
  private readonly open = new Map<string, Map<string, OpenTurn>>();
  private readonly queues = new Map<string, Promise<unknown>>();

  private rememberSeen(botId: string, snap: Snapshot): void {
    this.seen.delete(botId);
    this.seen.set(botId, snap);
    while (this.seen.size > MAX_SEEN_BOTS) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
      this.open.delete(oldest);
    }
  }

  /** 该 Bot 仍在进行的回合；顺手清掉超时的。 */
  private openTurns(botId: string): Map<string, OpenTurn> {
    let turns = this.open.get(botId);
    if (!turns) {
      turns = new Map();
      this.open.set(botId, turns);
    }
    const now = Date.now();
    for (const [chatId, turn] of turns) if (now - turn.at > OPEN_TURN_TTL_MS) turns.delete(chatId);
    return turns;
  }

  /** Runs one change per bot at a time. */
  private serial<T>(botId: string, work: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(botId) ?? Promise.resolve()).then(work);
    const settled = next
      .catch(() => {})
      .finally(() => {
        if (this.queues.get(botId) === settled) this.queues.delete(botId);
      });
    this.queues.set(botId, settled);
    return next;
  }

  /**
   * A turn is starting: anything that changed since the last look was done outside the app.
   * 同一个 Bot 还有其他回合在进行时不这样记：那些改动更可能是它们做的，
   * 留给它们的回合结束时记（归属是近似的：记到最先结束的那个会话上）。
   * 传入 chatId 时记下本回合开始时的快照，回合结束时据此补救并行写丢。
   */
  begin(botId: string, chatId?: string): Promise<void> {
    return this.serial(botId, async () => {
      const current = await snapshot(botId);
      const turns = this.openTurns(botId);
      const othersOpen = [...turns.keys()].some((id) => id !== chatId);
      const previous = this.seen.get(botId);
      if (previous && !othersOpen)
        await this.record(botId, previous, current, { actor: "you", via: "disk", chat: null });
      if (!previous || !othersOpen) this.rememberSeen(botId, current);
      if (chatId === undefined) return;
      turns.delete(chatId);
      turns.set(chatId, {
        at: Date.now(),
        start: new Map(current),
        base: new Map(this.seen.get(botId) ?? current),
      });
      while (turns.size > MAX_OPEN_TURNS) {
        const oldest = turns.keys().next().value;
        if (oldest === undefined) break;
        turns.delete(oldest);
      }
    });
  }

  /**
   * A turn ended: what changed during it was the bot's doing in that chat.
   * 若这期间其他会话或应用改过同一个文件，而本会话按旧副本写回抹掉了它们，
   * 就把被抹掉的行放回、把被带回的已删行再删掉，并单独记一条 via: "merge"。
   */
  end(botId: string, chat: { id: string; title: string }): Promise<void> {
    return this.serial(botId, async () => {
      const turns = this.openTurns(botId);
      const turn = turns.get(chat.id);
      turns.delete(chat.id);
      const current = await snapshot(botId);
      const previous = this.seen.get(botId);
      // After a restart there's nothing to compare with until the next turn.
      if (!previous) {
        this.rememberSeen(botId, current);
        return;
      }
      await this.record(botId, previous, current, { actor: "bot", via: "chat", chat });
      const settled = new Map(current);
      if (turn) await this.mergeConcurrent(botId, turn, previous, settled, chat);
      this.rememberSeen(botId, settled);
    });
  }

  /** 逐个文件补救并行写丢；只处理回合结束时仍存在的文件（整个删掉算有意为之）。 */
  private async mergeConcurrent(
    botId: string,
    turn: OpenTurn,
    seen: Snapshot,
    current: Snapshot,
    chat: { id: string; title: string },
  ): Promise<void> {
    // 循环里会改写 current，先取一份快照再遍历。
    for (const [file, text] of Array.from(current)) {
      const base = turn.base.get(file) ?? "";
      const latest = seen.get(file) ?? "";
      if (base === latest) continue;
      const merged = mergeConcurrentLines({
        base,
        start: turn.start.get(file) ?? "",
        seen: latest,
        current: text,
      });
      if (merged.text === text) continue;
      if (Buffer.byteLength(merged.text, "utf8") > MAX_MEMORY_FILE_BYTES) continue;
      const path = memoryFilePath(botId, file);
      // 文件在快照之后又被改过就不动它，留给下一次比对。
      if ((await readRegularText(path, MAX_MEMORY_FILE_BYTES)) !== text) continue;
      await atomicWrite(path, merged.text);
      current.set(file, merged.text);
      await this.append(botId, file, text, merged.text, { actor: "bot", via: "merge", chat });
    }
  }

  /** The app is about to write or delete a memory file (null) for the person. */
  write(
    botId: string,
    file: string,
    text: string | null,
    via: "app" | "undo" = "app",
    expectedRevision?: string | null,
  ): Promise<void> {
    return this.serial(botId, () => this.apply(botId, file, text, via, expectedRevision));
  }

  private async apply(
    botId: string,
    file: string,
    text: string | null,
    via: "app" | "undo",
    expectedRevision?: string | null,
  ): Promise<void> {
    const path = memoryFilePath(botId, file);
    await ensureRealDirectory(memoryFolder(botId), dirname(path));
    const before = await readRegularText(path, MAX_MEMORY_FILE_BYTES);
    if (ownsProjectsTopic(file, before))
      throw new Error(
        "This file is generated from project links. Edit the notes in Projects instead.",
      );
    if (expectedRevision !== undefined && memoryRevision(before) !== expectedRevision)
      throw new Error(
        expectedRevision === null
          ? "This memory file already exists. Choose another name or edit the existing file."
          : "This memory file changed since you opened it. Reopen it to review the latest version before saving.",
      );
    if (text === null) await rm(path, { force: true });
    else {
      if (Buffer.byteLength(text, "utf8") > MAX_MEMORY_FILE_BYTES)
        throw new Error("A memory file must be at most 2 MB.");
      await atomicWrite(path, text);
    }
    await this.append(botId, file, before, text, { actor: "you", via, chat: null });
    const seen = this.seen.get(botId);
    if (seen) {
      if (text === null) seen.delete(file);
      else seen.set(file, text);
    }
  }

  async list(botId: string, limit = 50): Promise<JournalEntry[]> {
    return (await this.load(botId)).reverse().slice(0, limit);
  }

  /** Puts a file back the way it was before an entry; the undo is journaled too. */
  undo(botId: string, id: string): Promise<void> {
    return this.serial(botId, async () => {
      const entry = (await this.load(botId)).find((candidate) => candidate.id === id);
      if (!entry) throw new Error("That change is no longer in the journal.");
      if (entry.kind !== "created" && entry.before === null)
        throw new Error("This change was too large to keep a copy of.");
      // Undoing a new topic file deletes it; MEMORY.md is emptied instead.
      const restore =
        entry.kind === "created" ? (entry.file === MAIN_MEMORY ? "" : null) : entry.before;
      await this.apply(botId, entry.file, restore, "undo");
    });
  }

  private async record(
    botId: string,
    previous: Snapshot,
    current: Snapshot,
    who: Pick<JournalEntry, "actor" | "via" | "chat">,
  ): Promise<void> {
    for (const file of new Set([...previous.keys(), ...current.keys()])) {
      const before = previous.get(file) ?? null;
      const after = current.get(file) ?? null;
      if (before !== after) await this.append(botId, file, before, after, who);
    }
  }

  private async append(
    botId: string,
    file: string,
    before: string | null,
    after: string | null,
    who: Pick<JournalEntry, "actor" | "via" | "chat">,
  ): Promise<void> {
    if (before === after) return;
    const { diff, added, removed } = lineDiff(
      redactSecrets(before ?? ""),
      redactSecrets(after ?? ""),
    );
    const entry: JournalEntry = {
      id: `j-${randomBytes(5).toString("hex")}`,
      at: new Date().toISOString(),
      file,
      ...who,
      kind: before === null ? "created" : after === null ? "deleted" : "edited",
      before:
        before !== null && Buffer.byteLength(before, "utf8") <= MAX_BEFORE_BYTES ? before : null,
      diff,
      added,
      removed,
    };
    const entries = [...(await this.load(botId)), entry].slice(-KEEP);
    await atomicWrite(
      journalPath(botId),
      entries.map((item) => JSON.stringify(item)).join("\n") + "\n",
    );
  }

  private async load(botId: string): Promise<JournalEntry[]> {
    const text = await readFile(journalPath(botId), "utf8").catch((error: unknown) => {
      if (missingFile(error)) return "";
      throw error;
    });
    const entries: JournalEntry[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        entries.push(JSON.parse(line) as JournalEntry);
      } catch {
        // A torn line from a crash; skip it.
      }
    }
    return entries;
  }
}
