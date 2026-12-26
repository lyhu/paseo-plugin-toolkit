import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { BOT_LABEL, buildAgentConfig, EMPTY_LIBRARY } from "../../shared/bots/bot";
import { ASKED_BY_LABEL } from "../../shared/bots/handoff";
import {
  BOT_TOOL_NAMES,
  botToolName,
  QUIET_TOOLS,
  supportsToolGrants,
} from "../../shared/bots/bot-tools";
import { BOT_TOOLS } from "../../server/bots/tools/index";
import { listBots } from "../../server/bots/tools/bots";
import { withPluginCommands } from "../../client/bots/chat/composer/logic";
import { proposalIdOf } from "../../shared/bots/proposals";
import { expandLearn, sanitizeSkillName } from "../../shared/bots/skills";
import { newUuid } from "../../shared/bots/uuid";
import { fakeHost, makeBot } from "./helpers";

describe("tool names and grants", () => {
  it("recognises the plugin's tools whatever the provider calls them", () => {
    expect(botToolName("mcp__bots__ask_bot")).toBe("ask_bot");
    expect(botToolName("bots.propose_skill")).toBe("propose_skill");
    expect(botToolName("bots_list_bots")).toBe("list_bots");
    expect(botToolName("mcp__other__ask_bot")).toBeNull();
    expect(botToolName("bots.unknown")).toBeNull();
  });

  it("only sends grants to providers that take exact grants", () => {
    expect(supportsToolGrants("claude")).toBe(true);
    expect(supportsToolGrants("opencode")).toBe(true);
    expect(supportsToolGrants("gemini")).toBe(false);
    const tools = { type: "http" as const, url: "http://127.0.0.1:1/bots/b/a", headers: {} };
    const claude = buildAgentConfig(
      makeBot({ alwaysAllow: ["bots/ask_bot"] }),
      EMPTY_LIBRARY,
      "m",
      "",
      { tools },
    );
    expect(claude.mcpServers).toEqual({ bots: tools });
    expect(claude.toolPolicy?.preapproved.map((grant) => grant.tool)).toEqual([
      "list_bots",
      "check_chat",
      "search_chats",
      "get_setup",
      "propose_skill",
      "propose_routine",
      "propose_changes",
      "show_card",
      "list_routines",
      "list_tasks",
      "get_task",
      "inbox_list",
      "inbox_ack",
      "list_projects",
      "discover_projects",
      "link_projects",
      "update_project_notes",
      "check_agent",
      "list_my_agents",
      "project_activity",
      "fleet_overview",
      "ask_bot",
    ]);
    // Paseo refuses a chat whose provider can't take grants, so none are sent.
    expect(
      buildAgentConfig(
        makeBot({ provider: "gemini", alwaysAllow: ["bots/ask_bot"] }),
        EMPTY_LIBRARY,
        "m",
        "",
        { tools },
      ),
    ).not.toHaveProperty("toolPolicy");
  });

  it("keeps the advertised tool names and the registered handlers identical", () => {
    // A name without a handler would be preapproved without being callable.
    expect(BOT_TOOLS.map((tool) => tool.name).sort()).toEqual([...BOT_TOOL_NAMES].sort());
    const handlers = new Set(BOT_TOOLS.map((tool) => tool.name));
    expect(QUIET_TOOLS.every((name) => handlers.has(name))).toBe(true);
    expect(handlers.has("connect_app" as never)).toBe(false);
  });

  it("expands /learn and lists it before provider commands", () => {
    expect(expandLearn("/learn")).toContain("propose_skill");
    expect(expandLearn("  /learn the invoice part ")).toContain("Focus on: the invoice part.");
    expect(expandLearn("/learner")).toBeNull();
    expect(expandLearn("please /learn")).toBeNull();
    const learn = { name: "learn", description: "ours", argumentHint: "" };
    const provider = [
      { name: "learn", description: "theirs", argumentHint: "" },
      { name: "compact", description: "", argumentHint: "" },
    ];
    expect(withPluginCommands([learn], provider).map((command) => command.description)).toEqual([
      "ours",
      "",
    ]);
  });

  it("finds the proposal behind a finished propose_skill call", () => {
    const output = [{ type: "text", text: "Proposal p-0123456789: the user sees..." }];
    expect(
      proposalIdOf({
        name: "mcp__bots__propose_skill",
        status: "completed",
        detail: { type: "unknown", input: {}, output },
      }),
    ).toBe("p-0123456789");
    expect(
      proposalIdOf({
        name: "bots.propose_skill",
        status: "completed",
        detail: { type: "unknown", input: {}, output: "Proposal p-abcdefabcd: x" },
      }),
    ).toBe("p-abcdefabcd");
    expect(
      proposalIdOf({
        name: "mcp__bots__propose_skill",
        status: "running",
        detail: { type: "unknown", input: {}, output: null },
      }),
    ).toBeNull();
    expect(
      proposalIdOf({
        name: "mcp__bots__list_bots",
        status: "completed",
        detail: { type: "unknown", input: {}, output },
      }),
    ).toBeNull();
  });

  it("keeps skill folder names inside the library", () => {
    expect(sanitizeSkillName("..")).toBe("skill");
    expect(sanitizeSkillName(".hidden.")).toBe("hidden");
    expect(sanitizeSkillName("v1.2 notes")).toBe("v1.2-notes");
  });

  it("makes v4 UUIDs for agent ids", () => {
    expect(newUuid()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe("list_bots 委派前查询", () => {
  it("按需汇总本机机器人各页的活跃对话数，不暴露对话内容", async () => {
    const bot = makeBot({ id: "lead" });
    const host = fakeHost([
      bot,
      makeBot({ id: "ops", name: "Ops", title: "运维" }),
      makeBot({ id: "dev", name: "Dev" }),
      makeBot({ id: "old", name: "Archived", archived: true }),
    ]);
    const chat = (id: string, status: string) => ({
      agent: { id, labels: { [BOT_LABEL]: "ops" }, status, title: "私密标题" },
    });
    const list = vi.fn(async ({ page }: { page: { cursor?: string } }) =>
      page.cursor === "next"
        ? {
            entries: [chat("one", "running"), chat("two", "initializing"), chat("stopped", "idle")],
            pageInfo: { hasMore: false },
          }
        : { entries: [chat("one", "running")], pageInfo: { hasMore: true, nextCursor: "next" } },
    );
    host.attach({ agents: { list } } as never);
    host.rememberFromLabels("chat", { [BOT_LABEL]: bot.id }, "协调");
    const caller = { bot, host, agentId: "chat", relay: null as never };
    expect(await listBots.run({}, caller)).toBe("- Ops (id: ops): 运维\n- Dev (id: dev)");
    expect(list).not.toHaveBeenCalled();
    const input = listBots.input.parse({ include_workload: true });
    expect(await listBots.run(input, caller)).toBe(
      "- Ops (id: ops): 运维 · ask_bot: available · active chats: 2\n" +
        "- Dev (id: dev) · ask_bot: available · active chats: 0",
    );
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({
        filter: expect.objectContaining({
          includeArchived: false,
          includeBackground: true,
          statuses: expect.arrayContaining(["running", "initializing"]),
        }),
      }),
    );
  });

  it("同一活跃对话跨页只计一次，较新的归档快照撤下旧计数", async () => {
    const bot = makeBot({ id: "lead" });
    const host = fakeHost([bot, makeBot({ id: "ops", name: "Ops" })]);
    const row = {
      id: "same",
      labels: { [BOT_LABEL]: "ops" },
      status: "running",
      updatedAt: "2026-11-20",
    };
    const closed = { ...row, id: "closed", archivedAt: "2026-11-21", updatedAt: "2026-11-21" };
    host.attach({
      agents: {
        list: async ({ page }: { page: { cursor?: string } }) =>
          page.cursor
            ? { entries: [{ agent: row }, { agent: closed }, { agent: { ...row, id: "closed" } }] }
            : {
                entries: [{ agent: row }, { agent: { ...row, id: "closed" } }],
                pageInfo: { hasMore: true, nextCursor: "next" },
              },
      },
    } as never);
    host.rememberFromLabels("chat", { [BOT_LABEL]: bot.id }, "Lead");
    expect(
      await listBots.run(
        { include_workload: true },
        { bot, host, agentId: "chat", relay: null as never },
      ),
    ).toContain("active chats: 1");
  });

  it("分页不完整时保留职责并标明负载未知，异地机器人不可委派", async () => {
    const bot = makeBot({ id: "lead" });
    const host = fakeHost([
      bot,
      makeBot({ id: "ops", name: "Ops", title: "运维" }),
      makeBot({ id: "remote", name: "Remote", hostId: "other" }),
    ]);
    host.attach({
      agents: {
        list: async () => ({
          entries: [{ agent: { id: "one", status: "running", labels: { [BOT_LABEL]: "ops" } } }],
          pageInfo: { hasMore: true, nextCursor: "stuck" },
        }),
      },
    } as never);
    host.rememberFromLabels("chat", { [BOT_LABEL]: bot.id }, "协调");
    const caller = { bot, host, agentId: "chat", relay: null as never };
    expect(await listBots.run({ include_workload: true }, caller)).toBe(
      "- Ops (id: ops): 运维 · ask_bot: available · active chats: unknown\n" +
        "- Remote (id: remote) · ask_bot: unavailable (another host) · active chats: unknown",
    );
  });

  it.each(["off", "delegated", "unknown", "other"])(
    "当前对话不可委派或归属未确认时不查询其他机器人负载（%s）",
    async (mode) => {
      const bot = makeBot({ id: "lead", contactBots: mode === "off" ? "off" : "allow" });
      const host = fakeHost([bot, makeBot({ id: "ops", name: "Ops" })]);
      const list = vi.fn();
      host.attach({ agents: { list, ref: () => ({ refresh: async () => null }) } } as never);
      if (mode !== "unknown")
        host.rememberFromLabels(
          "chat",
          {
            [BOT_LABEL]: mode === "other" ? "other" : bot.id,
            ...(mode === "delegated" ? { [ASKED_BY_LABEL]: "boss" } : {}),
          },
          "协调",
        );
      const caller = { bot, host, agentId: "chat", relay: null as never };
      expect(await listBots.run({ include_workload: true }, caller)).toBe(
        "- Ops (id: ops) · ask_bot: unavailable (this chat) · active chats: unknown",
      );
      expect(list).not.toHaveBeenCalled();
    },
  );
});

describe("the bots MCP server", () => {
  let home: string;
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "paseo-bots-tools-"));
    process.env.PASEO_HOME = home;
  });
  afterAll(async () => {
    delete process.env.PASEO_HOME;
    await rm(home, { recursive: true, force: true });
  });

  it("serves the MCP handshake, lists its tools and runs them for one chat", async () => {
    const { Relay } = await import("../../server/bots/relay");
    const { BOT_TOOLS } = await import("../../server/bots/tools");
    const host = fakeHost([
      makeBot({ id: "bot-a", name: "Scout", title: "Researcher" }),
      makeBot({ id: "bot-b", name: "Inbox", description: "Email triage" }),
      makeBot({ id: "bot-c", archived: true }),
    ]);
    const relay = new Relay(host, BOT_TOOLS);
    try {
      const agentId = newUuid();
      const mount = (await relay.mountTools("bot-a", agentId)) as {
        url: string;
        headers: Record<string, string>;
      };
      expect(mount.url).toContain(`/bots/bot-a/${agentId}`);
      const post = (body: unknown, token = mount.headers.Authorization!, url = mount.url) =>
        fetch(url, {
          method: "POST",
          headers: { authorization: token, "content-type": "application/json" },
          body: JSON.stringify(body),
        });

      const init = (await (
        await post({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-06-18" },
        })
      ).json()) as { result: { serverInfo: { name: string } } };
      expect(init.result.serverInfo.name).toBe("toolkit-bots");
      expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(
        202,
      );

      const list = (await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()) as {
        result: { tools: { name: string; inputSchema: { type: string } }[] };
      };
      expect(list.result.tools.map((tool) => tool.name)).toContain("list_bots");
      expect(list.result.tools[0]!.inputSchema.type).toBe("object");

      const call = (await (
        await post({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "list_bots", arguments: {} },
        })
      ).json()) as { result: { content: { text: string }[] } };
      expect(call.result.content[0]!.text).toBe("- Inbox (id: bot-b): Email triage");

      // A token for another chat, or another bot's URL, is refused.
      expect(
        (await post({ jsonrpc: "2.0", id: 4, method: "tools/list" }, "Bearer nope")).status,
      ).toBe(401);
      expect(
        (
          await post(
            { jsonrpc: "2.0", id: 5, method: "tools/list" },
            mount.headers.Authorization!,
            mount.url.replace(agentId, newUuid()),
          )
        ).status,
      ).toBe(401);
      const unknown = (await (await post({ jsonrpc: "2.0", id: 6, method: "nope" })).json()) as {
        error: { code: number };
      };
      expect(unknown.error.code).toBe(-32601);
    } finally {
      relay.stop();
    }
  });

  it("proposes a skill that the user saves or dismisses once", async () => {
    const { proposeSkill } = await import("../../server/bots/tools/skills");
    const { acceptProposal, dismissProposal, getProposal, prepareProposal } =
      await import("../../server/bots/proposals");
    const { librarySkillPath } = await import("../../server/bots/library");
    const host = fakeHost([makeBot({ id: "bot-a" })]);
    const caller = {
      bot: makeBot({ id: "bot-a" }),
      agentId: newUuid(),
      host,
      relay: null as never,
    };
    const reply = await proposeSkill.run(
      {
        name: "Weekly Report!",
        description: "Use for the\nweekly report",
        instructions: "1. Collect PRs.",
      },
      caller,
    );
    const id = proposalIdOf({
      name: "bots.propose_skill",
      status: "completed",
      detail: { output: reply },
    })!;
    expect(id).toMatch(/^p-[a-z0-9]{10}$/);

    const proposal = await getProposal(id);
    expect(proposal).toMatchObject({
      botId: "bot-a",
      agentId: caller.agentId,
      kind: "skill",
      status: "pending",
      data: { name: "weekly-report", description: "Use for the weekly report" },
    });
    expect(proposal!.kind === "skill" && proposal!.data.text).toBe(
      "---\nname: weekly-report\ndescription: Use for the weekly report\n---\n\n1. Collect PRs.\n",
    );

    const prepared = await prepareProposal(id);
    expect(prepared.skill).toMatchObject({
      id: "weekly-report",
      description: "Use for the weekly report",
    });
    (await host.values())!.proposalDecisions = [{ id, status: "accepted" }];
    const accepted = await acceptProposal(id, host);
    expect(accepted.proposal.status).toBe("accepted");
    expect(await readFile(join(librarySkillPath("weekly-report"), "SKILL.md"), "utf8")).toBe(
      proposal!.kind === "skill" ? proposal!.data.text : "",
    );
    expect((await acceptProposal(id, host)).proposal.status).toBe("accepted");
    await expect(dismissProposal(id, host)).rejects.toThrow("already saved");

    const other = proposalIdOf({
      name: "bots.propose_skill",
      status: "completed",
      detail: {
        output: await proposeSkill.run({ name: "x", description: "y", instructions: "z" }, caller),
      },
    })!;
    (await host.values())!.proposalDecisions!.push({ id: other, status: "dismissed" });
    expect((await dismissProposal(other, host)).status).toBe("dismissed");
    await expect(acceptProposal(other, host)).rejects.toThrow("dismissed");
    await expect(acceptProposal("p-0000000000", host)).rejects.toThrow("no longer available");
  });
});
