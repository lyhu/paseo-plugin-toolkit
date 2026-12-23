import type { PluginHookEvents, PluginServerContext } from "@getpaseo/plugin/server";
import { isBotLocal } from "../../shared/bots/bot";
import { shellCommand } from "../../shared/bots/commands";
import type { CommandAllowlist } from "./commands";
import type { BotsHost } from "./host";
import { allowsOAuthTool } from "./mcp-oauth-lifecycle";
import type { McpOAuthProxy } from "./mcp-oauth-proxy";
import type { PaseoApi } from "./paseo";

export interface BotsLifecycleDeps {
  host: BotsHost;
  oauthProxy: McpOAuthProxy;
  commands: CommandAllowlist;
  onTurnStarted: (event: PluginHookEvents["agent.turn.before"]) => Promise<void>;
  onTurnEnded: (event: PluginHookEvents["agent.turn.after"]) => Promise<void>;
  recoverInteractions: (agentId: string) => void;
  retryProposals: (agentId: string) => void;
  notifyHandoff: (event: PluginHookEvents["agent.turn.after"], paseo: PaseoApi) => Promise<void>;
}

/**
 * 统一聚合 Bots 的全部生命周期钩子（4 个：open.before / permission.before / turn.before / turn.after）。
 * 通过 agent.open.before 的 request.labels 预热 BotChatIndex，普通 dsh / agy / codex 会话
 * 在后续权限检查与轮次钩子中走零 I/O、零多余 IPC 快路径。
 */
export function registerBotsLifecycle(server: PluginServerContext, deps: BotsLifecycleDeps): void {
  const {
    host,
    oauthProxy,
    commands,
    onTurnStarted,
    onTurnEnded,
    recoverInteractions,
    retryProposals,
    notifyHandoff,
  } = deps;

  server.addHook("agent.open.before", async ({ request }, context) => {
    host.attach(context.paseo);
    const botId = host.rememberFromLabels(request.agentId, request.labels);
    if (!botId || request.purpose === "history") return;
    const mounts = await oauthProxy.servers(botId, request.agentId);
    for (const name of Object.keys(mounts)) {
      if (name in request.mcpServers)
        throw new Error(
          `MCP server '${name}' conflicts with another plugin. Rename it in Skills & Tools.`,
        );
    }
    return { ...request, mcpServers: { ...request.mcpServers, ...mounts } };
  });

  server.addHook("agent.permission.before", async ({ agent, request }, context) => {
    host.attach(context.paseo);
    const isClaudeTool = request.provider === "claude" && request.kind === "tool";
    const shell = shellCommand(request, agent.cwd);
    if (!isClaudeTool && !shell) return;

    const botId = await host.botIdOf(agent.id);
    if (!botId) return;

    if (isClaudeTool) {
      const values = await host.values();
      const bot = values?.bots.find((entry) => entry.id === botId);
      if (isBotLocal(bot) && values?.library && allowsOAuthTool(bot, values.library, request)) {
        await context.paseo.agents
          .ref(agent.id)
          .respondToPermission({ requestId: request.id, response: { behavior: "allow" } });
        return;
      }
    }

    if (shell && (await commands.matches(botId, shell.command, shell.cwd))) {
      await context.paseo.agents
        .ref(agent.id)
        .respondToPermission({ requestId: request.id, response: { behavior: "allow" } })
        .catch((error: unknown) =>
          console.error("paseo-bots: couldn't approve an allowed command", error),
        );
    }
  });

  server.addHook("agent.turn.before", async (event, context) => {
    host.attach(context.paseo);
    const botId = await host.botIdOf(event.agent.id);
    if (!botId) return;
    await onTurnStarted(event).catch((error: unknown) =>
      console.error("paseo-bots: couldn't check memory before a turn", error),
    );
    recoverInteractions(event.agent.id);
  });

  server.addHook("agent.turn.after", async (event, context) => {
    host.attach(context.paseo);
    const botId = await host.botIdOf(event.agent.id);
    if (!botId) return;
    host.invalidateChatInfo(event.agent.id);
    await onTurnEnded(event).catch((error: unknown) =>
      console.error("paseo-bots: couldn't record a turn", error),
    );
    recoverInteractions(event.agent.id);
    await notifyHandoff(event, context.paseo).catch((error: unknown) =>
      console.error("paseo-bots: could not notify the requesting chat", error),
    );
    retryProposals(event.agent.id);
  });
}
