import type { HistoryMessage } from "./history";

const CONTEXT_LIMIT = 10000;

// Retain the original goal, recent refinements and an evenly spaced view of the middle.
function sample(messages: HistoryMessage[]): HistoryMessage[] {
  if (messages.length <= 16) return messages;
  const indices = new Set([0, 1]);
  for (let index = messages.length - 8; index < messages.length; index++) indices.add(index);
  for (let index = 0; index < 6; index++)
    indices.add(2 + Math.floor((index * (messages.length - 11)) / 5));
  return [...indices].sort((a, b) => a - b).map((index) => messages[index]!);
}

function excerpt(text: string, limit: number): string {
  if (limit <= 0) return "";
  if (text.length <= limit) return text;
  const marker = "\n[…省略中间内容…]\n";
  if (limit <= marker.length) return text.slice(0, limit);
  const budget = limit - marker.length;
  const head = Math.ceil(budget * 0.65);
  const tail = budget - head;
  return tail > 0 ? text.slice(0, head) + marker + text.slice(-tail) : text.slice(0, head) + marker;
}

/** Bounded evidence for naming, not a full archival summary. Never mutates the history. */
export function titleContext(messages: HistoryMessage[], reserve = 0) {
  const users = messages.filter((message) => message.role === "user");
  const full = messages.map(({ role, text, seq }) => ({ role, text, seq }));
  const messagesBySeq = new Map(messages.map((message) => [message.seq, message]));
  const build = (selected: typeof full, mode: "full" | "user-focused") => ({
    mode,
    totalMessages: messages.length,
    totalUserMessages: users.length,
    omittedMessages: messages.length - selected.length,
    truncatedMessages: selected.filter(
      (message) => message.text !== messagesBySeq.get(message.seq)?.text,
    ).length,
    messages: selected,
  });
  const fullContext = build(full, "full");
  if (users.length <= 20 && JSON.stringify(fullContext).length <= CONTEXT_LIMIT - reserve)
    return fullContext;

  const assistants = messages.filter((message) => message.role === "assistant");
  const selected = users.length
    ? [...sample(users), ...assistants.slice(-2)].sort((a, b) => a.seq - b.seq)
    : sample(assistants);
  let pool = [...selected];
  let limit = 600;
  let context;
  for (;;) {
    context = build(
      pool.map(({ role, text, seq }) => ({
        role,
        seq,
        text: excerpt(text, role === "user" ? limit : Math.min(limit, 400)),
      })),
      "user-focused",
    );
    // Budget the serialized evidence too: quotes, newlines and control characters expand in JSON.
    if (JSON.stringify(context).length <= CONTEXT_LIMIT - reserve) break;
    if (limit > 16) {
      limit = Math.max(16, Math.floor(limit / 2));
    } else if (pool.length > 1) {
      // 消息条数过多且单条已很短时，保留首尾并逐步裁剪中间消息以确保循环收敛。
      const keep = Math.max(1, Math.floor(pool.length / 2));
      const headCount = Math.ceil(keep / 2);
      const tailCount = keep - headCount;
      pool =
        tailCount > 0
          ? [...pool.slice(0, headCount), ...pool.slice(-tailCount)]
          : pool.slice(0, headCount);
    } else if (limit > 0) {
      limit = Math.floor(limit / 2);
    } else {
      break;
    }
  }
  return context;
}
