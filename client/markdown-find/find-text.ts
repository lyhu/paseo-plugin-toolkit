/** 渲染后文本中的一处匹配，按文档顺序以 UTF-16 偏移表示。 */
export interface TextMatch {
  start: number;
  end: number;
}

/**
 * 在渲染后的文本里做不区分大小写的字面查找。
 * 查询内容中的 `.`、`*` 等 Markdown/正则符号都只按普通字符处理。
 */
export function findTextMatches(text: string, query: string): TextMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle || !text) return [];
  const haystack = text.toLowerCase();
  const matches: TextMatch[] = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const start = haystack.indexOf(needle, from);
    if (start < 0) break;
    matches.push({ start, end: start + needle.length });
    from = start + needle.length;
  }
  return matches;
}
