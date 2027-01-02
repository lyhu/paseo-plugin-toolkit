import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { EMPTY_LIBRARY } from "../../shared/bots/bot";
import { ControlPlaneRuntime } from "../../server/bots/control-plane/runtime";
import { Delegations } from "../../server/bots/delegations";
import registerBots from "../../server/bots/register";
import { registerApps } from "../../server/bots/registration/apps";
import { registerCommands } from "../../server/bots/registration/commands";
import { registerCore } from "../../server/bots/registration/core";
import { registerMcp } from "../../server/bots/registration/mcp";
import { registerMemory } from "../../server/bots/registration/memory";
import { registerSimpleRoutes } from "../../server/bots/registration/routes";

function fakeServer() {
  const names: string[] = [];
  const hooks: string[] = [];
  const server = {
    handle: (contract: { name: string }) => {
      names.push(contract.name);
    },
    addHook: (name: string) => {
      hooks.push(name);
    },
  } as never;
  return { server, names, hooks };
}

const attach = () => {};

describe("domain registration", () => {
  it("registers every domain's RPC exactly once", () => {
    const { server, names, hooks } = fakeServer();
    registerCore(server, {
      host: {} as never,
      scheduler: { running: true } as never,
      library: async () => EMPTY_LIBRARY,
      attach,
    });
    registerMemory(server, { journal: {} as never });
    registerMcp(server, { oauth: {} as never, oauthProxy: {} as never });
    registerApps(server, { host: {} as never, relay: {} as never });
    registerCommands(server, { commands: {} as never });
    registerSimpleRoutes(server, {
      host: {} as never,
      scheduler: {} as never,
      library: async () => EMPTY_LIBRARY,
      attach,
      chatArchive: {} as never,
    });

    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(62);
    expect(names).toEqual(
      expect.arrayContaining([
        "bots.hello",
        "bots.chats.records",
        "bots.chats.record",
        "bots.chats.archive-stats",
        "bots.chats.purge-transcripts",
        "bots.memory.list",
        "bots.library.import-skills",
        "bots.library.test-mcp",
        "bots.library.protect-mcp",
        "bots.apps.status",
        "bots.pending.list",
        "bots.diagnostics",
        "bots.proposals.get",
        "bots.routines.status",
        "bots.commands.list",
        "bots.fleet.plan",
        "bots.export",
      ]),
    );
    expect(names.filter((name) => name === "bots.pending.list")).toHaveLength(1);
    // 生命周期钩子已统一归口至 server/bots/lifecycle.ts，各路由注册模块不再重复 addHook。
    expect(hooks).toEqual([]);
  });

  it("treats unreadable bot settings as still existing and refuses bot data cleanup", async () => {
    const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
    const server = {
      handle: (
        contract: { name: string },
        handler: (input: unknown, context: unknown) => unknown,
      ) => {
        handlers.set(contract.name, handler);
      },
    } as never;
    registerCore(server, {
      host: {
        // 设置未就绪/读取失败时 values() 返回 null，清理必须保守拒绝。
        values: async () => null,
        bot: async () => null,
      } as never,
      scheduler: { running: true } as never,
      library: async () => EMPTY_LIBRARY,
      attach,
    });
    const cleanup = handlers.get("bots.data.cleanup");
    expect(cleanup).toBeTypeOf("function");
    await expect(cleanup!({ botId: "bot-x" }, { paseo: null })).rejects.toThrow(
      "Delete the bot before cleaning up its data.",
    );
  });

  it("控制面启动迁移失败时记录错误日志并在后续请求按需重试，且运行期委派可实时投影", async () => {
    const previousHome = process.env.PASEO_HOME;
    const home = mkdtempSync(join(tmpdir(), "paseo-register-retry-"));
    process.env.PASEO_HOME = home;

    const handlers = new Map<string, (input: unknown, context: unknown) => Promise<unknown>>();
    const server = {
      registerSettings: () => ({
        read: async () => ({ status: "ready", values: { bots: [], library: EMPTY_LIBRARY } }),
        subscribe: () => () => {},
      }),
      handle: (
        contract: { name: string },
        handler: (input: unknown, context: unknown) => Promise<unknown>,
      ) => {
        handlers.set(contract.name, handler);
      },
      addHook: () => () => {},
    } as never;
    const features = {
      read: async () => ({ status: "ready", values: { botsEnabled: true } }),
      subscribe: () => () => {},
    } as never;

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const originalStart = ControlPlaneRuntime.prototype.start;
    let calls = 0;
    const startSpy = vi
      .spyOn(ControlPlaneRuntime.prototype, "start")
      .mockImplementation(function (this: ControlPlaneRuntime) {
        calls += 1;
        if (calls === 1) {
          return Promise.reject(new Error("transient migration error"));
        }
        return originalStart.call(this);
      });

    const stop = registerBots(server, features);
    try {
      // 等待首次 apply + 首次控制面 start 失败完成
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(calls).toBe(1);
      expect(errorSpy).toHaveBeenCalledWith(
        "toolkit-bots: 控制面初始化迁移失败",
        expect.any(Error),
      );

      // 在控制面迁移失败期间写入委派（会触发按需重试并经由 Delegations 实时投影到控制面）
      const ledger = new Delegations(join(home, "delegations-test.json"));
      const claim = await ledger.claim({
        requesterBotId: "bot-a",
        requesterAgentId: "agent-a",
        targetBotId: "bot-b",
        requestKey: "reg-key-1",
        digest: "b".repeat(64),
        agentId: "agent-b",
      });
      expect(claim.kind).toBe("new");

      // 触发一次控制面 RPC 查询：若重试已成功，缓冲委派应已落库并可查到
      await new Promise((resolve) => setTimeout(resolve, 40));
      const summaryHandler = handlers.get("bots.control-plane.summary");
      expect(summaryHandler).toBeTypeOf("function");
      const summary = (await summaryHandler!({}, {})) as { countsByGroup: Record<string, number> };
      expect(calls).toBe(2);
      expect(summary.countsByGroup).toBeDefined();

      const orderHandler = handlers.get("bots.control-plane.orders.get");
      expect(orderHandler).toBeTypeOf("function");
      const detail = (await orderHandler!(
        { orderId: `ho_${claim.binding.key.slice(0, 16)}` },
        {},
      )) as { detail: { order: { status: string } } | null };
      expect(detail.detail?.order.status).toBe("ready");
    } finally {
      await stop();
      startSpy.mockRestore();
      errorSpy.mockRestore();
      if (previousHome === undefined) delete process.env.PASEO_HOME;
      else process.env.PASEO_HOME = previousHome;
      rmSync(home, { recursive: true, force: true });
    }
  });
});
