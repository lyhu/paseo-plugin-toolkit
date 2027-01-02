import type { PluginHookEvents, PluginServerContext } from "@getpaseo/plugin/server";
import { isBotLocal } from "../../shared/bots/bot";
import { shellCommand } from "../../shared/bots/commands";
import { isBotsHomePath } from "./bot-home";
import type { BotChatArchive } from "./chat-archive/service";
import type { CommandAllowlist } from "./commands";
import type { BotsHost } from "./host";
import { allowsOAuthTool, applyOAuthOpenMounts } from "./mcp-oauth-lifecycle";
import type { McpOAuthProxy } from "./mcp-oauth-proxy";
import type { PaseoApi } from "../platform/paseo/types";

export interface BotsLifecycleDeps {
  host: BotsHost;
  oauthProxy: McpOAuthProxy;
  commands: CommandAllowlist;
  onTurnStarted: (event: PluginHookEvents["agent.turn.before"]) => Promise<void>;
  onTurnEnded: (event: PluginHookEvents["agent.turn.after"]) => Promise<void>;
  recoverInteractions: (agentId: string) => void;
  retryProposals: (agentId: string) => void;
  notifyHandoff: (event: PluginHookEvents["agent.turn.after"], paseo: PaseoApi) => Promise<void>;
  /** 会话存档（归属账本 + 正文副本）；缺省时不保存，也不发出归档预警。 */
  chatArchive?: BotChatArchive;
}

const ARCHIVE_WARNING_CODE = "toolkit-bots.chats";

/** Paseo 原样显示该句；服务端无法得知界面语言，因此中英文并列。 */
export function botArchiveWarning(home: boolean, count: number): string {
  const en = home
    ? count > 0
      ? `This is the Toolkit Bots workspace with ${count} bot chat${count === 1 ? "" : "s"}.`
      : "This is the Toolkit Bots workspace where bot chats run."
    : `This workspace has ${count} Toolkit bot chat${count === 1 ? "" : "s"}.`;
  const zh = home
    ? count > 0
      ? `这是 Toolkit 机器人会话所在的 Bots 工作区（${count} 个会话）。`
      : "这是 Toolkit 机器人会话所在的 Bots 工作区。"
    : `此工作区有 ${count} 个 Toolkit 机器人会话。`;
  return (
    `${en} Archiving it stops running chats and removes them from Paseo's lists; ` +
    `Toolkit keeps them as read-only history. Archive single chats instead if you only want to tidy up. ` +
    `${zh}归档后运行中的会话会停止，并从 Paseo 列表中消失；Toolkit 只能以只读历史保留它们。` +
    `如只是整理，请改为归档单个会话。`
  );
}

/**
 * 统一聚合 Bots 的全部生命周期钩子（open.before / permission.before / turn.before / turn.after /
 * archive.after / workspace.archive.before）。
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
    chatArchive,
  } = deps;

  server.addHook("agent.open.before", async ({ request }, context) => {
    host.attach(context.paseo);
    const botId = host.rememberFromLabels(request.agentId, request.labels);
    if (botId && host.controlPlane) {
      try {
        host.controlPlane.chatCache.onAgentOpened(botId, {
          agentId: request.agentId,
          title: request.title,
          labels: request.labels,
        });
      } catch {
        // Non-fatal: cache miss falls back to live Paseo scan.
      }
    }
    if (botId && chatArchive) {
      // 只登记归属（本地写入、不等待、不访问 Paseo），不拖慢会话打开。
      void chatArchive
        .register(botId, {
          agentId: request.agentId,
          title: request.title,
          provider: request.provider,
          cwd: request.cwd,
          workspaceId: request.workspaceId,
          fresh: request.reason === "create",
        })
        .catch((error: unknown) =>
          console.error("toolkit-bots: couldn't record a chat in the saved directory", error),
        );
    }
    return applyOAuthOpenMounts(request, botId, oauthProxy);
  });

  server.addHook("agent.permission.before", async ({ agent, request }, context) => {
    host.attach(context.paseo);
    const isClaudeTool = request.provider === "claude" && request.kind === "tool";
    const shell = shellCommand(request, agent.cwd);
    if (!isClaudeTool && !shell && !host.controlPlane) return;

    const botId = await host.botIdOf(agent.id);
    if (!botId) return;

    if (host.controlPlane) {
      try {
        host.controlPlane.chatCache.onPermissionRequested(botId, agent.id, {
          id: request.id,
          title: request.title,
          name: request.name,
          description: request.description,
        });
      } catch {
        // Non-fatal cache update.
      }
    }

    if (isClaudeTool) {
      const values = await host.values();
      const bot = values?.bots.find((entry) => entry.id === botId);
      if (isBotLocal(bot) && values?.library && allowsOAuthTool(bot, values.library, request)) {
        await context.paseo.agents
          .ref(agent.id)
          .respondToPermission({ requestId: request.id, response: { behavior: "allow" } });
        try {
          host.controlPlane?.chatCache.onPermissionResolved(botId, agent.id, request.id);
        } catch {
          // Non-fatal cache update.
        }
        return;
      }
    }

    if (shell && (await commands.matches(botId, shell.command, shell.cwd))) {
      await context.paseo.agents
        .ref(agent.id)
        .respondToPermission({ requestId: request.id, response: { behavior: "allow" } })
        .then(() => {
          try {
            host.controlPlane?.chatCache.onPermissionResolved(botId, agent.id, request.id);
          } catch {
            // Non-fatal cache update.
          }
        })
        .catch((error: unknown) =>
          console.error("toolkit-bots: couldn't approve an allowed command", error),
        );
    }
  });

  server.addHook("agent.turn.before", async (event, context) => {
    host.attach(context.paseo);
    const botId = await host.botIdOf(event.agent.id);
    if (!botId) return;
    try {
      host.controlPlane?.chatCache.onTurnStarted(botId, event.agent);
    } catch {
      // Non-fatal cache update.
    }
    await onTurnStarted(event).catch((error: unknown) =>
      console.error("toolkit-bots: couldn't check memory before a turn", error),
    );
    recoverInteractions(event.agent.id);
  });

  server.addHook("agent.turn.after", async (event, context) => {
    host.attach(context.paseo);
    const botId = await host.botIdOf(event.agent.id);
    if (!botId) return;
    host.invalidateChatInfo(event.agent.id);
    try {
      host.controlPlane?.chatCache.onTurnEnded(botId, event.agent);
    } catch {
      // Non-fatal cache update.
    }
    await onTurnEnded(event).catch((error: unknown) =>
      console.error("toolkit-bots: couldn't record a turn", error),
    );
    if (chatArchive) {
      // 后台保存，不阻塞交接通知与提案重试：正文不完整时会整段抓取时间线（最多 50 页），
      // 还要与列表对账共用抓取并发额度。
      void chatArchive
        .captureTurn(context.paseo, botId, event.agent, event.turnId)
        .catch((error: unknown) =>
          console.error("toolkit-bots: couldn't save the chat transcript", error),
        );
    }
    recoverInteractions(event.agent.id);
    await notifyHandoff(event, context.paseo).catch((error: unknown) =>
      console.error("toolkit-bots: could not notify the requesting chat", error),
    );
    retryProposals(event.agent.id);
  });

  if (!chatArchive) return;

  // 会话被归档（包括项目被强制移除时的批量归档）：最后一次完整抓取。
  server.addHook("agent.archive.after", async ({ agent, archivedAt }, context) => {
    host.attach(context.paseo);
    const botId = (await host.botIdOf(agent.id)) ?? (await chatArchive.botOf(agent.id));
    if (!botId) return;
    try {
      host.controlPlane?.chatCache.onAgentArchived(botId, agent.id, archivedAt);
    } catch {
      // Non-fatal cache update.
    }
    await chatArchive
      .captureArchived(context.paseo, botId, agent, archivedAt)
      .catch((error: unknown) =>
        console.error("toolkit-bots: couldn't save an archived chat", error),
      );
  });

  // 归档 Bots 工作区（或含机器人会话的工作区）前发出预警。Paseo 原生侧栏、CLI、MCP 与
  // 移除项目都会先做这项检查；有预警时必须由用户确认强制归档。只读本地账本，不访问网络。
  server.addHook("workspace.archive.before", async ({ workspace }) => {
    const home = isBotsHomePath(workspace.cwd);
    const count = await chatArchive.activeChatsIn(workspace.id).catch(() => 0);
    if (!home && count === 0) return;
    return {
      warnings: [{ code: ARCHIVE_WARNING_CODE, message: botArchiveWarning(home, count) }],
    };
  });
}
