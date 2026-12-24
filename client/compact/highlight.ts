import { useEffect, useState } from "react";

export interface ThemeSyntaxColors {
  foreground: string;
  foregroundMuted: string;
  accent: string;
  surface1?: string;
  statusSuccess?: string;
  statusWarning?: string;
  statusDanger?: string;
}

export type SyntaxColorsInput = ThemeSyntaxColors | boolean;

const DEFAULT_DARK_COLORS: ThemeSyntaxColors = {
  foreground: "#e6edf3",
  foregroundMuted: "#8b949e",
  accent: "#58a6ff",
  statusSuccess: "#7ee787",
  statusWarning: "#d29922",
  statusDanger: "#ff7b72",
};

const DEFAULT_LIGHT_COLORS: ThemeSyntaxColors = {
  foreground: "#1f2328",
  foregroundMuted: "#656d76",
  accent: "#0969da",
  statusSuccess: "#1a7f37",
  statusWarning: "#9a6700",
  statusDanger: "#cf222e",
};

export function resolveSyntaxColors(input: SyntaxColorsInput): ThemeSyntaxColors {
  if (typeof input === "boolean") {
    return input ? DEFAULT_DARK_COLORS : DEFAULT_LIGHT_COLORS;
  }
  return input;
}

export interface HighlightToken {
  content: string;
  color?: string;
  fontStyle?: number;
}

export const MAX_HIGHLIGHT_CHARS = 100_000;

type TokenKind = "comment" | "string" | "keyword" | "number" | "function" | "punctuation" | "plain";

interface TokenRule {
  kind: TokenKind;
  pattern: RegExp;
}

const JS_KEYWORDS =
  /\b(?:as|async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|from|function|get|if|implements|import|in|instanceof|interface|keyof|let|namespace|new|null|of|override|private|protected|public|readonly|return|satisfies|set|static|super|switch|this|throw|true|try|type|typeof|undefined|var|void|while|with|yield)\b/y;

const CLIKE_KEYWORDS =
  /\b(?:auto|bool|break|case|catch|char|class|const|continue|default|delete|do|double|else|enum|extern|false|float|for|goto|if|inline|int|long|namespace|new|null|nullptr|private|protected|public|return|short|signed|sizeof|static|struct|switch|template|this|throw|true|try|typedef|typename|union|unsigned|using|virtual|void|volatile|while)\b/y;

const GO_KEYWORDS =
  /\b(?:break|case|chan|const|continue|default|defer|else|fallthrough|false|for|func|go|goto|if|import|interface|iota|map|nil|package|range|return|select|struct|switch|true|type|var)\b/y;

const RUST_KEYWORDS =
  /\b(?:as|async|await|break|const|continue|crate|dyn|else|enum|extern|false|fn|for|if|impl|in|let|loop|match|mod|move|mut|pub|ref|return|self|Self|static|struct|super|trait|true|type|unsafe|use|where|while)\b/y;

const PYTHON_KEYWORDS =
  /\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield)\b/y;

const NUMBER_RE =
  /\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?)\b/y;
const C_LINE_COMMENT = /\/\/[^\r\n]*/y;
const C_BLOCK_COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/y;
const DOUBLE_STRING = /"(?:\\[\s\S]|[^"\\\r\n])*"/y;
const SINGLE_STRING = /'(?:\\[\s\S]|[^'\\\r\n])*'/y;
const TEMPLATE_STRING = /`(?:\\[\s\S]|[^`\\])*`/y;
const FUNC_CALL = /[A-Za-z_$][\w$]*(?=\s*\()/y;
const C_PUNCT = /[{}()[\].,;:?+\-*/%&|^!~<>=]+/y;

function cStyleRules(keywords: RegExp, allowTemplate = true): TokenRule[] {
  const rules: TokenRule[] = [
    { kind: "comment", pattern: C_LINE_COMMENT },
    { kind: "comment", pattern: C_BLOCK_COMMENT },
    { kind: "string", pattern: DOUBLE_STRING },
    { kind: "string", pattern: SINGLE_STRING },
  ];
  if (allowTemplate) rules.push({ kind: "string", pattern: TEMPLATE_STRING });
  rules.push(
    { kind: "keyword", pattern: keywords },
    { kind: "number", pattern: NUMBER_RE },
    { kind: "function", pattern: FUNC_CALL },
    { kind: "punctuation", pattern: C_PUNCT },
  );
  return rules;
}

const JS_RULES = cStyleRules(JS_KEYWORDS, true);
const CLIKE_RULES = cStyleRules(CLIKE_KEYWORDS, false);
const GO_RULES = cStyleRules(GO_KEYWORDS, true);
const RUST_RULES = cStyleRules(RUST_KEYWORDS, false);

const PYTHON_RULES: TokenRule[] = [
  { kind: "comment", pattern: /#[^\r\n]*/y },
  { kind: "string", pattern: /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)/y },
  { kind: "string", pattern: DOUBLE_STRING },
  { kind: "string", pattern: SINGLE_STRING },
  { kind: "keyword", pattern: PYTHON_KEYWORDS },
  { kind: "number", pattern: NUMBER_RE },
  { kind: "function", pattern: FUNC_CALL },
  { kind: "punctuation", pattern: C_PUNCT },
];

const JSON_RULES: TokenRule[] = [
  { kind: "plain", pattern: /"(?:\\[\s\S]|[^"\\\r\n])*"(?=\s*:)/y },
  { kind: "string", pattern: DOUBLE_STRING },
  { kind: "keyword", pattern: /\b(?:true|false|null)\b/y },
  { kind: "number", pattern: /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y },
  { kind: "punctuation", pattern: /[{}[\]:,]/y },
];

const YAML_RULES: TokenRule[] = [
  { kind: "comment", pattern: /#[^\r\n]*/y },
  { kind: "string", pattern: DOUBLE_STRING },
  { kind: "string", pattern: SINGLE_STRING },
  { kind: "keyword", pattern: /\b(?:true|false|null|yes|no|on|off)\b/iy },
  { kind: "number", pattern: NUMBER_RE },
  { kind: "punctuation", pattern: /[:\-[\]{},|>]/y },
];

const CSS_RULES: TokenRule[] = [
  { kind: "comment", pattern: C_BLOCK_COMMENT },
  { kind: "string", pattern: DOUBLE_STRING },
  { kind: "string", pattern: SINGLE_STRING },
  { kind: "keyword", pattern: /@[a-zA-Z-]+|!important\b/y },
  {
    kind: "number",
    pattern: /#[\da-fA-F]{3,8}\b|-?\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b/y,
  },
  { kind: "function", pattern: /[a-zA-Z-]+(?=\()/y },
  { kind: "punctuation", pattern: /[{}();:,>~+]/y },
];

const MARKUP_RULES: TokenRule[] = [
  { kind: "comment", pattern: /<!--[\s\S]*?(?:-->|$)/y },
  { kind: "string", pattern: DOUBLE_STRING },
  { kind: "string", pattern: SINGLE_STRING },
  { kind: "keyword", pattern: /<\/?[a-zA-Z][\w:-]*/y },
  { kind: "punctuation", pattern: /\/?>|=/y },
];

const MARKDOWN_RULES: TokenRule[] = [
  { kind: "keyword", pattern: /^#{1,6}[^\r\n]*/my },
  { kind: "string", pattern: /```[\s\S]*?(?:```|$)|`[^`\r\n]+`/y },
  { kind: "comment", pattern: /^>[^\r\n]*/my },
  { kind: "function", pattern: /\[[^\]\r\n]+\]\([^)\r\n]+\)/y },
  { kind: "punctuation", pattern: /[*_~`]/y },
];

const BASH_RULES: TokenRule[] = [
  { kind: "comment", pattern: /#[^\r\n]*/y },
  { kind: "string", pattern: /"(?:\\[\s\S]|[^"\\])*"|'[^']*'/y },
  { kind: "plain", pattern: /\$(?:\w+|\{[^}\r\n]*\}|[?$!#@*-])/y },
  {
    kind: "keyword",
    pattern:
      /\b(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|in|function|select|return|export|local)\b/y,
  },
  {
    kind: "function",
    pattern:
      /\b(?:test|echo|cd|pwd|ls|cat|mkdir|rm|cp|mv|touch|grep|find|sed|awk|curl|git|node|npm|bun|deno)\b/y,
  },
  { kind: "punctuation", pattern: /&&|\|\||[|&;<>(){}[\]]/y },
];

const GRAMMARS: Record<string, readonly TokenRule[]> = {
  javascript: JS_RULES,
  typescript: JS_RULES,
  jsx: JS_RULES,
  tsx: JS_RULES,
  clike: CLIKE_RULES,
  go: GO_RULES,
  rust: RUST_RULES,
  python: PYTHON_RULES,
  json: JSON_RULES,
  yaml: YAML_RULES,
  css: CSS_RULES,
  markup: MARKUP_RULES,
  markdown: MARKDOWN_RULES,
  bash: BASH_RULES,
};

function parseAnsiToLines(code: string, colors: ThemeSyntaxColors): HighlightToken[][] {
  const lines: HighlightToken[][] = [];
  // eslint-disable-next-line no-control-regex
  const ansiRegex = /\u001b\[([0-9;]*)m/g;
  const ansiColors: Record<number, string> = {
    30: colors.foregroundMuted,
    31: colors.statusDanger ?? "#ff7b72",
    32: colors.statusSuccess ?? "#7ee787",
    33: colors.statusWarning ?? "#d29922",
    34: colors.accent,
    35: colors.accent,
    36: colors.accent,
    37: colors.foreground,
    90: colors.foregroundMuted,
    91: colors.statusDanger ?? "#ff7b72",
    92: colors.statusSuccess ?? "#7ee787",
    93: colors.statusWarning ?? "#d29922",
    94: colors.accent,
    95: colors.accent,
    96: colors.accent,
    97: colors.foreground,
  };
  let currentColor: string | undefined;
  let currentFontStyle = 0;

  for (const rawLine of code.split("\n")) {
    const currentLine: HighlightToken[] = [];
    lines.push(currentLine);
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    ansiRegex.lastIndex = 0;

    while ((match = ansiRegex.exec(rawLine)) !== null) {
      const textBefore = rawLine.slice(lastIndex, match.index);
      if (textBefore.length > 0) {
        currentLine.push({
          content: textBefore,
          color: currentColor,
          fontStyle: currentFontStyle || undefined,
        });
      }
      lastIndex = ansiRegex.lastIndex;
      const codes = match[1] ? match[1].split(";").map(Number) : [0];
      let idx = 0;
      while (idx < codes.length) {
        const c = codes[idx]!;
        if (c === 0) {
          currentColor = undefined;
          currentFontStyle = 0;
          idx++;
        } else if (c === 1) {
          currentFontStyle |= 2;
          idx++;
        } else if (c === 3) {
          currentFontStyle |= 1;
          idx++;
        } else if (c === 4) {
          currentFontStyle |= 4;
          idx++;
        } else if (c === 22) {
          currentFontStyle &= ~2;
          idx++;
        } else if (c === 23) {
          currentFontStyle &= ~1;
          idx++;
        } else if (c === 24) {
          currentFontStyle &= ~4;
          idx++;
        } else if (c === 39) {
          currentColor = undefined;
          idx++;
        } else if (c === 38 || c === 48) {
          const isFg = c === 38;
          const mode = codes[idx + 1];
          if (mode === 5) {
            const colorIdx = codes[idx + 2];
            if (colorIdx !== undefined && isFg) {
              if (colorIdx < 16) {
                currentColor = ansiColors[colorIdx < 8 ? 30 + colorIdx : 90 + (colorIdx - 8)];
              } else {
                currentColor = colors.foreground;
              }
            }
            idx += 3;
          } else if (mode === 2) {
            const r = codes[idx + 2];
            const g = codes[idx + 3];
            const b = codes[idx + 4];
            if (r !== undefined && g !== undefined && b !== undefined && isFg) {
              currentColor = `rgb(${r},${g},${b})`;
            }
            idx += 5;
          } else {
            idx++;
          }
        } else if (ansiColors[c]) {
          currentColor = ansiColors[c];
          idx++;
        } else {
          idx++;
        }
      }
    }
    const remaining = rawLine.slice(lastIndex);
    if (remaining.length > 0) {
      currentLine.push({
        content: remaining,
        color: currentColor,
        fontStyle: currentFontStyle || undefined,
      });
    }
  }

  return lines;
}

function resolveKindColor(kind: TokenKind, colors: ThemeSyntaxColors): string {
  switch (kind) {
    case "comment":
    case "punctuation":
      return colors.foregroundMuted;
    case "string":
      return colors.statusSuccess ?? colors.accent;
    case "keyword":
    case "function":
      return colors.accent;
    case "number":
      return colors.statusWarning ?? colors.accent;
    case "plain":
    default:
      return colors.foreground;
  }
}

function tokenizeToLines(
  code: string,
  rules: readonly TokenRule[],
  colors: ThemeSyntaxColors,
): HighlightToken[][] {
  const lines: HighlightToken[][] = [[]];
  let plainBuffer = "";

  function pushText(content: string, kind: TokenKind) {
    const color = resolveKindColor(kind, colors);
    const fontStyle = kind === "comment" ? 1 : undefined;
    const parts = content.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) lines.push([]);
      const part = parts[i];
      if (part && part.length > 0) {
        const currentLine = lines[lines.length - 1];
        if (currentLine) currentLine.push({ content: part, color, fontStyle });
      }
    }
  }

  function flushPlain() {
    if (!plainBuffer) return;
    pushText(plainBuffer, "plain");
    plainBuffer = "";
  }

  let index = 0;
  const length = code.length;
  while (index < length) {
    // 跳过连续空白，直接合并到普通文本缓冲区，减少无意义正则尝试。
    const ch = code.charCodeAt(index);
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      let end = index + 1;
      while (end < length) {
        const next = code.charCodeAt(end);
        if (next !== 32 && next !== 9 && next !== 10 && next !== 13) break;
        end += 1;
      }
      plainBuffer += code.slice(index, end);
      index = end;
      continue;
    }

    let matched = false;
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i]!;
      rule.pattern.lastIndex = index;
      const match = rule.pattern.exec(code);
      if (match && match[0].length > 0) {
        // Bash 注释仅在行首或空白之后生效，避免把 URL 片段或参数中的 `#` 误判为注释。
        if (
          rules === BASH_RULES &&
          rule.kind === "comment" &&
          index > 0 &&
          code.charCodeAt(index - 1) !== 32 &&
          code.charCodeAt(index - 1) !== 9 &&
          code.charCodeAt(index - 1) !== 10 &&
          code.charCodeAt(index - 1) !== 13
        ) {
          continue;
        }
        flushPlain();
        pushText(match[0], rule.kind);
        index += match[0].length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      // 标识符未命中关键字/函数调用时整体吞入普通文本，避免逐字符反复扫描正则。
      if ((ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95 || ch === 36) {
        let end = index + 1;
        while (end < length) {
          const next = code.charCodeAt(end);
          if (
            !(
              (next >= 65 && next <= 90) ||
              (next >= 97 && next <= 122) ||
              (next >= 48 && next <= 57) ||
              next === 95 ||
              next === 36
            )
          )
            break;
          end += 1;
        }
        plainBuffer += code.slice(index, end);
        index = end;
      } else {
        plainBuffer += code[index]!;
        index += 1;
      }
    }
  }
  flushPlain();
  return lines;
}

const tokenCache = new Map<string, { tokens: HighlightToken[][]; size: number }>();
const TOKEN_CACHE_LIMIT = 40;
let cachedChars = 0;

function colorsKey(colors: ThemeSyntaxColors): string {
  return [
    colors.foreground,
    colors.foregroundMuted,
    colors.accent,
    colors.statusSuccess ?? "",
    colors.statusWarning ?? "",
    colors.statusDanger ?? "",
  ].join("|");
}

/** 计算双 32-bit FNV-1a/mix 哈希，避免在缓存键中驻留大段代码原文。 */
function hashContent(value: string): string {
  let h1 = 0xdeadbeef ^ value.length;
  let h2 = 0x41c6ce57 ^ value.length;
  for (let i = 0; i < value.length; i++) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16)}_${(h1 >>> 0).toString(16)}`;
}

function cacheKey(code: string, language: string, colors: ThemeSyntaxColors): string {
  return `${colorsKey(colors)}:${language}:${code.length}:${hashContent(code)}`;
}

function cacheTokens(key: string, tokens: HighlightToken[][], codeLength: number): void {
  if (tokenCache.has(key)) {
    const existing = tokenCache.get(key)!;
    cachedChars -= existing.size;
    tokenCache.delete(key);
  }
  tokenCache.set(key, { tokens, size: codeLength });
  cachedChars += codeLength;

  while (tokenCache.size > TOKEN_CACHE_LIMIT || cachedChars > 500_000) {
    const oldestKey = tokenCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = tokenCache.get(oldestKey);
    if (oldest) cachedChars -= oldest.size;
    tokenCache.delete(oldestKey);
  }
}

function parseHexColor(value: string): [number, number, number] | null {
  const match = value.trim().match(/^#([\da-f]{3}|[\da-f]{6})$/i);
  if (!match) return null;
  const hex = match[1];
  if (!hex) return null;
  if (hex.length === 3) {
    return [
      Number.parseInt(`${hex[0]}${hex[0]}`, 16),
      Number.parseInt(`${hex[1]}${hex[1]}`, 16),
      Number.parseInt(`${hex[2]}${hex[2]}`, 16),
    ];
  }
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

export function isDarkSurface(color: string): boolean {
  const rgb = parseHexColor(color);
  if (!rgb) return true;
  const channels = rgb.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  const luminance =
    0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
  return luminance < 0.5;
}

function normalizeLanguage(language: string): string | null {
  const normalized = language.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "shell" || normalized === "sh") return "bash";
  if (normalized === "ansi") return "ansi";
  if (normalized === "text" || normalized === "plain") return "text";
  const aliases: Record<string, string> = {
    js: "javascript",
    jsx: "jsx",
    md: "markdown",
    py: "python",
    sh: "bash",
    ts: "typescript",
    tsx: "tsx",
    yml: "yaml",
    html: "markup",
    xml: "markup",
  };
  const resolved = aliases[normalized] ?? normalized;
  return resolved in GRAMMARS ? resolved : null;
}

export function highlightCodeSync(
  code: string,
  language: string,
  colorsInput: SyntaxColorsInput,
): HighlightToken[][] | null {
  if (!code || code.length > MAX_HIGHLIGHT_CHARS) return null;
  const normalizedLanguage = normalizeLanguage(language);
  if (!normalizedLanguage) return null;

  const colors = resolveSyntaxColors(colorsInput);
  const key = cacheKey(code, normalizedLanguage, colors);
  const cached = tokenCache.get(key);
  if (cached) {
    tokenCache.delete(key);
    tokenCache.set(key, cached);
    return cached.tokens;
  }

  let tokens: HighlightToken[][];
  if (normalizedLanguage === "ansi") {
    tokens = parseAnsiToLines(code, colors);
  } else if (normalizedLanguage === "text") {
    tokens = code.split("\n").map((line) => [{ content: line }]);
  } else {
    const rules = GRAMMARS[normalizedLanguage];
    if (!rules) return null;
    tokens = tokenizeToLines(code, rules, colors);
  }

  cacheTokens(key, tokens, code.length);
  return tokens;
}

export async function highlightCode(
  code: string,
  language: string,
  colorsInput: SyntaxColorsInput,
): Promise<HighlightToken[][] | null> {
  return highlightCodeSync(code, language, colorsInput);
}

export function useHighlightTokens(
  code: string | undefined,
  language: string | undefined,
  colorsInput: SyntaxColorsInput,
): HighlightToken[][] | null {
  const [tokens, setTokens] = useState<HighlightToken[][] | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!code || !language) {
      setTokens(null);
      return () => {};
    }

    const normalizedLanguage = normalizeLanguage(language);
    if (normalizedLanguage) {
      const colors = resolveSyntaxColors(colorsInput);
      const cached = tokenCache.get(cacheKey(code, normalizedLanguage, colors));
      if (cached) {
        setTokens(cached.tokens);
        return () => {};
      }
    }

    setTokens(null);
    const timer = setTimeout(() => {
      if (cancelled) return;
      const result = highlightCodeSync(code, language, colorsInput);
      if (!cancelled) setTokens(result);
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    code,
    language,
    typeof colorsInput === "boolean" ? colorsInput : colorsKey(resolveSyntaxColors(colorsInput)),
  ]);

  return tokens;
}
