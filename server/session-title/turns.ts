import type { PaseoAgentTimelineHandle, PaseoApi } from "../platform/paseo/types";
import { walkTimelineBackwards } from "../platform/paseo/timeline";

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
        if (item.type !== "user_message" || !item.text.trim() || seen.has(entry.seqStart)) continue;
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
  const waiting: Array<() => void> = [];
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

  async function read(paseo: PaseoApi, agentId: string, workspaceId: string) {
    try {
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
    }
  }

  type Result = { count: number | null };
  const pending = new Set<(value: Result) => void>();
  // 宿主读取无取消参数，卸载时立即结束调用方等待，丢弃所有迟到结果。
  function cancelAll() {
    waiting.length = 0;
    for (const resolve of pending) resolve({ count: null });
    pending.clear();
  }

  return (paseo: PaseoApi, agentId: string, workspaceId: string) =>
    new Promise<Result>((resolve) => {
      if (sharedSignal?.aborted) return resolve({ count: null });
      if (!pending.size) sharedSignal?.addEventListener("abort", cancelAll, { once: true });
      pending.add(resolve);
      const start = () => {
        active++;
        void read(paseo, agentId, workspaceId).then((result) => {
          active--;
          if (!pending.delete(resolve)) return;
          if (!pending.size) sharedSignal?.removeEventListener("abort", cancelAll);
          resolve(result);
          waiting.shift()?.();
        });
      };
      if (active < 2) start();
      else waiting.push(start);
    });
}
