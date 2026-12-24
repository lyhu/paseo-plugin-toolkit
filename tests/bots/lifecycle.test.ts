import type { PluginHookEvents, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { describe, expect, it, vi } from "vitest";
import { BOT_LABEL, type LibraryMcpServer } from "../../shared/bots/bot";
import type { CommandAllowlist } from "../../server/bots/commands";
import { registerBotsLifecycle } from "../../server/bots/lifecycle";
import type { McpOAuthProxy } from "../../server/bots/mcp-oauth-proxy";
import { fakeHost, makeBot, NOW } from "./helpers";

function makeHarness(overrides?: { oauthServer?: LibraryMcpServer; alwaysAllow?: string[] }) {
  const oauthServer: LibraryMcpServer = overrides?.oauthServer ?? {
    id: "mcp-1",
    name: "fixture",
    description: "",
    enabled: true,
    config: { type: "http", url: "https://example.com/mcp", headers: {}, oauth: true },
    tools: null,
    checkError: null,
    checkedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const bot = makeBot({
    mcpServerIds: [oauthServer.id],
    alwaysAllow: overrides?.alwaysAllow ?? [],
  });
  const host = fakeHost([bot], { skills: [], mcpServers: [oauthServer] });
  const hooks = new Map<string, (event: unknown, context: { paseo: unknown }) => unknown>();
  const server = {
    addHook: (name: string, handler: (event: unknown, context: { paseo: unknown }) => unknown) => {
      hooks.set(name, handler);
      return () => {};
    },
  };
  const respondToPermission = vi.fn(async () => {});
  const refresh = vi.fn(async () => null);
  const paseo = {
    agents: {
      ref: vi.fn(() => ({ respondToPermission, refresh })),
    },
  };
  const oauthProxy = {
    servers: vi.fn(async () => ({
      fixture: { type: "http" as const, url: "http://127.0.0.1:9999/mcp-oauth/proxy/fixture" },
    })),
  };
  const commands = {
    matches: vi.fn(async () => false),
  };
  const onTurnStarted = vi.fn(async () => {});
  const onTurnEnded = vi.fn(async () => {});
  const recoverInteractions = vi.fn();
  const retryProposals = vi.fn();
  const notifyHandoff = vi.fn(async () => {});

  registerBotsLifecycle(server as never, {
    host,
    oauthProxy: oauthProxy as unknown as McpOAuthProxy,
    commands: commands as unknown as CommandAllowlist,
    onTurnStarted,
    onTurnEnded,
    recoverInteractions,
    retryProposals,
    notifyHandoff,
  });

  return {
    bot,
    host,
    hooks,
    paseo,
    respondToPermission,
    refresh,
    oauthProxy,
    commands,
    onTurnStarted,
    onTurnEnded,
    recoverInteractions,
    retryProposals,
    notifyHandoff,
  };
}

describe("unified Bots lifecycle hooks", () => {
  it("registers exactly 4 unified hooks", () => {
    const h = makeHarness();
    expect([...h.hooks.keys()].sort()).toEqual([
      "agent.open.before",
      "agent.permission.before",
      "agent.turn.after",
      "agent.turn.before",
    ]);
  });

  it("takes the zero-IPC fast path for ordinary non-bot sessions", async () => {
    const h = makeHarness();
    const open = h.hooks.get("agent.open.before")!;
    const permission = h.hooks.get("agent.permission.before")!;
    const turnBefore = h.hooks.get("agent.turn.before")!;
    const turnAfter = h.hooks.get("agent.turn.after")!;

    const openResult = await open(
      {
        request: {
          agentId: "plain-agent",
          labels: {},
          purpose: "interactive",
          mcpServers: {},
        } as unknown as PluginSessionOpenRequest,
      },
      { paseo: h.paseo },
    );
    expect(openResult).toBeUndefined();
    expect(h.oauthProxy.servers).not.toHaveBeenCalled();

    await permission(
      {
        agent: { id: "plain-agent", cwd: "/repo" },
        request: {
          id: "perm-1",
          provider: "claude",
          kind: "tool",
          name: "Bash",
          detail: { type: "shell", command: "ls" },
        },
      },
      { paseo: h.paseo },
    );
    await turnBefore({ agent: { id: "plain-agent" } }, { paseo: h.paseo });
    await turnAfter({ agent: { id: "plain-agent" } }, { paseo: h.paseo });

    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.respondToPermission).not.toHaveBeenCalled();
    expect(h.commands.matches).not.toHaveBeenCalled();
    expect(h.onTurnStarted).not.toHaveBeenCalled();
    expect(h.onTurnEnded).not.toHaveBeenCalled();
    expect(h.recoverInteractions).not.toHaveBeenCalled();
    expect(h.notifyHandoff).not.toHaveBeenCalled();
    expect(h.retryProposals).not.toHaveBeenCalled();
  });

  it("handles bot sessions across open, permission (OAuth & shell), turn.before, and turn.after", async () => {
    const h = makeHarness({ alwaysAllow: ["fixture/echo"] });
    const invalidateSpy = vi.spyOn(h.host, "invalidateChatInfo");
    const open = h.hooks.get("agent.open.before")!;
    const permission = h.hooks.get("agent.permission.before")!;
    const turnBefore = h.hooks.get("agent.turn.before")!;
    const turnAfter = h.hooks.get("agent.turn.after")!;

    const request = {
      agentId: "bot-agent",
      labels: { [BOT_LABEL]: h.bot.id },
      purpose: "interactive",
      mcpServers: { other: { type: "http", url: "https://other.example/mcp" } },
    } as unknown as PluginSessionOpenRequest;
    const opened = (await open({ request }, { paseo: h.paseo })) as PluginSessionOpenRequest;
    expect(Object.keys(opened.mcpServers)).toEqual(["other", "fixture"]);
    expect(h.refresh).not.toHaveBeenCalled();

    // Exact granted Claude OAuth tool auto-approved without consulting shell allowlist
    await permission(
      {
        agent: { id: "bot-agent", cwd: "/repo" },
        request: {
          id: "perm-oauth",
          provider: "claude",
          kind: "tool",
          name: "mcp__fixture__echo",
        } as PluginHookEvents["agent.permission.before"]["request"],
      },
      { paseo: h.paseo },
    );
    expect(h.respondToPermission).toHaveBeenCalledWith({
      requestId: "perm-oauth",
      response: { behavior: "allow" },
    });
    expect(h.commands.matches).not.toHaveBeenCalled();

    // Matching shell command auto-approved via CommandAllowlist
    h.commands.matches.mockResolvedValueOnce(true);
    await permission(
      {
        agent: { id: "bot-agent", cwd: "/repo" },
        request: {
          id: "perm-shell",
          provider: "claude",
          kind: "tool",
          name: "Bash",
          detail: { type: "shell", command: "git status" },
        } as unknown as PluginHookEvents["agent.permission.before"]["request"],
      },
      { paseo: h.paseo },
    );
    expect(h.commands.matches).toHaveBeenCalledWith(h.bot.id, "git status", "/repo");
    expect(h.respondToPermission).toHaveBeenCalledWith({
      requestId: "perm-shell",
      response: { behavior: "allow" },
    });

    const beforeEvent = { agent: { id: "bot-agent" } };
    await turnBefore(beforeEvent, { paseo: h.paseo });
    expect(h.onTurnStarted).toHaveBeenCalledWith(beforeEvent);
    expect(h.recoverInteractions).toHaveBeenCalledWith("bot-agent");

    const afterEvent = { agent: { id: "bot-agent" } };
    await turnAfter(afterEvent, { paseo: h.paseo });
    expect(invalidateSpy).toHaveBeenCalledWith("bot-agent");
    expect(h.onTurnEnded).toHaveBeenCalledWith(afterEvent);
    expect(h.recoverInteractions).toHaveBeenCalledTimes(2);
    expect(h.notifyHandoff).toHaveBeenCalledWith(afterEvent, h.paseo);
    expect(h.retryProposals).toHaveBeenCalledWith("bot-agent");
    expect(h.refresh).not.toHaveBeenCalled();
  });
});
