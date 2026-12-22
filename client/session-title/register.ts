import type { PluginClientContext } from "@getpaseo/plugin/client";
import { resumeTitles, startTitle } from "../../shared/session-title/contracts";
import { tr } from "../i18n";
import { subscribeLocale } from "../chat-view/locale";
import { SessionTitlePanel } from "./panel";
import { registerTitlePills } from "./pills";

export function registerSessionTitle(client: PluginClientContext) {
  const pills = registerTitlePills(client);
  void client
    .rpc(resumeTitles, {})
    .catch(() => console.error("[Toolkit] Naming recovery could not reach this host"));
  const register = () => [
    client.addWorkspacePanel({
      id: "session-title",
      title: tr("会话列表"),
      icon: "MessagesSquare",
      locations: ["explorer"],
      Component: SessionTitlePanel,
    }),
    client.addSlashCommand({
      name: "session-title",
      description: tr("根据会话内容生成标题"),
      argumentHint: "",
      context: "agent",
      async onSubmit({ args, agent, rpc }) {
        if (args) throw new Error(tr("用法：/session-title（无需参数）"));
        try {
          await rpc(startTitle, {
            agentId: agent.id,
            expectedTitle: agent.title,
            workspaceId: agent.workspaceId,
          });
        } catch {
          throw new Error(tr("命名失败，请重试。"));
        }
      },
    }),
    client.addCommandCenterItem({
      id: "session-title",
      title: tr("会话列表"),
      icon: "MessagesSquare",
      context: "workspace",
      onSelect({ openPanel }) {
        openPanel("session-title", { location: "explorer" });
      },
    }),
  ];
  let removals = register();
  let disposed = false;
  let queue: Promise<void> = Promise.resolve();
  const clearRemovals = async () => {
    const current = removals;
    removals = [];
    for (const remove of current) {
      await remove();
    }
  };
  const unsubscribe = subscribeLocale(() => {
    // 串行化异步注销再重注册，避免语言快速切换或卸载期间并发冲突。
    queue = queue
      .catch(() => {})
      .then(async () => {
        if (disposed) return;
        pills.refresh();
        await clearRemovals();
        if (disposed) return;
        removals = register();
      });
  });
  return async () => {
    disposed = true;
    unsubscribe();
    pills.dispose();
    await queue.catch(() => {});
    await clearRemovals();
  };
}
