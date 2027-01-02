// A bot's daily log and recent-work brief, after OpenMausBot's memory/log and
// recent-work.ts. The app writes one line per finished turn to
// memory/log/YYYY-MM-DD.md; the newest line from each chat of the last two days
// goes into the next chat's prompt.

import type { Translate } from "./translate";

const REPLY_MAX = 240;
const TITLE_MAX = 60;
const MAX_TOOLS = 6;
const BRIEF_HOURS = 48;
const BRIEF_LINES = 10;
const BRIEF_CHARS = 1_400;
const BRIEF_QUOTE_MAX = 160;

const graphemes =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/**
 * 截到最多 `max` 个 UTF-16 码元，但不切断字素簇（emoji 组合、国旗、带变音符的字母），
 * 避免标题、日志与通知里出现半个表情或 `�`。无 Intl.Segmenter 时至少不切断代理对。
 */
export function cutText(text: string, max: number): string {
  if (!(max > 0)) return "";
  if (!Number.isFinite(max) || text.length <= max) return text;
  if (graphemes) {
    let end = 0;
    for (const { index, segment } of graphemes.segment(text)) {
      if (index + segment.length > max) break;
      end = index + segment.length;
    }
    return text.slice(0, end);
  }
  const code = text.charCodeAt(max - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max);
}

/** One line of whitespace-collapsed text, cut to `max` characters. */
export function foldText(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${cutText(line, max - 1).trimEnd()}…` : line;
}

// 中日韩界面里的凭据标签（参考 Orca bot-text-scan 的规则与反例）。只在标签后紧跟分隔符，
// 或「是 / 为 / は」后接含数字的 ASCII 值时才遮蔽，避免误伤「密码是必填项」「修改密码：增加确认框」这类正文。
const CJK_SECRET_LABEL = String.raw`(?:API\s?(?:密钥|密鑰|キー|키)|访问令牌|訪問令牌|密[码碼钥鑰]|秘[钥鑰]|金[钥鑰]|私[钥鑰]|口令|令牌|パスワード|パスフレーズ|トークン|비밀번호|암호|토큰)`;
const CJK_LABEL_END = String.raw`[\s*"'\x60）)】」』]*`;
const CJK_IS = String.raw`[是为為は]\s*`;
/** 「密码：abc」「密码为："a b"」「令牌=abc」：支持引号包裹含空格凭据与连续可打印 ASCII 值，中文说明不算值。 */
const CJK_SECRET_AFTER_SEPARATOR = new RegExp(
  String.raw`(${CJK_SECRET_LABEL}${CJK_LABEL_END}(?:${CJK_IS})?[:：=＝]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[!-~]+)`,
  "giu",
);
/** 「密码是 abc123」：值须是含数字的 ASCII 串，且不是「8位」这类 1–3 位数字加中文的说明。 */
const CJK_SECRET_AFTER_IS = new RegExp(
  String.raw`(${CJK_SECRET_LABEL}${CJK_LABEL_END}${CJK_IS})(?!\d{1,3}(?![!-~]))([!-~]*\d[!-~]*)`,
  "giu",
);
/** 日韩界面把用量写作「トークン: 1,234k」，这不是凭据。 */
const TOKEN_COUNT = /^(?:\d{1,5}|\d{1,3}(?:,\d{3})+)(?:\.\d+)?[kKmM]?[,.;:]?$/;

function redactCjkSecret(match: string, label: string, value: string): string {
  if (/(?:トークン|토큰)/u.test(label) && TOKEN_COUNT.test(value)) return match;
  return `${label}[redacted]`;
}

/** Hides common credential formats before text is written to disk. */
export function redactSecrets(text: string): string {
  return text
    .replace(/(\b[a-z][\w+.-]*:\/\/)(?!git@)[^\s/@]+@/gi, "$1[redacted]@")
    .replace(
      /\b((?:\w+_)?(?:token|secret|password|passwd|api[_-]?key)["']?\s*[:=：＝]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&#，；]+)/gi,
      "$1[redacted]",
    )
    .replace(CJK_SECRET_AFTER_SEPARATOR, redactCjkSecret)
    .replace(CJK_SECRET_AFTER_IS, redactCjkSecret)
    .replace(/\b(sk|ak|pk|rk)[-_][A-Za-z0-9_-]{16,}/g, "[redacted]")
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[redacted]")
    .replace(/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "[redacted]")
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, "[redacted]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{20,}/g, "$1 [redacted]");
}

/** "mcp__bots__ask_bot" and "bots.ask_bot" read as "bots/ask_bot"; built-in tools keep their names. */
export function toolLabel(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  return mcp ? `${mcp[1]}/${mcp[2]}` : name;
}

interface TimelineItemLike {
  type: string;
  text?: unknown;
  name?: unknown;
}

/** The latest turn in a chat's timeline: the bot's last reply and the tools it used. */
export function lastTurn(items: readonly TimelineItemLike[]): { reply: string; tools: string[] } {
  let start = items.length;
  while (start > 0 && items[start - 1]!.type !== "user_message") start--;
  const turn = items.slice(start);
  const reply = [...turn]
    .reverse()
    .find((item) => item.type === "assistant_message" && String(item.text ?? "").trim());
  const tools: string[] = [];
  for (const item of turn) {
    if (item.type !== "tool_call" || typeof item.name !== "string") continue;
    const label = toolLabel(item.name);
    if (!tools.includes(label) && tools.length < MAX_TOOLS) tools.push(label);
  }
  return { reply: String(reply?.text ?? ""), tools };
}

const pad = (value: number) => String(value).padStart(2, "0");

/** YYYY-MM-DD in the host's time zone. */
export function localDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function localTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * One daily-log line: "- 09:05 · from chat "Title" · reply [tools: a, b]".
 * Null for a turn that finished without saying anything.
 */
export function logLine(input: {
  at: Date;
  chat: string;
  reply: string;
  tools: readonly string[];
  failure?: string | null;
}): string | null {
  const reply = foldText(redactSecrets(input.reply), REPLY_MAX);
  const failure = input.failure
    ? `(turn failed: ${foldText(redactSecrets(input.failure), 120)})`
    : "";
  if (!reply && !failure) return null;
  const tools = input.tools.length ? `[tools: ${input.tools.join(", ")}]` : "";
  const text = [reply, tools, failure].filter(Boolean).join(" ");
  return `- ${localTime(input.at)} · from chat "${foldText(input.chat.replace(/"/g, "'"), TITLE_MAX)}" · ${text}`;
}

export interface LogEntry {
  /** Local date and time of the turn. */
  at: Date;
  chat: string;
  text: string;
}

const LOG_LINE = /^- (\d{2}):(\d{2}) · from chat "([^"]*)" · (.*)$/;

/** The lines of one day's log file (YYYY-MM-DD.md); lines the bot wrote in another shape are skipped. */
export function parseLog(day: string, text: string): LogEntry[] {
  const [year, month, date] = day.split("-").map(Number);
  const entries: LogEntry[] = [];
  for (const line of text.split("\n")) {
    const match = LOG_LINE.exec(line.trim());
    if (!match || !year || !month || !date) continue;
    entries.push({
      at: new Date(year, month - 1, date, Number(match[1]), Number(match[2])),
      chat: match[3]!,
      text: match[4]!,
    });
  }
  return entries;
}

function dayLabel(at: Date, now: Date): string {
  const today = localDay(now);
  const yesterday = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const day = localDay(at);
  return day === today ? "today" : day === yesterday ? "yesterday" : day;
}

/**
 * OpenMausBot's recent-work brief: the newest thing the bot said in each chat
 * over the last two days, newest first, within 10 lines and 1,400 characters.
 */
export function recentWork(entries: readonly LogEntry[], now: Date): string[] {
  const since = now.getTime() - BRIEF_HOURS * 3_600_000;
  const newest = new Map<string, LogEntry>();
  for (const entry of entries) {
    if (entry.at.getTime() < since || entry.text.startsWith("(turn failed")) continue;
    const seen = newest.get(entry.chat);
    if (!seen || seen.at <= entry.at) newest.set(entry.chat, entry);
  }
  const lines: string[] = [];
  let length = 0;
  for (const entry of [...newest.values()].sort((a, b) => b.at.getTime() - a.at.getTime())) {
    const said = foldText(entry.text.replace(/\s*\[tools: [^\]]*\]/, ""), BRIEF_QUOTE_MAX);
    const line = `- ${whenLabel(entry.at, now)} · "${entry.chat}" · you said: "${said}"`;
    if (lines.length >= BRIEF_LINES || length + line.length > BRIEF_CHARS) break;
    lines.push(line);
    length += line.length + 1;
  }
  return lines;
}

// ---------------------------------------------------------------- search

const STOP_WORDS = new Set(
  "a an and are about as at be by did do does for from how i in is it me my of on or our that the this to was we were what when where which who why with you your".split(
    " ",
  ),
);

/** The content words of a search: lowercase, without filler words. Every one must match. */
export function searchWords(query: string): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}._@-]*/gu) ?? [];
  return [...new Set(words.filter((word) => !STOP_WORDS.has(word)))];
}

export function matchesAll(text: string, words: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return words.every((word) => lower.includes(word));
}

/** About `max` characters around the first match, with the matched words in [brackets]. */
export function snippet(text: string, words: readonly string[], max = 240): string {
  const line = text.replace(/\s+/g, " ").trim();
  const lower = line.toLowerCase();
  const first = words.length
    ? Math.min(...words.map((word) => lower.indexOf(word)).filter((index) => index >= 0))
    : 0;
  const start = Number.isFinite(first) ? Math.max(0, first - Math.floor(max / 3)) : 0;
  let cut = line.slice(start, start + max);
  if (start > 0) cut = `…${cut}`;
  if (start + max < line.length) cut = `${cut}…`;
  if (words.length === 0) return cut;
  const pattern = new RegExp(
    `(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "gi",
  );
  return cut.replace(pattern, "[$1]");
}

/** "24h", "3d", "2w", "today", "yesterday" or a date (YYYY-MM-DD) as the moment it starts. */
export function parseSince(text: string, now: Date): Date {
  const value = text.trim().toLowerCase();
  const midnight = (back: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
  if (value === "today") return midnight(0);
  if (value === "yesterday") return midnight(1);
  const span = /^(\d+)\s*(h|d|w)$/.exec(value);
  if (span)
    return new Date(
      now.getTime() -
        Number(span[1]) *
          { h: 3_600_000, d: 86_400_000, w: 604_800_000 }[span[2] as "h" | "d" | "w"],
    );
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (date) return new Date(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
  throw new Error(
    `Couldn't read "${text}" as a time. Use 24h, 3d, 2w, today, yesterday or a date like 2026-09-01.`,
  );
}

/** "today 09:05", "yesterday 17:40" or "2026-09-20 08:00". */
export function whenLabel(at: Date, now: Date): string {
  return `${dayLabel(at, now)} ${localTime(at)}`;
}

// ---------------------------------------------------------------- journal wording

interface JournalRowLike {
  file: string;
  actor: "bot" | "you";
  via: "chat" | "app" | "disk" | "undo" | "merge";
  chat: { title: string } | null;
  kind: "created" | "edited" | "deleted";
  added: number;
  removed: number;
}

// 默认保持英文：替换 {{name}} 占位符，方便没有 Provider 的调用与测试。
const plain: Translate = (source, values) =>
  values
    ? source.replace(/\{\{\s*-?\s*([^},\s]+)[^}]*\}\}/g, (match, name: string) =>
        values[name] === undefined ? match : String(values[name]),
      )
    : source;

/** "Scout added 2 lines to MEMORY.md", "You deleted the clients topic" (OpenMausBot's journalSummary). */
export function journalSummary(
  row: JournalRowLike,
  botName: string,
  localize: Translate = plain,
): string {
  const who = row.actor === "bot" ? botName : localize("You");
  const target =
    row.file === "MEMORY.md"
      ? "MEMORY.md"
      : localize("the {{topic}} topic", { topic: row.file.replace(/\.md$/, "") });
  const lines = (count: number) =>
    localize(count === 1 ? "{{count}} line" : "{{count}} lines", { count });
  // 并行会话补救：放回被旧副本覆盖的行，或再删掉被旧副本带回的行。
  if (row.via === "merge") {
    if (row.added && !row.removed)
      return localize("Put back {{lines}} in {{target}} that a parallel chat overwrote", {
        target,
        lines: lines(row.added),
      });
    if (row.removed && !row.added)
      return localize("Kept {{lines}} out of {{target}} that a parallel chat brought back", {
        target,
        lines: lines(row.removed),
      });
    return localize("Fixed {{lines}} in {{target}} after a parallel chat's write", {
      target,
      lines: lines(Math.max(row.added, row.removed)),
    });
  }
  if (row.kind === "created") {
    return row.added
      ? localize("{{who}} created {{target}} with {{lines}}", {
          who,
          target,
          lines: lines(row.added),
        })
      : localize("{{who}} created {{target}}", { who, target });
  }
  if (row.kind === "deleted") return localize("{{who}} deleted {{target}}", { who, target });
  if (row.added && !row.removed)
    return localize("{{who}} added {{lines}} to {{target}}", {
      who,
      target,
      lines: lines(row.added),
    });
  if (row.removed && !row.added)
    return localize("{{who}} removed {{lines}} from {{target}}", {
      who,
      target,
      lines: lines(row.removed),
    });
  return localize("{{who}} rewrote {{lines}} in {{target}}", {
    who,
    target,
    lines: lines(Math.max(row.added, row.removed)),
  });
}

/** 变更来源说明。 */
export function journalSource(row: JournalRowLike, localize: Translate = plain): string {
  if (row.via === "undo") return localize("undo");
  if (row.via === "disk") return localize("changed outside the app");
  if (row.chat) return localize('from chat "{{title}}"', { title: row.chat.title });
  if (row.via === "merge") return localize("merged from a parallel chat");
  return localize("in the bot's settings");
}

/** "Today", "Yesterday" or "Sat, Sep 26" for a log day (YYYY-MM-DD). */
export function dayName(day: string, now: Date, localize: Translate = plain): string {
  const [year, month, date] = day.split("-").map(Number);
  const at = new Date(year!, month! - 1, date!);
  const label = dayLabel(at, now);
  if (label === "today") return localize("Today");
  if (label === "yesterday") return localize("Yesterday");
  return at.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(at.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}
