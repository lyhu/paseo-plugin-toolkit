import { lstatSync, renameSync, symlinkSync } from "node:fs";
import { lstat, mkdir, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, sep } from "node:path";

// The plugin SDK has no data-directory API; other plugins use
// `$PASEO_HOME/plugin-data/<plugin-id>`, so this follows that convention.
function pluginDataRoot(): string {
  return join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "plugin-data");
}

const DATA_FOLDER = "toolkit-bots";
/** 数据目录用过的旧名称，越新越靠前。 */
const LEGACY_DATA_FOLDERS = ["paseo-bots", "paseo-bot"] as const;

export function pluginDataPath(): string {
  return join(pluginDataRoot(), DATA_FOLDER);
}

/**
 * 数据目录曾用过其他名称。把最新的旧目录（各 Bot 的文件夹、技能库、Composio
 * 密钥）移到当前名称下，并在原位置留下链接，让在旧目录中启动的聊天保持原工作
 * 目录。在任何代码读取数据目录之前同步执行一次。
 */
export function migrateRenamedPluginData(): void {
  const target = pluginDataPath();
  for (const name of LEGACY_DATA_FOLDERS) {
    const legacy = join(pluginDataRoot(), name);
    try {
      // 之前迁移留下的链接在这里不是目录，直接跳过。
      if (!lstatSync(legacy).isDirectory()) continue;
    } catch {
      continue;
    }
    try {
      lstatSync(target);
      return;
    } catch {
      // 当前名称下还没有数据：把旧目录移过来。
    }
    renameSync(legacy, target);
    symlinkSync(target, legacy, "junction");
    return;
  }
}

/**
 * One folder for every bot that uses the managed folder. Paseo files each agent
 * under the workspace of its folder, so sharing it keeps all bot chats in a
 * single workspace; Paseo names the project after the folder, hence "Bots".
 */
export function botsHomePath(): string {
  // Nested because macOS folders are case-insensitive and "bots" held per-bot folders in v0.1.
  return join(pluginDataPath(), "shared", "Bots");
}

/** Bots 目录用过的所有路径，当前路径在前：Paseo 可能仍把旧路径列为项目。 */
export function botsHomePaths(): string[] {
  return [
    botsHomePath(),
    ...LEGACY_DATA_FOLDERS.map((name) => join(pluginDataRoot(), name, "shared", "Bots")),
  ];
}

/**
 * 把位于旧数据目录下的路径改写为当前数据目录下的同一位置；其他路径原样返回。
 * 迁移后旧目录只是指向当前目录的链接，两者是同一个文件夹，因此按旧路径保存的
 * 记录（如命令白名单的工作目录）可据此与新聊天的路径比较。
 */
export function currentDataPath(path: string): string {
  for (const name of LEGACY_DATA_FOLDERS) {
    const legacy = join(pluginDataRoot(), name);
    if (path === legacy || path.startsWith(legacy + sep))
      return pluginDataPath() + path.slice(legacy.length);
  }
  return path;
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

let migration: Promise<void> | null = null;

/**
 * Earlier versions used a folder called "home", which Paseo showed as a "home"
 * project. Move it to "Bots" and leave a link behind so existing chats keep
 * their working folder.
 */
function migrateLegacyHome(): Promise<void> {
  migration ??= (async () => {
    const legacy = join(pluginDataPath(), "home");
    const target = botsHomePath();
    const info = await lstat(legacy).catch(() => null);
    if (!info || info.isSymbolicLink() || !info.isDirectory() || (await exists(target))) return;
    await mkdir(join(target, ".."), { recursive: true });
    await rename(legacy, target);
    await symlink(target, legacy, "dir");
  })().catch((error: unknown) =>
    console.error("toolkit-bots: couldn't move the bots folder", error),
  );
  return migration;
}

/**
 * Each bot's own folder: the working folder of its workspace, and where its
 * memory, skills and uploads live so its chats can read and update them.
 */
export function botDataPath(botId: string): string {
  if (
    !botId ||
    botId === "." ||
    botId === ".." ||
    botId.includes("/") ||
    botId.includes("\\") ||
    botId.includes("\0")
  )
    throw new Error("Invalid bot ID.");
  return join(botsHomePath(), botId);
}

/**
 * Paseo shows an icon.svg in a project's folder as the project icon. The Bots project gets
 * the plugin's sidebar glyph (Lucide's Bot) in white on a tile shaped and coloured like the
 * project icons Paseo draws itself (project-icon-view.tsx: 25% corners, the muted identity
 * blue), so it reads on light and dark themes alike.
 */
const PROJECT_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#5179b0"/><g transform="translate(12.8 12.8) scale(1.6)" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></g></svg>`;

export async function ensureBotsHome() {
  await migrateLegacyHome();
  const path = botsHomePath();
  await mkdir(path, { recursive: true });
  await writeFile(
    join(path, "README.md"),
    "Bots: one folder per bot, each the working folder of that bot's workspace.\n",
    { flag: "w" },
  );
  await writeFile(join(path, "icon.svg"), PROJECT_ICON, { flag: "w" });
  return { path };
}

/** Moves data kept under `.bots/<id>` by the previous version into the bot's own folder. */
async function adoptLegacyData(botId: string, target: string): Promise<void> {
  const legacy = join(botsHomePath(), ".bots", botId);
  const names = await readdir(legacy).catch(() => null);
  if (!names) return;
  for (const name of names) {
    const destination = join(target, name);
    if (!(await exists(destination))) await rename(join(legacy, name), destination);
  }
  await rm(legacy, { recursive: true, force: true });
}

export async function ensureBotHome({ botId }: { botId: string }) {
  const { path: root } = await ensureBotsHome();
  const path = botDataPath(botId);
  await mkdir(path, { recursive: true });
  await adoptLegacyData(botId, path);
  return { root, path };
}
