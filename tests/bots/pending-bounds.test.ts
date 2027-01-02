import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOT_LABEL } from "../../shared/bots/bot";
import { ControlPlaneRuntime } from "../../server/bots/control-plane/runtime";
import { listPermissions } from "../../server/bots/pending";
import { makeBot } from "./helpers";

// 收件箱读取权限请求时的并发上限与单个 Bot 的超时。

function agent(id: string, botId: string, permissions: string[] = []) {
  return {
    id,
    updatedAt: "2026-09-27T00:00:00.000Z",
    labels: { [BOT_LABEL]: botId },
    archivedAt: null,
    pendingPermissions: permissions.map((name) => ({ id: `perm-${name}`, title: name, name })),
  };
}

describe("listPermissions bounds", () => {
  it("marks a slow bot as not covered and still returns the others in time", async () => {
    const bots = ["a", "b", "slow"].map((id) => makeBot({ id }));
    let active = 0;
    let peak = 0;
    const list = vi.fn(async ({ filter }: { filter: { labels: Record<string, string> } }) => {
      const botId = filter.labels[BOT_LABEL]!;
      active += 1;
      peak = Math.max(peak, active);
      try {
        if (botId === "slow") await new Promise(() => {});
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { entries: [{ agent: agent(`chat-${botId}`, botId, ["run"]) }], pageInfo: null };
      } finally {
        active -= 1;
      }
    });
    const host = { paseo: { agents: { list } } } as never;
    const started = Date.now();
    const result = await listPermissions(host, bots, undefined, { timeoutMs: 50, concurrency: 2 });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(result.ok).toBe(false);
    expect(result.items.map((item) => item.botId).sort()).toEqual(["a", "b"]);
    expect(peak).toBeLessThanOrEqual(2);
  });

  it("stops early when the caller aborts", async () => {
    const controller = new AbortController();
    controller.abort();
    const list = vi.fn();
    const host = { paseo: { agents: { list } } } as never;
    const result = await listPermissions(host, [makeBot({ id: "a" })], undefined, {
      signal: controller.signal,
    });
    expect(result).toEqual({ items: [], ok: false });
    expect(list).not.toHaveBeenCalled();
  });

  describe("chatCache 扫描占位释放", () => {
    const tempDirs: string[] = [];
    const runtimes: ControlPlaneRuntime[] = [];

    afterEach(async () => {
      while (runtimes.length > 0) await runtimes.pop()!.close();
      while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
    });

    it("listPermissions 超时或中止时清理 scanToken，防止污染后续同步水位", async () => {
      const dir = mkdtempSync(join(tmpdir(), "paseo-pending-scan-"));
      tempDirs.push(dir);
      let nowMs = 10_000;
      const runtime = new ControlPlaneRuntime({ dataDir: dir, chatCache: { now: () => nowMs } });
      runtimes.push(runtime);
      const cancelSpy = vi.spyOn(runtime.chatCache, "cancelScan");

      // 1. 扫描超时路径：t = 10_000 启动扫描，超时失败后应释放本次 token
      const hangingList = vi.fn(async () => new Promise(() => {}));
      const host = {
        paseo: { agents: { list: hangingList } },
        controlPlane: runtime,
      } as never;
      const timeoutResult = await listPermissions(
        host,
        [makeBot({ id: "bot-timeout" })],
        undefined,
        {
          timeoutMs: 30,
        },
      );
      expect(timeoutResult).toEqual({ items: [], ok: false });
      expect(cancelSpy).toHaveBeenCalledWith("bot-timeout", expect.any(Number));

      // 若旧 token 未被释放，后续在 t = 50_000 直接 syncBotAgents([]) 会误用旧时间 t = 10_000 作为水位
      nowMs = 50_000;
      runtime.chatCache.syncBotAgents("bot-timeout", []);
      expect(runtime.chatCache.lastSyncedAt("bot-timeout")).toBe(new Date(50_000).toISOString());

      // 2. 扫描过程中外部 AbortSignal 中止路径：同样应精确清理本次 token
      const abortController = new AbortController();
      const abortableHost = {
        paseo: {
          agents: {
            list: vi.fn(async () => {
              abortController.abort(new Error("caller aborted"));
              return new Promise(() => {});
            }),
          },
        },
        controlPlane: runtime,
      } as never;
      const abortResult = await listPermissions(
        abortableHost,
        [makeBot({ id: "bot-abort" })],
        undefined,
        { signal: abortController.signal, timeoutMs: 5000 },
      );
      expect(abortResult).toEqual({ items: [], ok: false });
      expect(cancelSpy).toHaveBeenCalledWith("bot-abort", expect.any(Number));
      nowMs = 60_000;
      runtime.chatCache.syncBotAgents("bot-abort", []);
      expect(runtime.chatCache.lastSyncedAt("bot-abort")).toBe(new Date(60_000).toISOString());
    });
  });
});
