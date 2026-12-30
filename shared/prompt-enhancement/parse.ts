import type { EnhanceResult } from "./contract";
import { normalizeRaw } from "./normalize";
import { notAppliedResult } from "./result";

const ENHANCED_BLOCK = /<enhanced_prompt>([\s\S]*?)<\/enhanced_prompt>/i;
const QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ["“", "”"],
  ["‘", "’"],
  ["「", "」"],
  ["『", "』"],
];

function trimOuterQuotes(text: string): string {
  for (const [open, close] of QUOTE_PAIRS) {
    if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
      const inner = text.slice(open.length, text.length - close.length);
      if (inner.includes(open) || inner.includes(close)) return text;
      return inner.trim();
    }
  }
  return text;
}

/**
 * 既接受当前规则要求的纯文本回复，也接受第 3 版规则的 `<enhanced_prompt>` 标签回复。
 * 正文永不被截断：再长但有用的改写也整段交付。
 */
export function parseEnhanceOutput(completion: string, original: string): EnhanceResult {
  const tagged = ENHANCED_BLOCK.exec(completion)?.[1];
  const enhanced = trimOuterQuotes((tagged ?? completion).trim());
  if (!enhanced) return notAppliedResult(original, { code: "noBody" });
  if (enhanced === normalizeRaw(original))
    return notAppliedResult(original, { code: "equivalent" });
  return { enhanced, applied: true };
}
