import type { PaseoAgentTimelineHandle } from "../paseo-types";
import { walkTimelineBackwards } from "../paseo/timeline";
import type { PredictionHistoryMessage } from "./model";

const MAX_MESSAGES = 24;
const MAX_CHARS = 24_000;
const MAX_MESSAGE_CHARS = 8_000;
const MAX_PAGES = 8;

function clip(text: string): string {
  if (text.length <= MAX_MESSAGE_CHARS) return text;
  return `${text.slice(0, MAX_MESSAGE_CHARS)}\n…（内容过长已截断）`;
}

/**
 * 只读取当前 Agent 线程的 user/assistant 文本，作为输入框预测的上下文。
 * 不读取其他线程、工作台记忆、附件或外部应用；工具调用和推理内容不进入提示词。
 */
export async function readPredictionHistory(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
  signal: AbortSignal,
): Promise<PredictionHistoryMessage[]> {
  const collected: Array<{ seq: number; role: "user" | "assistant"; text: string }> = [];
  let chars = 0;
  await walkTimelineBackwards(
    timeline,
    {
      signal,
      limit: 100,
      projection: "canonical",
      freezeTail: true,
      maxPages: MAX_PAGES,
    },
    (page) => {
      // 页内条目按 seq 升序返回（startCursor 指向最早一条），这里必须从最新往回读：
      // 预算在页内就可能用完，正序遍历会留下最旧的消息而丢掉刚结束的那一轮。
      const newestFirst = [...page.entries].sort((a, b) => b.seqStart - a.seqStart);
      for (const entry of newestFirst) {
        const item = entry.item;
        if (item.type !== "user_message" && item.type !== "assistant_message") continue;
        const text = item.text.trim();
        if (!text) continue;
        const clipped = clip(text);
        collected.push({
          seq: entry.seqStart,
          role: item.type === "user_message" ? "user" : "assistant",
          text: clipped,
        });
        chars += clipped.length;
        if (collected.length >= MAX_MESSAGES || chars >= MAX_CHARS) return false;
      }
    },
  );
  collected.sort((a, b) => a.seq - b.seq);
  const selected: PredictionHistoryMessage[] = [];
  let total = 0;
  for (let index = collected.length - 1; index >= 0; index -= 1) {
    const message = collected[index]!;
    if (selected.length >= MAX_MESSAGES) break;
    if (selected.length > 0 && total + message.text.length > MAX_CHARS) break;
    selected.push({ role: message.role, text: message.text });
    total += message.text.length;
  }
  return selected.reverse();
}
