import type { BranchSourceEntry } from "../../shared/branch-chat/history";
import type { DomReplyAnchor } from "../../shared/branch-chat/contracts";

/**
 * 过渡方案 A2：把网页 DOM 中定位到的 AI 回复（行 id + 可见文本）映射回来源时间线的 seq，
 * 让「Fork对话」只继承到该回复为止的内容。上游提供回复操作接口后整个文件随 A2 一并移除。
 *
 * 匹配顺序：
 * 1. 行 id：Paseo 网页端以 provider 的 messageId 作为助手行 id（同一消息分段时为
 *    `${messageId}:segment:…`），命中多条时取最后一段，即该轮回复的结尾。
 * 2. 文本：provider 未提供 messageId 时，行 id 为前端临时生成，改用可见文本与原始 Markdown
 *    的归一化前缀比对；无法唯一确定时拒绝，避免分错位置。
 */

export const REPLY_ANCHOR_ERRORS = {
  missing: "找不到这条回复，可能已被回退或改写",
  ambiguous: "无法唯一确定这条回复，请改用原生分叉",
} as const;

export type ReplyAnchorEntry = BranchSourceEntry & { item: { messageId?: unknown } };

export type ReplyAnchorResult =
  | { ok: true; throughSeq: number }
  | { ok: false; reason: keyof typeof REPLY_ANCHOR_ERRORS };

/** 归一化前缀至少需要的字符数；更短的回复要求全文一致。 */
const MIN_PREFIX = 40;
const MAX_PREFIX = 200;

function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function commonPrefix(a: string, b: string): number {
  const length = Math.min(a.length, b.length);
  let index = 0;
  while (index < length && a.charCodeAt(index) === b.charCodeAt(index)) index++;
  return index;
}

function isAssistant(entry: ReplyAnchorEntry): boolean {
  return (
    entry.item.type === "assistant_message" &&
    typeof entry.item.text === "string" &&
    entry.item.text.trim().length > 0
  );
}

function matchById(assistants: readonly ReplyAnchorEntry[], rowId: string): number | undefined {
  let through: number | undefined;
  for (const entry of assistants) {
    const id = entry.item.messageId;
    if (typeof id !== "string" || !id) continue;
    if (rowId !== id && !rowId.startsWith(`${id}:segment:`)) continue;
    if (through === undefined || entry.seqStart > through) through = entry.seqStart;
  }
  return through;
}

function matchByText(
  assistants: readonly ReplyAnchorEntry[],
  text: string,
): ReplyAnchorResult | undefined {
  const visible = normalize(text);
  if (!visible) return undefined;
  const prefix = visible.slice(0, MAX_PREFIX);
  const required = Math.min(prefix.length, MIN_PREFIX);
  let best = 0;
  let matches: number[] = [];
  for (const entry of assistants) {
    const source = normalize(entry.item.text as string);
    // 很短的回复前缀区分度不足，要求全文一致。
    const score =
      visible.length < MIN_PREFIX
        ? source === visible
          ? visible.length
          : 0
        : commonPrefix(prefix, source);
    if (score < required || score === 0) continue;
    if (score > best) {
      best = score;
      matches = [entry.seqStart];
    } else if (score === best) matches.push(entry.seqStart);
  }
  if (matches.length === 0) return undefined;
  if (matches.length > 1) return { ok: false, reason: "ambiguous" };
  return { ok: true, throughSeq: matches[0]! };
}

/** 解析 DOM 回复锚点对应的时间线截止 seq（含）。 */
export function resolveDomReplyAnchor(
  entries: readonly ReplyAnchorEntry[],
  anchor: DomReplyAnchor,
): ReplyAnchorResult {
  const assistants = entries.filter(isAssistant);
  const byId = matchById(assistants, anchor.rowId);
  if (byId !== undefined) return { ok: true, throughSeq: byId };
  if (anchor.text) {
    const byText = matchByText(assistants, anchor.text);
    if (byText) return byText;
  }
  return { ok: false, reason: "missing" };
}
