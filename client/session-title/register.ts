import type { PluginClientContext } from "@getpaseo/plugin/client";
import { resumeTitles, startTitle } from "../../shared/session-title/contracts";
import { subscribeLocale, tr } from "../platform/i18n";
import { SessionTitlePanel } from "./panel";
import { registerTitlePills } from "./pills";

type Cleanup = () => void | Promise<void>;

export interface SessionTitleSwitches {
  /** 「会话列表」工作区面板与命令中心入口。 */
  sessionList: boolean;
  /** 输入框旁的「归档新建」按钮。 */
  archiveNew: boolean;
}

/**
 * 会话相关的客户端贡献点：`/session-title` 命令始终可用（手动操作，不受自动命名开关影响）；
 * 会话列表面板与归档新建按钮由 Toolkit 设置分别控制，初始均未挂载，等待设置下发。
 */
export function registerSessionTitle(client: PluginClientContext) {
  const pills = registerTitlePills(client);
  void client
    .rpc(resumeTitles, {})
    .catch(() => console.error("[Toolkit] Naming recovery could not reach this host"));
  const registerCommand = (): Cleanup =>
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
    });
  const registerList = (): Cleanup[] => [
    client.addWorkspacePanel({
      id: "session-title",
      title: tr("会话列表"),
      icon: "MessagesSquare",
      locations: ["explorer"],
      Component: SessionTitlePanel,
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

  let commandRemovals: Cleanup[] = [registerCommand()];
  let listRemovals: Cleanup[] = [];
  let sessionList = false;
  let disposed = false;
  let queue: Promise<void> = Promise.resolve();

  const drain = async (removals: Cleanup[]) => {
    for (const remove of removals) {
      await remove();
    }
  };
  const clearList = () => {
    const current = listRemovals;
    listRemovals = [];
    return drain(current);
  };
  const clearCommand = () => {
    const current = commandRemovals;
    commandRemovals = [];
    return drain(current);
  };
  // 串行化异步注销与重注册，避免开关快速切换、语言切换或卸载期间并发冲突。
  const enqueue = (task: () => Promise<void>) => {
    queue = queue
      .then(async () => {
        if (disposed) return;
        await task();
      })
      .catch((error: unknown) => {
        console.error("[Toolkit] Session contribution update failed", error);
      });
  };
  const syncList = async () => {
    if (sessionList && listRemovals.length === 0) listRemovals = registerList();
    else if (!sessionList && listRemovals.length > 0) await clearList();
  };

  const unsubscribe = subscribeLocale(() => {
    enqueue(async () => {
      pills.refresh();
      // 旧注册注销失败（如宿主连接中断）时仍重建，保证 `/session-title` 始终可用。
      try {
        await clearCommand();
        await clearList();
      } finally {
        if (!disposed) {
          commandRemovals = [registerCommand()];
          await syncList();
        }
      }
    });
  });

  return {
    setEnabled(next: SessionTitleSwitches) {
      if (disposed) return;
      pills.setEnabled(next.archiveNew);
      if (next.sessionList === sessionList) return;
      sessionList = next.sessionList;
      enqueue(syncList);
    },
    async dispose() {
      disposed = true;
      unsubscribe();
      pills.dispose();
      await queue.catch(() => {});
      await clearCommand();
      await clearList();
    },
  };
}
