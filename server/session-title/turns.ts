import type { PaseoAgentTimelineHandle, PaseoApi } from "@getpaseo/client";
import { walkTimelineBackwards } from "../paseo/timeline";

/** 每个会话只缓存 3 个数字；上限防止长期运行时无界增长。 */
const MAX_CACHED_COUNTS = 2000;
interface CachedCount {
  epoch: string;
  through: number;
  count: number;
}

/**
 * 统计用户消息条数（与 readConversation 口径一致：非空文本、按 seq 去重）。
 * 有同 epoch 的缓存时只倒序读到上次的 through 为止，不再遍历完整时间线，
 * 也不保留任何消息文本。
 */
export async function countUserTurns(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
  signal: AbortSignal,
  cached?: CachedCount,
): Promise<CachedCount> {
  let base = cached;
  let reachedBase = false;
  let added = 0;
  const seen = new Set<number>();
  const result = await walkTimelineBackwards(
    timeline,
    { signal, limit: 100, projection: "canonical", freezeTail: true },
    (page) => {
      if (base && page.epoch !== base.epoch) base = undefined;
      for (const entry of page.entries) {
        if (base && entry.seqStart <= base.through) {
          reachedBase = true;
          continue;
        }
        const item = entry.item;
        if (item.type !== "user_message" || !item.text.trim() || seen.has(entry.seqStart))
          continue;
        seen.add(entry.seqStart);
        added++;
      }
      if (base && reachedBase) return false;
    },
  );
  const count = (base && reachedBase ? base.count : 0) + added;
  return { epoch: result.epoch, through: result.through, count };
}

/** 仅可见行请求轮次统计；限制并发读取，并支持通过共享 AbortSignal 随插件卸载取消。 */
export function createSessionTurnCounter(options: { signal?: AbortSignal } = {}) {
  let active = 0;
  const waiting: Array<{ resolve: () => void; reject: (error: unknown) => void }> = [];
  const sharedSignal = options.signal;
  const counts = new Map<string, CachedCount>();
  const remember = (agentId: string, value: CachedCount) => {
    counts.delete(agentId);
    // through=-1 表示未拿到稳定上界，不能用于增量。
    if (value.through < 0) return;
    counts.set(agentId, value);
    while (counts.size > MAX_CACHED_COUNTS) {
      const oldest = counts.keys().next().value;
      if (oldest === undefined) break;
      counts.delete(oldest);
    }
  };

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
      const counted = await countUserTurns(
        ref.timeline,
        sharedSignal ?? new AbortController().signal,
        counts.get(agentId),
      );
      remember(agentId, counted);
      return { count: counted.count };
    } catch {
      counts.delete(agentId);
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
