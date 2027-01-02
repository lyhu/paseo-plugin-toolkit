// 「整理记忆」：MEMORY.md 超出注入预算时，给 Bot 开一个新会话让它自己整理。
// Bot 用文件工具改写，改动照常经 journal 记录，可在 Memory → Changes 撤销。
// 这里不做程序核验（例如逐条核对事实有没有丢），所以提示里要求 Bot 列出删掉的内容。

export interface MemorySize {
  lines: number;
  bytes: number;
  maxLines: number;
  maxBytes: number;
}

/** 是否超出注入预算（任一项超出即算）。 */
export function memoryOverBudget(size: MemorySize): boolean {
  return size.lines > size.maxLines || size.bytes > size.maxBytes;
}

const kb = (bytes: number) => (bytes / 1000).toFixed(1);

/** 发给 Bot 的第一条消息。和 Setup 一样用英文，Bot 会按对话语言回复。 */
export function tidyMemoryPrompt(size: MemorySize): string {
  return [
    `Your MEMORY.md is ${size.lines} lines (${kb(size.bytes)} KB), over the ${size.maxLines}-line / ${kb(size.maxBytes)} KB budget, so its end is left out of every new chat. Please tidy it:`,
    "1. Merge duplicate facts, and replace outdated ones with the newer version.",
    "2. Move detailed or rarely needed notes into topic files under memory/, leaving a one-line pointer in MEMORY.md.",
    "3. Don't drop a fact unless it's clearly wrong or superseded. List anything you removed and why.",
    `Keep MEMORY.md under ${size.maxLines} lines and ${kb(size.maxBytes)} KB, then tell me its new size. I can undo every edit from Memory → Changes.`,
  ].join("\n");
}
