import type { PaseoApi, PaseoAgent } from "./paseo-types";

export type AgentDirectoryPhase = "loading" | "ready" | "error";

export interface Listener {
  upsert(agent: PaseoAgent): void;
  remove(id: string): void;
  /** 逐页展示的消费者在新快照或断连时清空旧数据，只回放本轮确认的记录。 */
  reset?(): void;
  phase?(value: AgentDirectoryPhase): void;
}
const directories = new WeakMap<PaseoApi, ReturnType<typeof createDirectory>>();

const BASE_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30_000;

function createDirectory(paseo: PaseoApi) {
  const listeners = new Set<Listener>();
  const agents = new Map<string, PaseoAgent>();
  let lifetime = new AbortController();
  let generation = 0;
  let currentPhase: AgentDirectoryPhase = "loading";
  let confirmed: Set<string> | undefined;
  let changes: Map<string, PaseoAgent | null> | undefined;
  let activeSubscription: { release(): void } | undefined;
  let subscriptionReleased = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectAttempt = 0;
  let disposed = false;

  const notify = (action: (listener: Listener) => void) => {
    for (const listener of Array.from(listeners)) {
      try {
        action(listener);
      } catch (error) {
        console.error("[Toolkit] Agent directory listener failed", error);
      }
    }
  };
  const clearReconnect = () => {
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  };
  const releaseSubscription = () => {
    if (subscriptionReleased || !activeSubscription) return;
    subscriptionReleased = true;
    const sub = activeSubscription;
    activeSubscription = undefined;
    try {
      sub.release();
    } catch {
      // 忽略底层连接已断开时的重复/异常释放
    }
  };
  const setPhase = (next: AgentDirectoryPhase) => {
    if (disposed || next === currentPhase) return;
    currentPhase = next;
    notify((listener) => listener.phase?.(next));
  };
  const upsert = (agent: PaseoAgent) => {
    confirmed?.add(agent.id);
    agents.set(agent.id, agent);
    notify((listener) => listener.upsert(agent));
  };
  const remove = (id: string) => {
    confirmed?.delete(id);
    agents.delete(id);
    notify((listener) => listener.remove(id));
  };
  const scheduleReconnect = () => {
    if (disposed || !listeners.size || reconnectTimer !== undefined) return;
    const delay = Math.min(MAX_RECONNECT_DELAY_MS, BASE_RECONNECT_DELAY_MS * 2 ** reconnectAttempt);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      if (disposed || !listeners.size) return;
      connect();
    }, delay);
  };
  const failAndReconnect = (attemptController: AbortController) => {
    if (disposed || attemptController !== lifetime) return;
    attemptController.abort();
    generation++;
    changes = undefined;
    releaseSubscription();
    confirmed = undefined;
    notify((listener) => listener.reset?.());
    setPhase("error");
    scheduleReconnect();
  };
  const connect = () => {
    if (disposed || !listeners.size) return;
    clearReconnect();
    releaseSubscription();
    const attemptController = new AbortController();
    lifetime = attemptController;
    subscriptionReleased = false;
    setPhase("loading");
    const filter = { includeBackground: true };
    const listing = paseo.agents.list({
      filter,
      page: { limit: 200 },
      subscribe: {},
      signal: attemptController.signal,
    });
    void listing
      .then(({ subscription }) => {
        if (disposed || attemptController.signal.aborted || attemptController !== lifetime) {
          try {
            subscription.release();
          } catch {
            // 忽略过期订阅释放异常
          }
          return;
        }
        activeSubscription = subscription;
        subscription.subscribe({
          snapshot(snapshot) {
            if (disposed || attemptController.signal.aborted || attemptController !== lifetime)
              return;
            const current = ++generation;
            const overrides = new Map<string, PaseoAgent | null>();
            changes = overrides;
            const seen = new Set<string>();
            confirmed = seen;
            notify((listener) => {
              listener.reset?.();
              if (listener.reset && currentPhase === "ready") listener.phase?.("loading");
            });
            for (const { agent } of snapshot.entries) {
              upsert(agent);
            }
            const remaining = async () => {
              let cursor = snapshot.pageInfo.nextCursor;
              while (
                cursor &&
                !disposed &&
                !attemptController.signal.aborted &&
                current === generation
              ) {
                const page = await paseo.agents.list({
                  filter,
                  page: { limit: 200, cursor },
                  signal: attemptController.signal,
                });
                if (disposed || attemptController.signal.aborted || current !== generation) return;
                for (const { agent } of page.entries) {
                  if (!overrides.has(agent.id)) upsert(agent);
                }
                const next = page.pageInfo.nextCursor;
                if (next === cursor) throw new Error("Agent pagination did not advance");
                cursor = next;
              }
              if (disposed || attemptController.signal.aborted || current !== generation) return;
              for (const id of agents.keys()) if (!seen.has(id)) remove(id);
              changes = undefined;
              confirmed = undefined;
              reconnectAttempt = 0;
              if (currentPhase === "ready") {
                notify((listener) => {
                  if (listener.reset) listener.phase?.("ready");
                });
              } else setPhase("ready");
            };
            void remaining().catch((error) => {
              if (
                !disposed &&
                !attemptController.signal.aborted &&
                attemptController === lifetime
              ) {
                console.error("[Toolkit] Agent directory failed", error);
                failAndReconnect(attemptController);
              }
            });
          },
          update(message) {
            if (disposed || attemptController.signal.aborted || attemptController !== lifetime)
              return;
            if (message.type !== "agent_update") return;
            if (message.payload.kind === "upsert") {
              changes?.set(message.payload.agent.id, message.payload.agent);
              upsert(message.payload.agent);
            } else {
              changes?.set(message.payload.agentId, null);
              remove(message.payload.agentId);
            }
          },
          error(error) {
            if (!disposed && !attemptController.signal.aborted && attemptController === lifetime) {
              console.error("[Toolkit] Agent observation failed", error);
              failAndReconnect(attemptController);
            }
          },
        });
      })
      .catch((error) => {
        if (!disposed && !attemptController.signal.aborted && attemptController === lifetime) {
          console.error("[Toolkit] Agent directory failed", error);
          failAndReconnect(attemptController);
        }
      });
  };
  const api = {
    subscribe(listener: Listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        connect();
      } else if (currentPhase === "error") {
        // 错误态下新订阅者加入时立即重置退避重连，避免长时间停留在失败状态
        reconnectAttempt = 0;
        connect();
      }
      try {
        listener.phase?.(listener.reset && confirmed ? "loading" : currentPhase);
        for (const agent of agents.values()) {
          if (listener.reset && !(confirmed ? confirmed.has(agent.id) : currentPhase === "ready"))
            continue;
          listener.upsert(agent);
        }
      } catch (error) {
        console.error("[Toolkit] Agent directory listener failed", error);
      }
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        listeners.delete(listener);
        if (listeners.size) return;
        disposed = true;
        clearReconnect();
        lifetime.abort();
        generation++;
        agents.clear();
        changes?.clear();
        releaseSubscription();
        if (directories.get(paseo) === api) directories.delete(paseo);
      };
    },
  };
  return api;
}

/** One owned directory per host connection, shared by the actual entry-point consumers. */
export function observeAgents(paseo: PaseoApi, listener: Listener) {
  let directory = directories.get(paseo);
  if (!directory) {
    directory = createDirectory(paseo);
    directories.set(paseo, directory);
  }
  return directory.subscribe(listener);
}
