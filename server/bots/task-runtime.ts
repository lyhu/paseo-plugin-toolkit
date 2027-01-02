import type { BotsHost } from "./host";
import type { PaseoApi } from "../platform/paseo/types";
import { taskStore, tasksEnabled } from "./tasks";

// Fallback settlement: when a dispatched worker chat ends without calling
// report_done, the task must not sit in "dispatched" forever. The runtime
// watches agent updates and closes the matching attempt as reported:false.
// settleFromAgent is idempotent, so repeated updates (or a report racing the
// update) cannot settle the same attempt twice.

interface AgentUpdateLike {
  kind?: string;
  agent?: {
    id?: string;
    status?: string;
    lastError?: string | null;
    archivedAt?: string | null;
  };
}

type Terminal = "succeeded" | "failed" | "abandoned";

function terminalState(agent: NonNullable<AgentUpdateLike["agent"]>): Terminal | null {
  if (agent.archivedAt) return "abandoned";
  if (agent.status === "idle") return "succeeded";
  if (agent.status === "error") return "failed";
  return null;
}

async function settleFromUpdate(
  update: AgentUpdateLike,
  activeAgents: Set<string> | null,
  syncActiveAgents: (agents: Set<string>) => void,
): Promise<void> {
  if (update.kind !== "upsert" || !update.agent?.id) return;
  const state = terminalState(update.agent);
  if (!state) return;
  const agentId = update.agent.id;
  // 内存索引已知无该 agentId 对应的在途任务时直接 O(1) 跳过，避免宿主任意普通会话更新触发读盘。
  if (activeAgents !== null && !activeAgents.has(agentId)) return;
  const tasks = await taskStore().list({ statuses: ["dispatched"] });
  const nextActive = new Set<string>();
  for (const task of tasks) {
    const dispatchId = task.activeDispatchId;
    if (!dispatchId) continue;
    const attempt = task.attempts.find((candidate) => candidate.dispatchId === dispatchId);
    if (attempt?.agentId) nextActive.add(attempt.agentId);
  }
  syncActiveAgents(nextActive);
  if (!nextActive.has(agentId)) return;
  for (const task of tasks) {
    const dispatchId = task.activeDispatchId;
    if (!dispatchId) continue;
    const attempt = task.attempts.find((candidate) => candidate.dispatchId === dispatchId);
    if (!attempt || attempt.agentId !== agentId) continue;
    const summary =
      state === "succeeded"
        ? "The worker chat finished without a report; the attempt was settled from the agent state."
        : (update.agent.lastError?.slice(0, 4000) ??
          `The worker chat ended as ${update.agent.status ?? "archived"} without a report.`);
    await taskStore().settleFromAgent({
      dispatchId,
      state,
      summary,
      error: update.agent.lastError ?? undefined,
    });
  }
}

/**
 * Starts the fallback watcher. Returns a stop function. Called by the plugin
 * once the host exists; never at module load.
 */
export function startTaskRuntime(host: BotsHost): () => void {
  if (!tasksEnabled()) return () => {};
  let stopped = false;
  let unsubscribe = (): void => {};
  let activeAgents: Set<string> | null = null;
  let activeStore = taskStore();
  let unsubscribeStore = activeStore.subscribe(() => {
    activeAgents = null;
  });
  const ensureStoreSubscription = () => {
    const current = taskStore();
    if (current !== activeStore) {
      unsubscribeStore();
      activeStore = current;
      activeAgents = null;
      unsubscribeStore = activeStore.subscribe(() => {
        activeAgents = null;
      });
    }
  };
  const handler = (update: AgentUpdateLike): Promise<void> => {
    if (stopped) return Promise.resolve();
    ensureStoreSubscription();
    return settleFromUpdate(update, activeAgents, (next) => {
      activeAgents = next;
    }).catch(() => {
      // A transient store or agent error must not stop the watcher; the next
      // update, or a real report, settles the task.
    });
  };
  const subscribe = (paseo: PaseoApi): void => {
    if (stopped || !paseo?.agents?.subscribe) return;
    unsubscribe();
    unsubscribe = paseo.agents.subscribe(handler);
  };
  const stopAttach = host.onAttach(subscribe);
  return () => {
    stopped = true;
    unsubscribe();
    unsubscribeStore();
    stopAttach();
  };
}
