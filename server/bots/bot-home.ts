import { lstatSync, mkdirSync, realpathSync, renameSync, rmdirSync, symlinkSync } from "node:fs";
import { lstat, mkdir, readdir, rename, rmdir, link, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { missingFile } from "./files";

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
  for (const name of LEGACY_DATA_FOLDERS)
    moveDirectory(join(pluginDataRoot(), name), pluginDataPath());
}

/** 目录本身原子改名，按实体身份保留中断标记，重启仅补回本次迁移的链接。 */
function moveDirectory(legacy: string, target: string): void {
  const old = lstatSync(legacy, { throwIfNoEntry: false });
  const current = lstatSync(target, { throwIfNoEntry: false });
  const markerOf = (folder: { dev: number; ino: number }) =>
    legacy + ".moving-" + folder.dev + "-" + folder.ino;
  if (old && !old.isDirectory()) {
    // 上次在补好链接之后、移除标记之前中断：链接已指向目标目录，只需清掉遗留的空标记。
    if (old.isSymbolicLink() && current?.isDirectory()) {
      try {
        rmdirSync(markerOf(current));
      } catch (error) {
        if (!missingFile(error)) console.warn("toolkit-bots: 无法清理迁移标记", error);
      }
    }
    return;
  }
  if (old && current) {
    console.warn("toolkit-bots: 新旧目录并存，保留两处数据", legacy, target);
    return;
  }
  const folder = old ?? current;
  if (!folder?.isDirectory()) return;
  const marker = markerOf(folder);
  if (old) {
    mkdirSync(dirname(target), { recursive: true });
    mkdirSync(marker, { recursive: true, mode: 0o700 });
    renameSync(legacy, target);
  } else if (!lstatSync(marker, { throwIfNoEntry: false })?.isDirectory()) return;
  symlinkSync(target, legacy, "junction");
  rmdirSync(marker);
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
 * 目录是否为 Bots 工作区（当前或历史路径，包括经由迁移链接指向的同一实体）。
 * 用于归档预警：移除该项目会让全部机器人会话脱离 Paseo 列表。
 */
export function isBotsHomePath(path: string): boolean {
  if (!path) return false;
  const real = (value: string) => {
    try {
      return realpathSync(value);
    } catch {
      return null;
    }
  };
  const target = resolve(path);
  const targetReal = real(target);
  return botsHomePaths().some((home) => {
    if (resolve(home) === target) return true;
    const homeReal = real(home);
    return homeReal !== null && homeReal === targetReal;
  });
}

/** 仅用户在设置中主动检查时读取，不把路径和文件名传给客户端。 */
export async function hasPendingMigration(): Promise<boolean> {
  for (const path of [
    ...LEGACY_DATA_FOLDERS.map((name) => join(pluginDataRoot(), name)),
    join(pluginDataPath(), "home"),
  ]) {
    if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return true;
  }
  const legacy = join(botsHomePath(), ".bots");
  const info = lstatSync(legacy, { throwIfNoEntry: false });
  return !!info && (!info.isDirectory() || (await readdir(legacy)).length > 0);
}

/** 只承认已知迁移别名，且旧根和最终工作目录都必须实际指向同一实体。 */
export function currentDataPath(path: string): string | null {
  try {
    let mapped = path;
    for (const [legacy, target] of [
      ...LEGACY_DATA_FOLDERS.map(
        (name) => [join(pluginDataRoot(), name), pluginDataPath()] as const,
      ),
      [join(pluginDataPath(), "home"), botsHomePath()] as const,
    ]) {
      if (mapped !== legacy && !mapped.startsWith(legacy + sep)) continue;
      const info = lstatSync(legacy);
      if (info.isDirectory()) continue;
      if (
        !info.isSymbolicLink() ||
        !lstatSync(target).isDirectory() ||
        realpathSync(legacy) !== realpathSync(target)
      )
        return null;
      mapped = target + mapped.slice(legacy.length);
    }
    if (
      mapped !== path &&
      (!lstatSync(mapped).isDirectory() || realpathSync(path) !== realpathSync(mapped))
    )
      return null;
    return mapped;
  } catch {
    return null;
  }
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
  moveDirectory(join(pluginDataPath(), "home"), botsHomePath());
  const path = botsHomePath();
  await mkdir(path, { recursive: true });
  for (const [name, content] of [
    ["README.md", "Bots: one folder per bot, each the working folder of that bot's workspace.\n"],
    ["icon.svg", PROJECT_ICON],
  ] as const) {
    await writeFile(join(path, name), content, { flag: "wx" }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      },
    );
  }
  return { path };
}

/** Moves data kept under `.bots/<id>` by the previous version into the bot's own folder. */
async function adoptLegacyData(botId: string, target: string): Promise<void> {
  const legacy = join(botsHomePath(), ".bots", botId);
  for (const path of [dirname(legacy), legacy, target]) {
    const info = await lstat(path).catch((error: unknown) => {
      if (!missingFile(error)) throw error;
      return null;
    });
    if (!info) return;
    if (!info.isDirectory()) {
      console.warn("toolkit-bots: 跳过非实体迁移目录", path);
      return;
    }
  }
  const entries = await readdir(legacy, { withFileTypes: true }).catch((error: unknown) => {
    if (!missingFile(error)) throw error;
    return [];
  });
  for (const entry of entries) {
    const source = join(legacy, entry.name);
    const destination = join(target, entry.name);
    try {
      if (entry.isFile()) {
        // 先独占创建新名字，成功后才移除旧名字。中断最坏会留下两份。
        await link(source, destination);
        await unlink(source);
      } else if (entry.isDirectory() && !lstatSync(destination, { throwIfNoEntry: false })) {
        await rename(source, destination);
      } else {
        console.warn("toolkit-bots: 保留迁移冲突", source, destination);
      }
    } catch (error) {
      console.warn("toolkit-bots: 迁移未完成，请核对两处文件", source, destination, error);
    }
  }
  await rmdir(legacy).catch((error: NodeJS.ErrnoException) => {
    if (!missingFile(error) && error.code !== "ENOTEMPTY" && error.code !== "EEXIST") throw error;
  });
}

export async function ensureBotHome({ botId }: { botId: string }) {
  const { path: root } = await ensureBotsHome();
  const path = botDataPath(botId);
  await mkdir(path, { recursive: true });
  await adoptLegacyData(botId, path);
  return { root, path };
}
