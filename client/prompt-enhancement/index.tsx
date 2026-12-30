import type { PaseoAgent } from "../platform/paseo/types";
import type { PluginClientContext, PluginComposerItemProps } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import { enhancePromptRpc } from "../../shared/prompt-enhancement";
import type { FeatureDomain } from "../platform/feature/domain";
import { currentLocale, subscribeLocale, tr } from "../platform/i18n";
import { createEnhanceComposerItem } from "./item";
import { submitEnhanceIntent } from "./intent";
import { createComposerOwnerLookup } from "./owner";
import { createEnhanceSession, type EnhanceSession } from "./session";
import { showToast } from "./toast";
import { BotStickyControl } from "../chat-view/sticky/pill";

type Cleanup = () => void | Promise<void>;

const waitForComposerClear = () =>
  new Promise<void>((resolve) => {
    // 宿主在调用 onSubmit 前已经清空输入框；个别客户端晚一拍提交，
    // 所以快照要等清空落地之后再取，绝不能取在清空之前。
    setTimeout(resolve, 0);
  });

/** 每个输入框一个操作，外加 `/enhance`，由同一份会话状态驱动。 */
export function createEnhanceDomain(client: PluginClientContext) {
  const lookup = createComposerOwnerLookup(client);
  const sessions = new Map<string, EnhanceSession>();
  const sessionForAgent = (agentId: string): EnhanceSession => {
    let session = sessions.get(agentId);
    if (!session) {
      session = createEnhanceSession({
        rpc: (input) => client.rpc(enhancePromptRpc, input),
        // 运行中 Agent 的输入框可以从 selector 实时读；草稿输入框由组件自己提供。
        getComposer: () => client.composers({ agentId })[0],
      });
      sessions.set(agentId, session);
    }
    return session;
  };
  const EnhanceControl = createEnhanceComposerItem({ client, lookup, sessionForAgent });

  const addCommand = (): Cleanup =>
    client.addSlashCommand({
      name: "enhance",
      description: tr("enhance.commandDesc"),
      argumentHint: tr("enhance.commandArgHint"),
      context: "agent",
      onSubmit: async ({ args, agent, workspace, composers }) => {
        await submitEnhanceIntent(
          { kind: "slash", args },
          {
            session: sessionForAgent(agent.id),
            locale: currentLocale(),
            scope: { agentId: agent.id, workspaceId: workspace.id },
            beforeRun: async () => {
              await waitForComposerClear();
              if (!composers({ agentId: agent.id })[0])
                throw new Error(tr("enhance.composerUnavailable"));
            },
            notify: (level, message) => {
              // 有已挂载的 toast 句柄就用它；没有时只能借宿主的命令错误提示。
              if (!showToast(level, message)) throw new Error(message);
            },
          },
        );
      },
    });

  let removeCommand: Cleanup | undefined;
  let removeItem: Cleanup | undefined;
  let enabled = false;
  let sticky = false;
  let disposed = false;
  let transition: Promise<void> = Promise.resolve();
  let epoch = 0;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const getShowEnhance = () => enabled;
  const getShowSticky = () => sticky;

  function Component(props: PluginComposerItemProps) {
    const showEnhance = useSyncExternalStore(subscribe, getShowEnhance, getShowEnhance);
    const showSticky = useSyncExternalStore(subscribe, getShowSticky, getShowSticky);
    return (
      <>
        {showEnhance && <EnhanceControl {...props} />}
        {showSticky && <BotStickyControl {...props} />}
      </>
    );
  }

  const enqueue = (task: () => Promise<void>) => {
    transition = transition.then(task, task);
    return transition;
  };
  const unmountCommand = async () => {
    const remove = removeCommand;
    removeCommand = undefined;
    await remove?.();
  };
  const unmount = async () => {
    const command = removeCommand;
    const item = removeItem;
    removeCommand = undefined;
    removeItem = undefined;
    await Promise.all([command?.(), item?.()]);
  };
  const resetSessions = () => {
    for (const session of sessions.values()) session.reset();
  };
  const unsubscribeLocale = subscribeLocale(() => {
    if (disposed || !enabled) return;
    const current = epoch;
    void enqueue(async () => {
      if (disposed || !enabled || current !== epoch) return;
      await unmountCommand();
      if (disposed || !enabled || current !== epoch) return;
      removeCommand = addCommand();
    });
  });

  return {
    settingKey: "enhanceEnabled",
    setEnabled(next: boolean, nextSticky = false) {
      if (disposed || (next === enabled && nextSticky === sticky)) return;
      enabled = next;
      sticky = nextSticky;
      const current = ++epoch;
      if (!next) resetSessions();
      for (const listener of listeners) listener();
      void enqueue(async () => {
        if (disposed || current !== epoch) return;
        if (!next && !nextSticky) {
          await unmount();
          return;
        }
        // 同一工具栏项内按顺序渲染，开关切换时图钉仍在增强按钮后面。
        removeItem ??= client.addComposerItem?.({ id: "enhance-prompt", Component });
        if (next) removeCommand ??= addCommand();
        else await unmountCommand();
      });
    },
    registerAgent(agent: PaseoAgent) {
      lookup.register(agent);
    },
    unregisterAgent(agentId: string) {
      lookup.unregister(agentId);
      const session = sessions.get(agentId);
      session?.reset();
      sessions.delete(agentId);
    },
    async dispose() {
      if (disposed) {
        await transition;
        return;
      }
      disposed = true;
      enabled = false;
      epoch++;
      unsubscribeLocale();
      resetSessions();
      sessions.clear();
      lookup.dispose();
      await enqueue(unmount);
      listeners.clear();
    },
  } satisfies FeatureDomain<"enhanceEnabled">;
}
