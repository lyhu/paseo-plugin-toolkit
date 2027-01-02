import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { mockRandomBytes } = vi.hoisted(() => ({
  mockRandomBytes: vi.fn<(size: number) => Buffer>(),
}));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  mockRandomBytes.mockImplementation((size) => actual.randomBytes(size));
  return { ...actual, randomBytes: mockRandomBytes };
});
import {
  cleanupMessage,
  deleteBotMessage,
  hasLocalData,
  shortPath,
  type BotDataSummary,
} from "../../client/bots/surface/delete-bot";
import { BOT_LABEL } from "../../shared/bots/sdk";

const plain = (source: string, values?: Record<string, unknown>) =>
  source.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    values?.[name] === undefined ? match : String(values[name]),
  );

const summary = (patch: Partial<BotDataSummary> = {}): BotDataSummary => ({
  folder: "/Users/alice/.paseo/plugin-data/toolkit-bots/shared/Bots/bot-1",
  folderExists: true,
  files: 12,
  bytes: 4096,
  partial: false,
  archivedChats: 3,
  journal: true,
  chats: 5,
  running: 0,
  ...patch,
});

describe("delete bot wording", () => {
  it("keeps the old message when nothing is known", () => {
    expect(deleteBotMessage("Scout", null, plain)).toBe(
      'Delete "Scout"?\n\nIts chats stay on the host and remain in Paseo\'s history.',
    );
  });

  it("lists chats and the folder that stays behind, without the user name", () => {
    const message = deleteBotMessage("Scout", summary({ running: 2, partial: true }), plain);
    expect(message).toContain("Chats in Paseo: 5, 2 still running.");
    expect(message).toContain(
      "~/.paseo/plugin-data/toolkit-bots/shared/Bots/bot-1 (12+ files, 4.0 KB)",
    );
    expect(message).not.toContain("alice");
    expect(cleanupMessage("Scout", summary({ running: 1 }), plain)).toContain("stopped first");
  });

  it("offers cleanup only when something is left on this computer", () => {
    expect(hasLocalData(null)).toBe(false);
    expect(hasLocalData(summary({ folderExists: false, journal: false, archivedChats: 0 }))).toBe(
      false,
    );
    expect(hasLocalData(summary({ folderExists: false }))).toBe(true);
    expect(shortPath("/home/bob/x")).toBe("~/x");
  });
});

describe("bot data cleanup", () => {
  let home: string;
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "paseo-bots-cleanup-"));
    process.env.PASEO_HOME = home;
  });
  afterAll(async () => {
    delete process.env.PASEO_HOME;
    await rm(home, { recursive: true, force: true });
  });

  async function seed(botId: string) {
    const { botDataPath, pluginDataPath } = await import("../../server/bots/bot-home");
    const { chatArchiveRoot } = await import("../../server/bots/chat-archive/store");
    await mkdir(join(botDataPath(botId), "memory"), { recursive: true });
    await writeFile(join(botDataPath(botId), "MEMORY.md"), "- fact\n");
    await mkdir(join(pluginDataPath(), "journal"), { recursive: true });
    await writeFile(join(pluginDataPath(), "journal", `${botId}.ndjson`), "{}\n");
    await mkdir(join(chatArchiveRoot(), botId), { recursive: true });
    await writeFile(
      join(chatArchiveRoot(), botId, "index.json"),
      JSON.stringify({ version: 2, chats: [{}, {}] }),
    );
  }

  const paseo = (status: string, botId: string) =>
    ({
      agents: {
        list: async () => ({
          entries: [
            { agent: { id: "a1", status, labels: { [BOT_LABEL]: botId }, archivedAt: null } },
            { agent: { id: "x", status: "running", labels: { [BOT_LABEL]: "other" } } },
          ],
        }),
      },
    }) as never;

  it("summarizes what a bot leaves behind", async () => {
    const { summarizeBotData } = await import("../../server/bots/bot-cleanup");
    await seed("bot-sum");
    const data = await summarizeBotData("bot-sum", paseo("running", "bot-sum"));
    expect(data).toMatchObject({
      folderExists: true,
      files: 1,
      archivedChats: 2,
      journal: true,
      chats: 1,
      running: 1,
    });
    expect((await summarizeBotData("bot-none")).folderExists).toBe(false);
  });

  it("refuses while the bot exists or still runs, then moves its data to the trash", async () => {
    const { trashBotData } = await import("../../server/bots/bot-cleanup");
    const { botDataPath, pluginDataPath } = await import("../../server/bots/bot-home");
    await seed("bot-del");
    await expect(
      trashBotData("bot-del", { stillExists: async () => true, paseo: paseo("idle", "bot-del") }),
    ).rejects.toThrow("Delete the bot");
    await expect(
      trashBotData("bot-del", {
        stillExists: async () => false,
        paseo: paseo("running", "bot-del"),
      }),
    ).rejects.toThrow("running chats");

    const result = await trashBotData("bot-del", {
      stillExists: async () => false,
      paseo: paseo("idle", "bot-del"),
    });
    expect(result.moved).toEqual(["folder", "journal", "chats"]);
    expect(result.trash?.startsWith(join(pluginDataPath(), "trash", "bot-del-"))).toBe(true);
    expect((await readdir(result.trash!)).sort()).toEqual(["chats", "folder", "journal.ndjson"]);
    await expect(readdir(botDataPath("bot-del"))).rejects.toThrow();
    // 无法确认运行中会话（paseo 不在或列表读取失败）时拒绝清理，不能当作空闲处理。
    await expect(
      trashBotData("bot-del", { stillExists: async () => false, paseo: null }),
    ).rejects.toThrow("Couldn't confirm");
  });

  it("翻页并包含后台会话识别运行中的会话，读取失败时按保护拒绝清理", async () => {
    const { summarizeBotData, trashBotData } = await import("../../server/bots/bot-cleanup");
    await seed("bot-many");
    const calls: { cursor: string | null; includeBackground: unknown }[] = [];
    const list = async (options: {
      filter: { includeBackground?: boolean };
      page: { cursor?: string };
    }) => {
      calls.push({
        cursor: options.page.cursor ?? null,
        includeBackground: options.filter.includeBackground,
      });
      if (!options.page.cursor) {
        return {
          entries: Array.from({ length: 200 }, (_, index) => ({
            agent: {
              id: `idle-${index}`,
              status: "idle",
              labels: { [BOT_LABEL]: "bot-many" },
              archivedAt: null,
            },
          })),
          pageInfo: { hasMore: true, nextCursor: "page-2" },
        };
      }
      return {
        entries: [
          {
            agent: {
              id: "background-running",
              status: "running",
              labels: { [BOT_LABEL]: "bot-many" },
              archivedAt: null,
            },
          },
        ],
        pageInfo: { hasMore: false, nextCursor: null },
      };
    };
    const paged = { agents: { list } } as never;
    const data = await summarizeBotData("bot-many", paged);
    expect(data).toMatchObject({ chats: 201, running: 1 });
    expect(calls).toEqual([
      { cursor: null, includeBackground: true },
      { cursor: "page-2", includeBackground: true },
    ]);
    await expect(
      trashBotData("bot-many", { stillExists: async () => false, paseo: paged }),
    ).rejects.toThrow("running chats");

    const broken = {
      agents: {
        list: async () => {
          throw new Error("host offline");
        },
      },
    } as never;
    expect((await summarizeBotData("bot-many", broken)).chats).toBeNull();
    await expect(
      trashBotData("bot-many", { stillExists: async () => false, paseo: broken }),
    ).rejects.toThrow("Couldn't confirm");
  });

  it("会话列表读取超时按无法确认处理，不阻塞确认或清理", async () => {
    const { trashBotData } = await import("../../server/bots/bot-cleanup");
    vi.useFakeTimers();
    try {
      const hanging = { agents: { list: () => new Promise(() => {}) } } as never;
      const pending = trashBotData("bot-hang", {
        stillExists: async () => false,
        paseo: hanging,
      });
      const rejection = expect(pending).rejects.toThrow("Couldn't confirm");
      await vi.advanceTimersByTimeAsync(4000);
      await rejection;
    } finally {
      vi.useRealTimers();
    }
  });

  it("同毫秒连续清理同一个 Bot 时生成带随机后缀的独立回收站目录，避免冲突", async () => {
    const { trashBotData } = await import("../../server/bots/bot-cleanup");
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-02T03:04:05.000Z"));
      await seed("bot-same-ms");
      const first = await trashBotData("bot-same-ms", {
        stillExists: async () => false,
        paseo: paseo("idle", "bot-same-ms"),
      });
      await seed("bot-same-ms");
      const second = await trashBotData("bot-same-ms", {
        stillExists: async () => false,
        paseo: paseo("idle", "bot-same-ms"),
      });
      expect(first.trash).not.toBeNull();
      expect(second.trash).not.toBeNull();
      expect(first.trash).not.toBe(second.trash);
      expect(first.trash).toMatch(/bot-same-ms-2026-01-02T03-04-05-000Z-[a-f0-9]{6}$/);
      expect(second.trash).toMatch(/bot-same-ms-2026-01-02T03-04-05-000Z-[a-f0-9]{6}$/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("部分移动失败时继续完成其余项并在错误里说明已完成项", async () => {
    const { trashBotData } = await import("../../server/bots/bot-cleanup");
    const { pluginDataPath } = await import("../../server/bots/bot-home");
    await seed("bot-part");
    const stamp = "2026-01-02T03-04-05-000Z";
    const suffix = "aabbcc";
    const trash = join(pluginDataPath(), "trash", `bot-part-${stamp}-${suffix}`);
    mockRandomBytes.mockReturnValueOnce(Buffer.from(suffix, "hex"));
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-02T03:04:05.000Z"));
      // 目标位置被非空目录占住，让 journal 的 rename 失败，其余项应继续移动。
      await mkdir(join(trash, "journal.ndjson", "block"), { recursive: true });
      const pending = trashBotData("bot-part", {
        stillExists: async () => false,
        paseo: paseo("idle", "bot-part"),
      });
      await expect(pending).rejects.toThrow(/Already moved to .*: folder, chats/);
    } finally {
      vi.useRealTimers();
    }
    expect(await readdir(join(trash, "folder"))).toContain("MEMORY.md");
    expect(await readdir(join(trash, "chats"))).toContain("index.json");
    expect(await readFile(join(pluginDataPath(), "journal", "bot-part.ndjson"), "utf8")).toBe(
      "{}\n",
    );
  });
});
