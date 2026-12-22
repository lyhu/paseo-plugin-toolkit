import { describe, expect, it } from "vitest";
import { EMPTY_LIBRARY } from "../../shared/bots/bot";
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
    registerCommands(server, { commands: {} as never, host: {} as never });
    registerSimpleRoutes(server, {
      host: {} as never,
      journal: {} as never,
      scheduler: {} as never,
      library: async () => EMPTY_LIBRARY,
      attach,
    });

    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(52);
    expect(names).toEqual(
      expect.arrayContaining([
        "bots.hello",
        "bots.memory.list",
        "bots.library.import-skills",
        "bots.library.test-mcp",
        "bots.apps.status",
        "bots.pending.list",
        "bots.proposals.get",
        "bots.routines.status",
        "bots.commands.list",
        "bots.fleet.plan",
        "bots.export",
      ]),
    );
    expect(names.filter((name) => name === "bots.pending.list")).toHaveLength(1);
    expect(hooks).toEqual(
      expect.arrayContaining(["agent.permission.before", "agent.turn.before", "agent.turn.after"]),
    );
  });
});
