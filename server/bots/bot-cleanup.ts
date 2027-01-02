import { randomBytes } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { BOT_LABEL } from "../../shared/bots/sdk";
import { listMatchingAgents } from "../platform/paseo/agents";
import type { PaseoApi } from "../platform/paseo/types";
import { botDataPath, pluginDataPath } from "./bot-home";
import { chatArchiveRoot, validBotId } from "./chat-archive/store";
import { missingFile } from "./files";

// 删除 Bot 的影响说明与可选的本机数据清理。
// 删除 Bot 只移除设置里的条目；它的文件夹（记忆、技能、上传）、记忆 journal 和会话存档
// 仍留在本机。这里先告诉用户会留下什么，用户选择清理时只处理能确定属于这个 Bot 的数据，
// 并且整体移入 `plugin-data/toolkit-bots/trash/`，而不是直接删掉，误操作时还能找回。
// Paseo 里的会话本身由 Paseo 管理，这里不动。

/** 统计文件夹大小时最多看这么多个条目，避免巨大的目录拖慢确认框。 */
const MAX_WALK_ENTRIES = 5000;
const CHAT_PAGE = 200;
/** 读取一个 Bot 会话列表的上限；超时按无法确认处理，避免挂起整个确认框或清理。 */
const CHAT_LIST_TIMEOUT_MS = 4000;

export interface BotDataSummary {
  /** Bot 的文件夹（会话的工作目录，记忆、技能和上传都在里面）。 */
  folder: string;
  folderExists: boolean;
  /** 文件夹内的文件数与字节数；条目过多时为下限。 */
  files: number;
  bytes: number;
  /** 统计是否因为条目过多而提前结束。 */
  partial: boolean;
  /** Plugin 存档里记下的会话数。 */
  archivedChats: number;
  /** 是否有记忆修改记录。 */
  journal: boolean;
  /** Paseo 里属于该 Bot 的会话数与正在运行的会话数；读不到时为 null。 */
  chats: number | null;
  running: number | null;
}

function journalFile(botId: string): string {
  return join(pluginDataPath(), "journal", `${botId}.ndjson`);
}

function archiveFolder(botId: string): string {
  return join(chatArchiveRoot(), botId);
}

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    (error: unknown) => {
      if (missingFile(error)) return false;
      throw error;
    },
  );
}

/** 不跟随符号链接的目录统计。 */
async function measure(
  folder: string,
): Promise<{ files: number; bytes: number; partial: boolean }> {
  let files = 0;
  let bytes = 0;
  let seen = 0;
  const pending = [folder];
  while (pending.length > 0) {
    const current = pending.pop()!;
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (++seen > MAX_WALK_ENTRIES) return { files, bytes, partial: true };
      const path = join(current, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) {
        files += 1;
        bytes += await lstat(path).then(
          (info) => info.size,
          () => 0,
        );
      }
    }
  }
  return { files, bytes, partial: false };
}

async function archivedChatCount(botId: string): Promise<number> {
  const text = await readFile(join(archiveFolder(botId), "index.json"), "utf8").catch(() => null);
  if (!text) return 0;
  try {
    const ledger = JSON.parse(text) as { chats?: unknown };
    return Array.isArray(ledger.chats) ? ledger.chats.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Paseo 里带该 Bot 标签的会话；读不到或超时返回 null。
 * 必须翻完所有页并包含后台会话：运行中的会话可能不在第一页或属于后台会话，
 * 漏掉它们会绕过「有运行会话则拒绝清理」的保护。
 */
async function paseoChats(
  paseo: PaseoApi | null | undefined,
  botId: string,
  timeoutMs = CHAT_LIST_TIMEOUT_MS,
): Promise<{ chats: number; running: number } | null> {
  if (!paseo) return null;
  try {
    const agents = await listMatchingAgents(paseo, {
      requiredLabels: { [BOT_LABEL]: botId },
      includeArchived: true,
      includeBackground: true,
      pageLimit: CHAT_PAGE,
      timeoutMs,
    });
    let running = 0;
    for (const agent of agents) {
      const status = agent.status ?? "idle";
      if (!agent.archivedAt && (status === "running" || status === "initializing")) running += 1;
    }
    return { chats: agents.length, running };
  } catch (error) {
    console.warn("toolkit-bots: couldn't count a bot's chats", error);
    return null;
  }
}

export async function summarizeBotData(
  botId: string,
  paseo?: PaseoApi | null,
): Promise<BotDataSummary> {
  const folder = botDataPath(botId);
  const folderExists = await exists(folder);
  const size = folderExists ? await measure(folder) : { files: 0, bytes: 0, partial: false };
  const live = await paseoChats(paseo, botId);
  return {
    folder,
    folderExists,
    ...size,
    archivedChats: validBotId(botId) ? await archivedChatCount(botId) : 0,
    journal: await exists(journalFile(botId)),
    chats: live?.chats ?? null,
    running: live?.running ?? null,
  };
}

export interface BotDataCleanup {
  /** 回收站里这次清理的目录；没有可清理的数据时为 null。 */
  trash: string | null;
  moved: ("folder" | "journal" | "chats")[];
}

/**
 * 把已删除 Bot 的本机数据移入回收站。Bot 仍在设置里、无法确认是否有会话在运行、
 * 或它还有会话在运行时都拒绝：运行中的会话以这个文件夹为工作目录，移走会让它写到不存在的路径。
 */
export async function trashBotData(
  botId: string,
  {
    stillExists,
    paseo,
  }: { stillExists: (botId: string) => Promise<boolean>; paseo?: PaseoApi | null },
): Promise<BotDataCleanup> {
  const folder = botDataPath(botId);
  if (await stillExists(botId)) throw new Error("Delete the bot before cleaning up its data.");
  const live = await paseoChats(paseo, botId);
  // 读不到会话列表时无法确认没有运行中的会话，按保护原则拒绝清理。
  if (live === null)
    throw new Error(
      "Couldn't confirm whether this bot has running chats. Make sure Paseo is connected, then try again.",
    );
  if (live.running > 0)
    throw new Error("This bot still has running chats. Stop them, then try again.");
  const targets: [BotDataCleanup["moved"][number], string, string][] = [
    ["folder", folder, "folder"],
    ["journal", journalFile(botId), "journal.ndjson"],
  ];
  if (validBotId(botId)) targets.push(["chats", archiveFolder(botId), "chats"]);
  const present: typeof targets = [];
  for (const target of targets) if (await exists(target[1])) present.push(target);
  if (present.length === 0) return { trash: null, moved: [] };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const suffix = randomBytes(3).toString("hex");
  const trash = join(pluginDataPath(), "trash", `${botId}-${stamp}-${suffix}`);
  await mkdir(trash, { recursive: true, mode: 0o700 });
  const moved: BotDataCleanup["moved"] = [];
  const failed: { kind: BotDataCleanup["moved"][number]; reason: string }[] = [];
  // 逐个尝试移动，单项失败也继续完成其余项，避免留下不确定的半截状态。
  for (const [kind, from, name] of present) {
    try {
      await rename(from, join(trash, name));
      moved.push(kind);
    } catch (error) {
      failed.push({ kind, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  if (failed.length > 0) {
    if (moved.length === 0) await rm(trash, { recursive: true, force: true }).catch(() => {});
    const detail = failed.map((entry) => `${entry.kind} (${entry.reason})`).join(", ");
    const done = moved.length > 0 ? ` Already moved to ${trash}: ${moved.join(", ")}.` : "";
    throw new Error(`Couldn't move ${detail} to the trash.${done}`);
  }
  return { trash, moved };
}
