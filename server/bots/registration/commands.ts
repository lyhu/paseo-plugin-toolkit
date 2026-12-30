import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  commandAllowRpc,
  commandListRpc,
  commandRemoveRpc,
} from "../../../shared/bots/rpc/commands";
import type { CommandAllowlist } from "../commands";

export interface CommandsRegistrationDeps {
  commands: CommandAllowlist;
}

/** 已保存命令的 allowlist 查询与增删（权限 hook 自动批准统一归口至 lifecycle.ts）。 */
export function registerCommands(
  server: PluginServerContext,
  { commands }: CommandsRegistrationDeps,
): void {
  server.handle(commandListRpc, async ({ botId }) => ({ rules: await commands.list(botId) }));
  server.handle(commandAllowRpc, async ({ botId, command, cwd }) => ({
    rule: await commands.add(botId, command, cwd),
  }));
  server.handle(commandRemoveRpc, async ({ botId, id }) => ({
    ok: await commands.remove(botId, id),
  }));
}
