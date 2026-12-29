#!/usr/bin/env node
// 一次性导入：把 Paseo 数据库里已脱离列表的机器人会话登记进 Toolkit 会话账本。
//
// 只读打开 `$PASEO_HOME/paseo.db`（sqlite3 -readonly），查出带 `paseo-bots.bot` 标签的 Agent，
// 为每个机器人写一份 `plugin-data/toolkit-bots/chats/<botId>/pending-import.json`。
// 插件在下一次会话列表对账时合并这些条目，并按 id 从 Paseo 补齐正文；脚本本身不复制正文，
// 不修改 Paseo 数据库，也不直接改写账本（避免与运行中的插件并发写入）。
//
// 用法：
//   node scripts/import-bot-chat-ledger.mjs            # dry-run，只打印将导入的内容
//   node scripts/import-bot-chat-ledger.mjs --write    # 写入待合并文件
//   选项：--db <path>  --bot <botId>（可重复）

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const BOT_LABEL = "paseo-bots.bot";
const BOT_ID = /^[a-z0-9-]{1,200}$/;
const CHAT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

function parseArgs(argv) {
  const options = { write: false, db: null, bots: [] };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--write") options.write = true;
    else if (arg === "--db") options.db = argv[++index];
    else if (arg === "--bot") options.bots.push(argv[++index]);
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/import-bot-chat-ledger.mjs [--write] [--db <path>] [--bot <botId>]",
      );
      process.exit(0);
    } else {
      console.error(`Unknown option: ${arg}`);
      process.exit(2);
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
const db = options.db ?? join(home, "paseo.db");
const root = join(home, "plugin-data", "toolkit-bots", "chats");

if (!existsSync(db)) {
  console.error(`Paseo database not found: ${db}`);
  process.exit(1);
}

const query = `
  select id, provider, cwd, workspace_id as workspaceId, title,
         created_at as createdAt, updated_at as updatedAt, archived_at as archivedAt,
         last_user_message_at as lastUserMessageAt, last_activity_at as lastActivityAt,
         json_extract(record_json, '$.labels."${BOT_LABEL}"') as botId
    from agents
   where internal = 0
     and json_extract(record_json, '$.labels."${BOT_LABEL}"') is not null
   order by created_at`;

let rows;
try {
  const output = execFileSync("sqlite3", ["-readonly", "-json", db, query], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  rows = output.trim() ? JSON.parse(output) : [];
} catch (error) {
  console.error("Couldn't read the Paseo database with sqlite3:", error.message);
  process.exit(1);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

const byBot = new Map();
for (const row of rows) {
  if (typeof row.botId !== "string" || !BOT_ID.test(row.botId)) continue;
  if (typeof row.id !== "string" || !CHAT_ID.test(row.id)) continue;
  if (options.bots.length && !options.bots.includes(row.botId)) continue;
  const list = byBot.get(row.botId) ?? [];
  list.push(row);
  byBot.set(row.botId, list);
}

let total = 0;
let fresh = 0;
const plans = [];
for (const [botId, chats] of byBot) {
  const dir = join(root, botId);
  const ledger = readJson(join(dir, "index.json"));
  const pending = readJson(join(dir, "pending-import.json"));
  const known = new Set([
    ...(Array.isArray(ledger?.chats) ? ledger.chats.map((chat) => chat.id) : []),
    ...(Array.isArray(pending?.chats) ? pending.chats.map((chat) => chat.id) : []),
  ]);
  const additions = chats.filter((chat) => !known.has(chat.id));
  total += chats.length;
  fresh += additions.length;
  plans.push({ botId, dir, chats, additions, pending });
}

console.log(`Paseo database: ${db}`);
console.log(`Toolkit chat archive: ${root}`);
console.log(
  `${byBot.size} bots · ${total} chats in Paseo · ${fresh} not yet in the Toolkit ledger\n`,
);
for (const plan of plans) {
  const archived = plan.chats.filter((chat) => chat.archivedAt).length;
  console.log(
    `  ${plan.botId}: ${plan.chats.length} chats (${archived} archived), ${plan.additions.length} new`,
  );
  for (const chat of plan.additions.slice(0, 5))
    console.log(`    + ${chat.id}  ${(chat.title ?? "").slice(0, 40)}`);
  if (plan.additions.length > 5) console.log(`    … ${plan.additions.length - 5} more`);
}

if (!options.write) {
  console.log("\nDry run. Re-run with --write to queue these chats for the plugin to merge.");
  process.exit(0);
}

let written = 0;
for (const plan of plans) {
  if (!plan.additions.length) continue;
  mkdirSync(plan.dir, { recursive: true, mode: 0o700 });
  const previous = Array.isArray(plan.pending?.chats) ? plan.pending.chats : [];
  const document = {
    version: 1,
    chats: [
      ...previous,
      ...plan.additions.map((chat) => ({
        id: chat.id,
        title: chat.title ?? null,
        ...(chat.provider ? { provider: chat.provider } : {}),
        ...(chat.cwd ? { cwd: chat.cwd } : {}),
        workspaceId: chat.workspaceId ?? null,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        archivedAt: chat.archivedAt ?? null,
        lastUserMessageAt: chat.lastUserMessageAt ?? null,
        lastActivityAt: chat.lastActivityAt ?? null,
      })),
    ],
  };
  const target = join(plan.dir, "pending-import.json");
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(document, null, 2), { mode: 0o600 });
  chmodSync(temp, 0o600);
  renameSync(temp, target);
  written += plan.additions.length;
}
console.log(
  `\nQueued ${written} chats. Open a bot's chat list in Paseo to merge them; Toolkit then reads their history from Paseo by id.`,
);
