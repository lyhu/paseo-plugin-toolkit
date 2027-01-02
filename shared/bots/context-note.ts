import { cutText } from "./activity";

// 会话运行期间，Bot 的常驻指令或记忆被改了：系统提示词只在会话开始时生成一次，
// 长会话会一直按旧版本工作。应用代发的下一条消息前加一段「上下文更新」，
// 只提示一次。界面显示用户消息时去掉这一段，避免用户看到自己没写过的内容。

export const CONTEXT_NOTE_START = "[Context update from the app, not from the user]";
export const CONTEXT_NOTE_END = "[End of context update]";

/** 常驻指令在提示里最多带这么多字符，超出部分截断。 */
const MAX_SOUL_CHARS = 8000;

/**
 * 取回的上下文更新：`token` 非空时表示这次变化尚未计入已给账本，
 * 客户端须在带 `note` 的消息成功发出后调用 ack 推进账本，避免超时或发送失败时丢失提示。
 */
export interface ContextNoteResult {
  note: string | null;
  token: string | null;
}

export interface ContextChange {
  /** 人设或常驻指令变了：带上新的版本。 */
  persona?: { name: string; title: string; description: string; soul: string } | null;
  /** 本会话之外改过 MEMORY.md：给出路径让 Bot 重读。 */
  memoryPath?: string | null;
}

export function contextNote(change: ContextChange): string | null {
  const parts: string[] = [];
  if (change.persona) {
    const { name, title, description, soul } = change.persona;
    const lines = [
      `Your persona or standing instructions changed since this chat started. Use these from now on instead of the earlier ones:`,
      `Name: ${name.trim()}`,
    ];
    if (title.trim()) lines.push(`Role: ${title.trim()}`);
    if (description.trim()) lines.push(`About: ${description.trim()}`);
    lines.push(
      soul.trim()
        ? `BEGIN STANDING INSTRUCTIONS\n${cutText(soul.trim(), MAX_SOUL_CHARS)}\nEND STANDING INSTRUCTIONS`
        : "You no longer have standing instructions.",
    );
    parts.push(lines.join("\n"));
  }
  if (change.memoryPath)
    parts.push(
      `${change.memoryPath} was changed outside this chat since you last saw it. Read it again before relying on what you remember.`,
    );
  if (parts.length === 0) return null;
  return `${CONTEXT_NOTE_START}\n${parts.join("\n\n")}\n${CONTEXT_NOTE_END}`;
}

export function withContextNote(note: string | null, text: string): string {
  return note ? `${note}\n\n${text}` : text;
}

/** 去掉消息开头由应用加上的上下文更新，只留用户写的内容。 */
export function stripContextNote(text: string): string {
  if (!text.startsWith(CONTEXT_NOTE_START)) return text;
  // 人设或用户文本里也可能出现结束标记：从最后一个候选往前找，要求它独占一行
  // 且后面是消息边界（结束或空行），避免把提示后半段当成用户消息。
  let end = text.lastIndexOf(CONTEXT_NOTE_END);
  while (end >= CONTEXT_NOTE_START.length) {
    const after = end + CONTEXT_NOTE_END.length;
    if (text[end - 1] === "\n") {
      if (after === text.length) return "";
      if (text.startsWith("\n\n", after)) return text.slice(after + 2);
    }
    end = text.lastIndexOf(CONTEXT_NOTE_END, end - 1);
  }
  return text;
}
