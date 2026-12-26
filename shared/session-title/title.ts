export function titleLength(title: string) {
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return Array.from(graphemes.segment(title)).length;
}

export const MANUAL_TITLE_LIMIT = 200;

export function validManualTitle(title: string) {
  return (
    title.length <= MANUAL_TITLE_LIMIT &&
    !/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(title) &&
    /[^\s\p{Default_Ignorable_Code_Point}\p{M}]/u.test(title)
  );
}

export function validTitle(title: string, limit: number) {
  if (
    !validManualTitle(title) ||
    !/[\p{L}\p{N}]/u.test(title) ||
    /^(?:未命名会话|新会话|未命名|untitled|new chat|好|好的|收到)$/iu.test(title) ||
    /^(.)\1{2,}$/u.test(title)
  )
    return false;
  const length = titleLength(title);
  return (
    length <= limit &&
    (!/^\p{Script=Han}+$/u.test(title) || (length >= Math.min(4, limit) && length <= 14))
  );
}

export function normalizeGeneratedTitle(value: string) {
  if (/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u.test(value)) return "";
  let title = value.trim();
  for (;;) {
    const next = title
      .replace(/^(?:标题|title) *[:：] */iu, "")
      .replace(/^(\*\*|__|\x60|"|')(.+)\1$/u, "$2")
      .replace(/^“(.+)”$/u, "$1")
      .trim();
    if (next === title) return title;
    title = next;
  }
}

export function isSameTitle(a: string | null, b: string) {
  const key = (s: string) => s.normalize("NFC").trim().replace(/\s+/gu, " ");
  return a !== null && key(a) === key(b);
}
