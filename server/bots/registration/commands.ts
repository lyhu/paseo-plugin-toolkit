import type { PluginServerContext } from "@getpaseo/plugin/server";
import { shellCommand } from "../../../shared/bots/commands";
import { commandAllowRpc, commandListRpc, commandRemoveRpc } from "../../../shared/bots/rpc";
import type { CommandAllowlist } from "../commands";
import type { BotsHost } from "../host";

export interface CommandsRegistrationDeps {
  commands: CommandAllowlist;
  host: BotsHost;
  registerHooks?: boolean;
}

/** 已保存命令的 allowlist 查询、增删，以及权限 hook 里的自动批准。 */
export function registerCommands(
  server: PluginServerContext,
  { commands, host, registerHooks = true }: CommandsRegistrationDeps,
): void {
  server.handle(commandListRpc, async ({ botId }) => ({ rules: await commands.list(botId) }));
  server.handle(commandAllowRpc, async ({ botId, command, cwd }) => ({
    rule: await commands.add(botId, command, cwd),
  }));
  server.handle(commandRemoveRpc, async ({ botId, id }) => ({
    ok: await commands.remove(botId, id),
  }));
  if (!registerHooks) return;
  // bot 保存过的命令（精确命令 + 精确目录）在这里直接批准，不再弹权限询问。
  server.addHook("agent.permission.before", async ({ agent, request }, context) => {
    host.attach(context.paseo);
    const shell = shellCommand(request, agent.cwd);
    if (!shell) return;
    const chat = await host.chatOf(agent.id);
    if (!chat || !(await commands.matches(chat.botId, shell.command, shell.cwd))) return;
    await context.paseo.agents
      .ref(agent.id)
      .respondToPermission({ requestId: request.id, response: { behavior: "allow" } })
      .catch((error: unknown) =>
        console.error("paseo-bots: couldn't approve an allowed command", error),
      );
  });
}
