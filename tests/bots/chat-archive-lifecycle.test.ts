import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOT_LABEL } from "../../shared/bots/bot";
import type { CommandAllowlist } from "../../server/bots/commands";
import { botArchiveWarning, registerBotsLifecycle } from "../../server/bots/lifecycle";
import type { McpOAuthProxy } from "../../server/bots/mcp-oauth-proxy";

type Handler = (event: unknown, context: { paseo: unknown }) => unknown;

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function setup(known: Record<string, string> = {}) {
  const hooks = new Map<string, Handler>();
  const server = {
    addHook: (name: string, handler: Handler) => {
      hooks.set(name, handler);
      return () => {};
    },
  };
  const owners = new Map(Object.entries(known));
  const host = {
    attach: vi.fn(),
    rememberFromLabels: (agentId: string, labels: Record<string, string>) => {
      const botId = labels[BOT_LABEL] ?? null;
      if (botId) owners.set(agentId, botId);
      return botId;
    },
    botIdOf: async (agentId: string) => owners.get(agentId) ?? null,
    invalidateChatInfo: vi.fn(),
  };
  const chatArchive = {
    register: vi.fn(async () => {}),
    captureTurn: vi.fn(async () => {}),
    captureArchived: vi.fn(async () => {}),
    botOf: vi.fn(async () => null as string | null),
    activeChatsIn: vi.fn(async () => 0),
  };
  const ref = vi.fn(() => ({ respondToPermission: vi.fn() }));
  const paseo = { agents: { ref } };
  const notifyHandoff = vi.fn(async () => {});
  const retryProposals = vi.fn();
  registerBotsLifecycle(server as never, {
    host: host as never,
    oauthProxy: { servers: vi.fn(async () => ({})) } as unknown as McpOAuthProxy,
    commands: { matches: vi.fn(async () => false) } as unknown as CommandAllowlist,
    onTurnStarted: vi.fn(async () => {}),
    onTurnEnded: vi.fn(async () => {}),
    recoverInteractions: vi.fn(),
    retryProposals,
    notifyHandoff,
    chatArchive: chatArchive as never,
  });
  return { hooks, chatArchive, paseo, ref, notifyHandoff, retryProposals };
}

const hookAgent = {
  id: "chat-1",
  title: "排查故障",
  provider: "dsh-pi",
  cwd: "/tmp/Bots",
  workspaceId: "wks_bots",
  parentAgentId: null,
  background: false,
  metadata: {},
};

describe("会话存档生命周期钩子", () => {
  it("打开会话只登记归属，不访问 Paseo；普通会话不登记", async () => {
    const { hooks, chatArchive, paseo, ref } = setup();
    const open = hooks.get("agent.open.before")!;
    await open(
      {
        request: {
          agentId: "chat-1",
          reason: "create",
          title: null,
          provider: "dsh-pi",
          cwd: "/tmp/Bots",
          workspaceId: "wks_bots",
          labels: { [BOT_LABEL]: "bot-1" },
          purpose: "interactive",
          mcpServers: {},
        },
      },
      { paseo },
    );
    expect(chatArchive.register).toHaveBeenCalledWith("bot-1", {
      agentId: "chat-1",
      title: null,
      provider: "dsh-pi",
      cwd: "/tmp/Bots",
      workspaceId: "wks_bots",
      fresh: true,
    });
    expect(ref).not.toHaveBeenCalled();

    await open(
      {
        request: {
          agentId: "chat-2",
          reason: "resume",
          labels: { [BOT_LABEL]: "bot-1" },
          purpose: "interactive",
          mcpServers: {},
        },
      },
      { paseo },
    );
    expect(chatArchive.register).toHaveBeenLastCalledWith(
      "bot-1",
      expect.objectContaining({ agentId: "chat-2", fresh: false }),
    );

    await open(
      { request: { agentId: "plain", labels: {}, purpose: "interactive", mcpServers: {} } },
      { paseo },
    );
    expect(chatArchive.register).toHaveBeenCalledTimes(2);
  });

  it("回合结束按 turnId 增量抓取", async () => {
    const { hooks, chatArchive, paseo } = setup({ "chat-1": "bot-1" });
    await hooks.get("agent.turn.after")!(
      { agent: hookAgent, turnId: "t9", outcome: { kind: "completed" } },
      { paseo },
    );
    expect(chatArchive.captureTurn).toHaveBeenCalledWith(paseo, "bot-1", hookAgent, "t9");
  });

  it("保存正文在后台进行，不阻塞交接通知与提案重试", async () => {
    const { hooks, chatArchive, paseo, notifyHandoff, retryProposals } = setup({
      "chat-1": "bot-1",
    });
    let finish = () => {};
    chatArchive.captureTurn.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    await hooks.get("agent.turn.after")!(
      { agent: hookAgent, turnId: "t9", outcome: { kind: "completed" } },
      { paseo },
    );
    expect(chatArchive.captureTurn).toHaveBeenCalled();
    expect(notifyHandoff).toHaveBeenCalled();
    expect(retryProposals).toHaveBeenCalledWith("chat-1");
    finish();
  });

  it("后台保存失败只记录日志，不影响钩子", async () => {
    const { hooks, chatArchive, paseo, notifyHandoff } = setup({ "chat-1": "bot-1" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    chatArchive.captureTurn.mockRejectedValueOnce(new Error("disk full"));
    await hooks.get("agent.turn.after")!(
      { agent: hookAgent, turnId: "t9", outcome: { kind: "completed" } },
      { paseo },
    );
    expect(notifyHandoff).toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(
        "toolkit-bots: couldn't save the chat transcript",
        expect.any(Error),
      ),
    );
    error.mockRestore();
  });

  it("会话归档时最后一次抓取；归属缓存没有时查账本", async () => {
    const { hooks, chatArchive, paseo } = setup();
    chatArchive.botOf.mockResolvedValueOnce("bot-7");
    await hooks.get("agent.archive.after")!(
      { agent: hookAgent, archivedAt: "2026-12-29T06:26:46.995Z" },
      { paseo },
    );
    expect(chatArchive.captureArchived).toHaveBeenCalledWith(
      paseo,
      "bot-7",
      hookAgent,
      "2026-12-29T06:26:46.995Z",
    );

    await hooks.get("agent.archive.after")!(
      { agent: { ...hookAgent, id: "plain" }, archivedAt: "2026-12-29T06:26:46.995Z" },
      { paseo },
    );
    expect(chatArchive.captureArchived).toHaveBeenCalledTimes(1);
  });

  it("归档 Bots 工作区（含旧路径）或含机器人会话的工作区前发出预警", async () => {
    const home = await mkdtemp(join(tmpdir(), "toolkit-archive-warning-"));
    roots.push(home);
    vi.stubEnv("PASEO_HOME", home);
    const bots = join(home, "plugin-data", "toolkit-bots", "shared", "Bots");
    await mkdir(bots, { recursive: true });
    const { hooks, chatArchive } = setup();
    const check = hooks.get("workspace.archive.before")!;
    const workspace = (cwd: string, id = "wks_x") => ({
      workspace: { id, cwd, projectId: "prj", name: null, archivedAt: null, metadata: {} },
    });

    chatArchive.activeChatsIn.mockResolvedValueOnce(12);
    const home12 = (await check(workspace(bots, "wks_bots"), { paseo: {} })) as {
      warnings: { code: string; message: string }[];
    };
    expect(home12.warnings).toHaveLength(1);
    expect(home12.warnings[0]?.code).toBe("toolkit-bots.chats");
    expect(home12.warnings[0]?.message).toContain("12");

    const legacy = join(home, "plugin-data", "paseo-bots", "shared", "Bots");
    expect(await check(workspace(legacy), { paseo: {} })).toMatchObject({
      warnings: [{ code: "toolkit-bots.chats" }],
    });

    expect(await check(workspace("/tmp/elsewhere"), { paseo: {} })).toBeUndefined();

    chatArchive.activeChatsIn.mockResolvedValueOnce(2);
    expect(await check(workspace("/tmp/project"), { paseo: {} })).toMatchObject({
      warnings: [{ message: expect.stringContaining("2 Toolkit bot chats") }],
    });
  });

  it("预警文案同时包含中英文", () => {
    const message = botArchiveWarning(true, 1);
    expect(message).toContain("1 bot chat.");
    expect(message).toContain("Bots 工作区（1 个会话）");
  });
});
