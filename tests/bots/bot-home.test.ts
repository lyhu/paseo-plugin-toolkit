import {
  cp,
  lstat,
  rename,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  botDataPath,
  botsHomePath,
  ensureBotHome,
  pluginDataPath,
  migrateRenamedPluginData,
  currentDataPath,
} from "../../server/bots/bot-home";

beforeEach(async () => {
  vi.stubEnv("PASEO_HOME", await mkdtemp(join(tmpdir(), "bots-migration-")));
});
afterEach(async () => {
  await rm(process.env.PASEO_HOME!, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("旧 home 保留链接，冲突与失效链接保留原件，其余文件照常迁移", async () => {
  const old = join(pluginDataPath(), "home");
  const legacy = join(old, ".bots", "worker");
  await mkdir(legacy, { recursive: true });
  await mkdir(join(old, "worker"));
  await writeFile(join(old, "worker", "MEMORY.md"), "新");
  await writeFile(join(old, "README.md"), "保留自己的说明");
  await writeFile(join(legacy, "MEMORY.md"), "旧");
  await writeFile(join(legacy, "notes"), "迁移");
  await symlink(join(old, "missing"), join(legacy, "dangling"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  for (let i = 0; i < 2; i++) {
    await ensureBotHome({ botId: "worker" });
    expect(await realpath(old)).toEqual(await realpath(botsHomePath()));
    expect(await readFile(join(old, "README.md"), "utf8")).toBe("保留自己的说明");
    expect(await readFile(join(botDataPath("worker"), "MEMORY.md"), "utf8")).toBe("新");
    expect(await readFile(join(legacy, "MEMORY.md"), "utf8")).toBe("旧");
    expect(await readFile(join(botDataPath("worker"), "notes"), "utf8")).toBe("迁移");
  }
  expect(warn.mock.calls.flat().join(" ")).toContain(join(".bots", "worker", "MEMORY.md"));
});

it("顶层移动后建链接中断，再次启动只补原目录链接，不覆盖后来写入的数据", async () => {
  const root = join(process.env.PASEO_HOME!, "plugin-data");
  const old = join(root, "paseo-bots");
  const snapshot = join(root, "backup");
  await mkdir(old, { recursive: true });
  await writeFile(join(old, "MEMORY.md"), "原文");
  await cp(old, snapshot, { recursive: true });
  const info = await lstat(old);
  await mkdir(old + ".moving-" + info.dev + "-" + info.ino);
  await rename(old, pluginDataPath());
  await writeFile(join(pluginDataPath(), "MEMORY.md"), "后来写入");
  migrateRenamedPluginData();
  migrateRenamedPluginData();
  expect(await readFile(join(old, "MEMORY.md"), "utf8")).toBe("后来写入");
  expect(await readFile(join(snapshot, "MEMORY.md"), "utf8")).toBe("原文");
  expect(currentDataPath(old)).toBe(pluginDataPath());
  expect(currentDataPath(join(root, "paseo-bot"))).toBeNull();
});

it("建好链接后、移除标记前中断，再次启动清掉遗留的空标记", async () => {
  const root = join(process.env.PASEO_HOME!, "plugin-data");
  const old = join(root, "paseo-bots");
  await mkdir(old, { recursive: true });
  const info = await lstat(old);
  const marker = old + ".moving-" + info.dev + "-" + info.ino;
  await mkdir(marker);
  await rename(old, pluginDataPath());
  await symlink(pluginDataPath(), old, "junction");
  migrateRenamedPluginData();
  await expect(lstat(marker)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await realpath(old)).toEqual(await realpath(pluginDataPath()));
});

it("旧实体目录可以单独重新批准，但不得套用到新目录", async () => {
  const old = join(pluginDataPath(), "home");
  await mkdir(old, { recursive: true });
  await mkdir(botsHomePath(), { recursive: true });
  expect(currentDataPath(old)).toBe(old);
  expect(currentDataPath(old)).not.toBe(currentDataPath(botsHomePath()));
});
