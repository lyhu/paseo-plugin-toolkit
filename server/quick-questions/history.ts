import type { PaseoAgentTimelineHandle } from "../platform/paseo/types";
import { LocalizedError } from "../../shared/core/i18n-core";
import { TimelineWalkError, walkTimelineBackwards } from "../platform/paseo/timeline";
import type { Evidence } from "./model";

export interface HistoryQuestion extends Evidence {
  timestamp: string;
  sequence: number;
}

function compareQuestions(a: HistoryQuestion, b: HistoryQuestion) {
  return (
    Date.parse(b.timestamp) - Date.parse(a.timestamp) ||
    b.sequence - a.sequence ||
    a.id.localeCompare(b.id)
  );
}
export function recentQuestions(questions: HistoryQuestion[], limit: number): HistoryQuestion[] {
  return [...questions].sort(compareQuestions).slice(0, limit);
}

/** Walk backwards without retaining pages; only selected questions wait for their prior context. */
export async function readHistory(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
  agentId: string,
  signal: AbortSignal,
  options: {
    limit?: number;
    onRead?: (count: number) => void;
    /** 全局已选问题中最旧的时间；早于它的提问不可能入选。 */
    floor?: string;
    /** 单会话最大翻页数，防止异常时间线无限扫描。 */
    maxPages?: number;
  } = {},
): Promise<HistoryQuestion[]> {
  const limit = options.limit ?? Infinity;
  const floor = options.floor ? Date.parse(options.floor) : -Infinity;
  const hasFloor = Number.isFinite(floor);
  const maxPages = options.maxPages ?? 2000;
  const selected: HistoryQuestion[] = [];
  const unresolved = new Set<HistoryQuestion>();
  const identities = new Set<string>();
  let count = 0;
  let pages = 0;
  let belowFloorPages = 0;
  try {
    const result = await walkTimelineBackwards(
      timeline,
      { signal, limit: 100, freezeTail: false, maxPages },
      (page) => {
        pages += 1;
        const seen = new Set<number>();
        let sawBelowFloor = false;
        let sawAboveFloor = false;
        for (const entry of [...page.entries].sort((a, b) => b.seqStart - a.seqStart)) {
          const item = entry.item;
          if (item.type === "assistant_message") {
            const context = item.text.slice(-1500);
            for (const question of unresolved) question.context = context;
            unresolved.clear();
            continue;
          }
          if (item.type !== "user_message" || !item.text.trim() || seen.has(entry.seqStart))
            continue;
          seen.add(entry.seqStart);
          count++;
          // 早于全局下限的提问排不进全局 Top-N，不必保留并触发倒序翻页剪枝。
          if (hasFloor && Date.parse(entry.timestamp) < floor) {
            sawBelowFloor = true;
            continue;
          }
          sawAboveFloor = true;
          const id = `${agentId}:${entry.seqStart}`;
          if (identities.has(id)) continue;
          const question: HistoryQuestion = {
            id,
            timestamp: entry.timestamp,
            sequence: entry.seqStart,
            text: item.text,
            context: "",
            frequency: 1,
            sources: [{ agentId, question: item.text.slice(0, 8000) }],
          };
          let lo = 0,
            hi = selected.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (compareQuestions(selected[mid]!, question) <= 0) lo = mid + 1;
            else hi = mid;
          }
          if (lo >= limit) continue;
          selected.splice(lo, 0, question);
          identities.add(id);
          unresolved.add(question);
          if (selected.length > limit) {
            const removed = selected.pop()!;
            identities.delete(removed.id);
            unresolved.delete(removed);
          }
        }
        // 已触及全局时间下限：若待补齐前置上下文已清空，或已多翻 1 页宽限，则立即中止更旧分页。
        if (hasFloor && (sawBelowFloor || (belowFloorPages > 0 && !sawAboveFloor))) {
          belowFloorPages += 1;
          if (unresolved.size === 0 || belowFloorPages >= 2) return false;
        }
      },
    );
    if (pages >= maxPages && result.hasOlder)
      throw new TimelineWalkError("incomplete", "history page limit reached");
  } catch (error) {
    if (error instanceof TimelineWalkError) {
      if (error.code === "canceled") throw new LocalizedError("quickQuestions.error.canceled");
      if (error.code === "noProgress")
        throw new LocalizedError("quickQuestions.error.historyNoProgress");
      if (error.code === "incomplete")
        throw new LocalizedError("quickQuestions.error.historyIncomplete");
      throw new LocalizedError("quickQuestions.error.historyRead");
    }
    throw error;
  }
  options.onRead?.(count);
  return selected.sort((a, b) => a.sequence - b.sequence);
}
