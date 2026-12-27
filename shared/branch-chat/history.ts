import {
  BRANCH_MESSAGE_KIND,
  BRANCH_PLUGIN_ID,
  branchMessageDataSchema,
  type BranchRole,
} from "./timeline";

/** 继承到分支会话的一条消息。 */
export interface BranchMessage {
  role: BranchRole;
  text: string;
}

/** 时间线条目的最小结构：只读取分支需要的字段，兼容 canonical / projected 两种投影。 */
export interface BranchSourceEntry {
  seqStart: number;
  item: {
    type: string;
    text?: unknown;
    pluginId?: unknown;
    kind?: unknown;
    data?: unknown;
  };
}

/** 平铺显示的继承消息上限：超出时只显示最近的消息，更早部分以提示代替。 */
export const MAX_DISPLAY_MESSAGES = 200;
/**
 * 单条消息序列化后的字节预算。Paseo 限制插件时间线条目 data 不超过 64 KiB，
 * 预留其余字段与 JSON 转义的余量。
 */
export const MAX_DISPLAY_MESSAGE_BYTES = 56 * 1024;
/** 写入模型上下文的历史字符预算，与 Paseo 原生分叉保持一致。 */
export const MAX_CONTEXT_CHARS = 100_000;
const MAX_METADATA_CHARS = 1_000;
const CONTEXT_OMITTED = "[Earlier chat history omitted]\n";
const MESSAGE_TRUNCATED = "\n[Message truncated]\n";

/**
 * 从来源会话的时间线提取用户与助手消息，按 seq 排序。
 * 来源本身是分支会话时，一并展开其继承的消息，保证多级分支的历史完整。
 */
export function collectBranchMessages(entries: readonly BranchSourceEntry[]): BranchMessage[] {
  const seen = new Set<string>();
  const collected: Array<BranchMessage & { seq: number }> = [];
  for (const entry of entries) {
    const message = toBranchMessage(entry.item);
    if (!message) continue;
    const identity = `${entry.seqStart}:${message.role}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    collected.push({ ...message, seq: entry.seqStart });
  }
  collected.sort((a, b) => a.seq - b.seq);
  return collected.map(({ role, text }) => ({ role, text }));
}

function toBranchMessage(item: BranchSourceEntry["item"]): BranchMessage | null {
  if (item.type === "user_message" || item.type === "assistant_message") {
    if (typeof item.text !== "string" || !item.text.trim()) return null;
    return { role: item.type === "user_message" ? "user" : "assistant", text: item.text };
  }
  if (item.type === "plugin" && item.pluginId === BRANCH_PLUGIN_ID) {
    if (item.kind !== BRANCH_MESSAGE_KIND) return null;
    const parsed = branchMessageDataSchema.safeParse(item.data);
    if (!parsed.success || !parsed.data.text.trim()) return null;
    return { role: parsed.data.role, text: parsed.data.text };
  }
  return null;
}

const encoder = new TextEncoder();

function serializedBytes(text: string): number {
  return encoder.encode(JSON.stringify(text)).length;
}

/** 按序列化字节预算截取消息开头，避免超过插件时间线条目的数据上限。 */
export function fitDisplayText(
  text: string,
  maxBytes = MAX_DISPLAY_MESSAGE_BYTES,
): { text: string; truncated: boolean } {
  if (serializedBytes(text) <= maxBytes) return { text, truncated: false };
  // 不在代理对中间截断：孤立的高位代理既无法显示，又会被 JSON 转义成 6 字节，
  // 先退回到代理对之前再计算，保证二分查找的判定单调。
  const safeEnd = (end: number) => {
    const last = text.charCodeAt(end - 1);
    return end > 0 && last >= 0xd800 && last <= 0xdbff ? end - 1 : end;
  };
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (serializedBytes(text.slice(0, safeEnd(mid))) <= maxBytes) low = mid;
    else high = mid - 1;
  }
  return { text: text.slice(0, safeEnd(low)), truncated: true };
}

/** 选取平铺显示的消息：只保留最近 `limit` 条，返回被省略的更早条数。 */
export function selectDisplayMessages(
  messages: readonly BranchMessage[],
  limit = MAX_DISPLAY_MESSAGES,
): { shown: BranchMessage[]; omitted: number } {
  const omitted = Math.max(0, messages.length - limit);
  return { shown: messages.slice(omitted), omitted };
}

function trimMetadata(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, MAX_METADATA_CHARS) : null;
}

function formatEntry(message: BranchMessage): string {
  return `[${message.role === "user" ? "User" : "Assistant"}] ${message.text}`;
}

/** 在预算内优先保留最近的消息；单条超长时保留首尾，与原生分叉的裁剪方式一致。 */
function fitEntries(entries: readonly string[], budget: number): string {
  const length = entries.reduce((total, entry) => total + entry.length + 1, -1);
  if (length <= budget) return entries.join("\n");
  const selected: string[] = [];
  let remaining = budget - CONTEXT_OMITTED.length;
  for (let index = entries.length - 1; index >= 0; index--) {
    const text = entries[index]!;
    const size = text.length + (selected.length > 0 ? 1 : 0);
    if (size > remaining) {
      if (selected.length === 0) {
        const available = Math.max(0, remaining - MESSAGE_TRUNCATED.length);
        const head = Math.ceil(available / 2);
        selected.push(
          text.slice(0, head) + MESSAGE_TRUNCATED + text.slice(text.length - (available - head)),
        );
      }
      break;
    }
    selected.push(text);
    remaining -= size;
  }
  return CONTEXT_OMITTED + selected.reverse().join("\n");
}

/**
 * 构造写入分支会话系统提示的历史上下文。格式沿用 Paseo 原生分叉的
 * `<chat-history-summary>`，让模型以同样方式理解继承的对话。
 */
export function buildBranchContext(input: {
  messages: readonly BranchMessage[];
  sourceTitle?: string | null;
  cwd?: string | null;
  maxChars?: number;
}): string {
  const preface =
    "This conversation was branched from an earlier Paseo conversation. The user can already see the chat history below as earlier turns of this conversation. Treat it as prior context and continue from where it left off; do not repeat or summarize it unless asked.";
  const header = ["Chat history from a previous Paseo agent."];
  const title = trimMetadata(input.sourceTitle);
  const cwd = trimMetadata(input.cwd);
  if (title) header.push(`Source agent: ${title}`);
  if (cwd) header.push(`Source directory: ${cwd}`);
  const wrap = (body: string) =>
    `${preface}\n\n<chat-history-summary>\n${header.join("\n")}\n\n${body}\n</chat-history-summary>`;
  const budget = (input.maxChars ?? MAX_CONTEXT_CHARS) - wrap("").length;
  const entries = input.messages.map(formatEntry);
  const body = entries.length > 0 ? fitEntries(entries, budget) : "No chat history to display.";
  return wrap(body);
}
