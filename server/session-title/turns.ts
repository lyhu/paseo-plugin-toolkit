import type { PaseoApi } from "@getpaseo/client";
import { readConversation } from "./history";

/** 仅可见行请求轮次统计；限制并发读取，并支持通过共享 AbortSignal 随插件卸载取消。 */
export function createSessionTurnCounter(options: { signal?: AbortSignal } = {}) {
  let active = 0;
  const waiting: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
  const sharedSignal = options.signal;

  return async (paseo: PaseoApi, agentId: string, workspaceId: string) => {
    if (sharedSignal?.aborted) return { count: null };
    if (active < 2) {
      active++;
    } else {
      try {
        await new Promise<void>((resolve, reject) => {
          const entry = { resolve, reject };
          const onAbort = () => {
            const index = waiting.indexOf(entry);
            if (index !== -1) waiting.splice(index, 1);
            reject(sharedSignal?.reason ?? new Error("canceled"));
          };
          waiting.push(entry);
          sharedSignal?.addEventListener("abort", onAbort, { once: true });
        });
      } catch {
        return { count: null };
      }
    }
    try {
      if (sharedSignal?.aborted) return { count: null };
      const ref = paseo.agents.ref(agentId);
      const snapshot = await ref.refresh();
      if (
        sharedSignal?.aborted ||
        !snapshot ||
        snapshot.agent.workspaceId !== workspaceId ||
        snapshot.agent.internal
      )
        return { count: null };
      const history = await readConversation(
        ref.timeline,
        sharedSignal ?? new AbortController().signal,
      );
      return { count: history.messages.filter((message) => message.role === "user").length };
    } catch {
      return { count: null };
    } finally {
      const next = waiting.shift();
      if (next && !sharedSignal?.aborted) {
        next.resolve();
      } else {
        active--;
        while (sharedSignal?.aborted && waiting.length > 0) {
          waiting.shift()!.reject(sharedSignal.reason ?? new Error("canceled"));
        }
      }
    }
  };
}
