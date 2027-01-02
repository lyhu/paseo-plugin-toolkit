import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InteractionStore } from "../../server/bots/interactions";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function card(id: string, agentId: string, extra: Record<string, unknown>) {
  return {
    id,
    botId: "bot",
    agentId,
    spec: { kind: "confirm", title: "Go?", actions: [{ id: "ok", label: "OK" }] },
    status: "pending",
    response: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    resolvedAt: null,
    error: null,
    ...extra,
  };
}

describe("InteractionStore.hasOpenChatCard", () => {
  it("只统计本会话待回答或提交中的普通卡", async () => {
    const dir = await mkdtemp(join(tmpdir(), "bots-open-cards-"));
    dirs.push(dir);
    const store = new InteractionStore(() => dir);
    expect(await store.hasOpenChatCard("chat")).toBe(false);
    const write = (id: string, agentId: string, extra: Record<string, unknown>) =>
      writeFile(join(dir, `${id}.json`), JSON.stringify(card(id, agentId, extra)));
    await write("i-aaaaaaaaaaaaaaaaaaaaaaaa", "chat", { taskId: "task-1" });
    await write("i-bbbbbbbbbbbbbbbbbbbbbbbb", "chat", { taskId: null, status: "answered" });
    await write("i-cccccccccccccccccccccccc", "other", { taskId: null });
    await write("i-dddddddddddddddddddddddd", "chat", {});
    expect(await store.hasOpenChatCard("chat")).toBe(false);
    await write("i-eeeeeeeeeeeeeeeeeeeeeeee", "chat", { taskId: null, status: "submitting" });
    expect(await store.hasOpenChatCard("chat")).toBe(true);
  });

  it("索引读取期间有新卡写入时不缓存旧结果，结算后立即失效", { timeout: 20_000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "bots-open-cards-race-"));
    dirs.push(dir);
    const store = new InteractionStore(() => dir);
    const write = (id: string, agentId: string, extra: Record<string, unknown>) =>
      writeFile(join(dir, `${id}.json`), JSON.stringify(card(id, agentId, extra)));
    // 大量历史已结算卡片让首次索引读取持续一小段时间。
    for (let index = 0; index < 600; index += 1) {
      const id = `i-${index.toString(16).padStart(24, "0")}`;
      await write(id, "history", { taskId: null, status: "answered" });
    }
    const scanning = store.hasOpenChatCard("history");
    await new Promise((resolve) => setTimeout(resolve, 1));
    // 模拟读取过程中写入一张新卡片（invalidateIndex 发生在旧实现赋值之前）。
    await write("i-ffffffffffffffffffffffff", "late", { taskId: null, status: "pending" });
    expect(await scanning).toBe(false);
    expect(await store.hasOpenChatCard("late")).toBe(true);

    // 卡片结算（删除旧文件并写入新状态，等价于原子替换）后索引必须刷新。
    await unlink(join(dir, "i-ffffffffffffffffffffffff.json"));
    await write("i-ffffffffffffffffffffffff", "late", { taskId: null, status: "answered" });
    expect(await store.hasOpenChatCard("late")).toBe(false);
  });
});
