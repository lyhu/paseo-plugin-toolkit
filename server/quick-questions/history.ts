import type { PaseoAgentTimelineHandle } from "@getpaseo/client";
import { LocalizedError } from "../../shared/chat-view/i18n";
import { TimelineWalkError, walkTimelineBackwards } from "../paseo/timeline";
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
    /** 全局已选问题中最旧的时间；更早的提问不可能入选，读到这里就可以停止。 */
    floor?: string;
  } = {},
): Promise<HistoryQuestion[]> {
  const limit = options.limit ?? Infinity;
  const floor = options.floor ? Date.parse(options.floor) : -Infinity;
  const selected: HistoryQuestion[] = [];
  const unresolved = new Set<HistoryQuestion>();
  const identities = new Set<string>();
  let count = 0;
  try {
    await walkTimelineBackwards(timeline, { signal, limit: 100, freezeTail: false }, (page) => {
      const seen = new Set<number>();
      let oldest = Infinity;
      for (const entry of [...page.entries].sort((a, b) => b.seqStart - a.seqStart)) {
        const item = entry.item;
        if (item.type === "assistant_message") {
          const context = item.text.slice(-1500);
          for (const question of unresolved) question.context = context;
          unresolved.clear();
          continue;
        }
        if (item.type !== "user_message" || !item.text.trim() || seen.has(entry.seqStart)) continue;
        seen.add(entry.seqStart);
        count++;
        const time = Date.parse(entry.timestamp);
        if (time < oldest) oldest = time;
        // 早于全局下限的提问排不进全局 Top-N，不必保留。
        if (time < floor) continue;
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
      // 时间线按 seq 追加，更早的页只会更旧：已选问题都拿到上文后，若本页最旧的提问
      // 已早于全局下限，或本会话 Top-N 已满且更旧于其中最旧的一条，就停止翻页。
      if (unresolved.size === 0 && oldest !== Infinity) {
        if (oldest < floor) return false;
        const worst = selected.length >= limit ? selected[selected.length - 1] : undefined;
        if (worst && oldest < Date.parse(worst.timestamp)) return false;
      }
    });
  } catch (error) {
    if (error instanceof TimelineWalkError) {
      if (error.code === "canceled") throw new LocalizedError("quickQuestions.error.canceled");
      if (error.code === "noProgress")
        throw new LocalizedError("quickQuestions.error.historyNoProgress");
      if (error.code === "incomplete")
        throw new LocalizedError("quickQuestions.error.historyIncomplete");
      throw error.cause ?? error;
    }
    throw error;
  }
  options.onRead?.(count);
  return selected.sort((a, b) => a.sequence - b.sequence);
}
