import { mcpProtectRpc } from "../../shared/bots/rpc/library";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { botSettings, type BotSettingsValues } from "../../shared/bots/bot";
import { useT } from "./i18n";

export type BotSettingsState = ReturnType<typeof useBotSettingsState>;

function useBotSettingsState() {
  return useSettings(botSettings);
}

/**
 * 模块级共享写队列：同一运行实例下 BotsSurface / RoutinesScreen / ProposalCard 等
 * 多个组件共享同一串行队列，避免并发保存互相触发乐观锁冲突。
 */
let sharedQueue: Promise<unknown> = Promise.resolve();

function enqueueBotSettingsWrite<T>(run: () => Promise<T>): Promise<T> {
  const next = sharedQueue.catch(() => {}).then(run);
  sharedQueue = next.catch(() => {});
  return next;
}

/**
 * The bots settings document with one shared write queue. Every write reads the latest
 * revision when it runs and retries on a conflict, so autosaves, menu actions
 * and the other plugin surface never overwrite each other.
 */
export function useBotSettings() {
  const settings = useBotSettingsState();
  const protect = useRpc(mcpProtectRpc);
  const toast = useToast();
  const t = useT();
  const latest = useRef(settings);
  latest.current = settings;
  const waiters = useRef<Set<() => void>>(new Set());

  // 每次 revision/values/status 提交到 React 状态后唤醒正在等待新快照的队列写入。
  useEffect(() => {
    const pending = [...waiters.current];
    waiters.current.clear();
    for (const resolve of pending) resolve();
  }, [
    settings.status,
    settings.status === "ready" ? settings.revision : null,
    settings.status === "ready" ? settings.values : null,
  ]);

  useEffect(
    () => () => {
      const pending = [...waiters.current];
      waiters.current.clear();
      for (const resolve of pending) resolve();
    },
    [],
  );

  const waitForNextSnapshot = (previousRevision: number | string | null | undefined) => {
    const current = latest.current;
    if (current.status === "ready" && current.revision !== previousRevision)
      return Promise.resolve();
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(guard);
        waiters.current.delete(finish);
        resolve();
      };
      // 安全兜底：防止宿主返回相同 revision 或卸载时队列永久挂起。
      const guard = setTimeout(finish, 100);
      waiters.current.add(finish);
    });
  };

  const commit = (mutate: (values: BotSettingsValues) => BotSettingsValues): Promise<boolean> => {
    const fallbackError = t("Couldn't save bots. Try again.");
    const run = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = latest.current;
        if (current.status !== "ready") return false;
        const previousRevision = current.revision;
        let next = mutate(current.values);
        const library = next.library;
        if (library && library.mcpServers !== current.values.library?.mcpServers) {
          const known = new Set(current.values.library?.mcpServers.map((server) => server.config));
          const changed = library.mcpServers.filter((server) => !known.has(server.config));
          if (changed.length) {
            const configs = await protect(changed.map((server) => server.config));
            if (configs.length !== changed.length) throw new Error(fallbackError);
            const protectedServers = new Map(
              changed.map((server, i) => [server, { ...server, config: configs[i]! }]),
            );
            const mcpServers = library.mcpServers.map(
              (server) => protectedServers.get(server) ?? server,
            );
            next = { ...next, library: { ...library, mcpServers } };
          }
        }
        if (await current.save(next, previousRevision)) {
          await waitForNextSnapshot(previousRevision);
          return true;
        }
        await current.reload();
        await waitForNextSnapshot(previousRevision);
      }
      toast.error(latest.current.saveError ?? fallbackError);
      return false;
    };
    return enqueueBotSettingsWrite(run).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : fallbackError);
      return false;
    });
  };

  return { settings, latest, commit };
}
