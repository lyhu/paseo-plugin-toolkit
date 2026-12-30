import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { toolkitSettings } from "../../shared/settings/plugin";
import { commandListRpc } from "../../shared/bots/rpc/commands";
import registerBots from "./register";

it("停用时拒绝 Bots RPC 并移除钩子，重新启用后恢复", async () => {
  const home = mkdtempSync(join(tmpdir(), "toolkit-bots-"));
  vi.stubEnv("PASEO_HOME", home);
  const state = (botsEnabled: boolean) => ({
    status: "ready" as const,
    revision: "test",
    values: toolkitSettings.schema.parse({ botsEnabled }),
  });
  let update!: (next: ReturnType<typeof state>) => Promise<void>;
  const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
  const hookRemovals: Array<ReturnType<typeof vi.fn>> = [];
  const addHook = vi.fn(() => {
    const remove = vi.fn();
    hookRemovals.push(remove);
    return remove;
  });
  const dispose = registerBots(
    {
      handle: (contract: { name: string }, handler: never) => handlers.set(contract.name, handler),
      registerSettings: ({ schema }: typeof toolkitSettings) => ({
        read: async () => ({ status: "ready", values: schema.parse({}) }),
        subscribe: () => () => {},
      }),
      addHook,
    } as never,
    {
      read: async () => state(false),
      subscribe: (listener) => {
        update = async (next) => {
          await listener(next);
        };
        return () => {};
      },
    },
  );
  try {
    const commandList = () => handlers.get(commandListRpc.name)!({ botId: "bot" }, {});
    expect(() => commandList()).toThrow("disabled");
    expect(addHook).not.toHaveBeenCalled();
    await update(state(true));
    expect(addHook).toHaveBeenCalled();
    await expect(commandList()).resolves.toEqual({ rules: [] });
    const originalHooks = [...hookRemovals];
    await update(state(false));
    expect(() => commandList()).toThrow("disabled");
    for (const remove of originalHooks) expect(remove).toHaveBeenCalledOnce();
    await update(state(true));
    await expect(commandList()).resolves.toEqual({ rules: [] });
  } finally {
    await dispose();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
