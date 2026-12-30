import type { PaseoAgentTimelineHandle } from "../platform/paseo/types";
import { walkTimelineBackwards } from "../platform/paseo/timeline";
import type { PredictionHistoryMessage } from "./model";

const MAX_MESSAGES = 24;
const MAX_CHARS = 24_000;
const MAX_MESSAGE_CHARS = 8_000;
/** 超长消息保留的开头长度；其余预算留给结尾——助手回复的结论与「下一步」通常在末尾。 */
const CLIP_HEAD_CHARS = 2_000;
const CLIP_MARKER = "\n…（中间内容过长已省略）…\n";
const MAX_PAGES = 8;

/** 超长消息保留开头与结尾，总长不超过 {@link MAX_MESSAGE_CHARS}。 */
export function clipMessage(text: string): string {
  if (text.length <= MAX_MESSAGE_CHARS) return text;
  const tail = MAX_MESSAGE_CHARS - CLIP_HEAD_CHARS - CLIP_MARKER.length;
  return `${text.slice(0, CLIP_HEAD_CHARS)}${CLIP_MARKER}${text.slice(text.length - tail)}`;
}

/**
 * 读取某一轮的用户消息（用于统计接受预测后实际发送的内容）。只读尾部一整轮；
 * 该轮不是最新一轮、没有用户消息或条目不带轮次标识时返回 null。
 */
export async function readTurnUserMessage(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
  turnId: string,
): Promise<string | null> {
  const page = await timeline.refetch({
    direction: "tail",
    projection: "canonical",
    limit: 1,
    wholeTurns: true,
  });
  for (const entry of page.entries) {
    if (entry.turnId === turnId && entry.item.type === "user_message") return entry.item.text;
  }
  return null;
}

/** 读取时间线尾部最新一轮的轮次标识（主动预判用）；没有带轮次标识的条目时返回 null。 */
export async function readLatestTurnId(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
): Promise<string | null> {
  const page = await timeline.refetch({
    direction: "tail",
    projection: "canonical",
    limit: 1,
    wholeTurns: true,
  });
  const newestFirst = [...page.entries].sort((a, b) => b.seqStart - a.seqStart);
  return newestFirst.find((entry) => entry.turnId)?.turnId ?? null;
}

/**
 * 只读取当前 Agent 线程的 user/assistant 文本，作为输入框预测的上下文。
 * 不读取其他线程、工作台记忆、附件或外部应用；工具调用和推理内容不进入提示词。
 *
 * 传入 `turnId` 时校验新鲜度：尾页中最新一条带轮次标识的条目必须属于该轮，否则说明
 * 读取前已开始新一轮（钩子到达顺序不保证），返回空数组放弃本次预测。
 */
export async function readPredictionHistory(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
  signal: AbortSignal,
  options: { turnId?: string } = {},
): Promise<PredictionHistoryMessage[]> {
  const collected: Array<{
    seq: number;
    role: "user" | "assistant";
    text: string;
  }> = [];
  let chars = 0;
  let stale = false;
  let firstPage = true;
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
      if (firstPage) {
        firstPage = false;
        const latestTurn = newestFirst.find((entry) => entry.turnId)?.turnId;
        if (options.turnId && latestTurn && latestTurn !== options.turnId) {
          stale = true;
          return false;
        }
      }
      for (const entry of newestFirst) {
        const item = entry.item;
        if (item.type !== "user_message" && item.type !== "assistant_message") continue;
        const text = item.text.trim();
        if (!text) continue;
        const clipped = clipMessage(text);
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
  if (stale) return [];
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
