export type JsonRecord = Record<string, unknown>;

export const MAX_EMBEDDED_JSON_CHARS = 256_000;
export const MAX_EMBEDDED_JSON_ATTEMPTS = 16;

export function asRecord(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

export function stringValue(
  value: unknown,
  options?: { trim?: boolean },
): string | undefined {
  if (typeof value !== "string") return undefined;
  const trim = options?.trim ?? true;
  if (trim) return value.trim() ? value : undefined;
  return value.length > 0 ? value : undefined;
}

export function fieldValue(record: JsonRecord | null, ...keys: string[]): unknown {
  if (!record) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

export function fieldString(record: JsonRecord | null, ...keys: string[]): string | undefined {
  if (!record) return undefined;
  for (const key of keys) {
    const value = stringValue(record[key]);
    if (value) return value;
  }
  return undefined;
}

export function fieldRawString(record: JsonRecord | null, ...keys: string[]): string | undefined {
  if (!record) return undefined;
  for (const key of keys) {
    const value = stringValue(record[key], { trim: false });
    if (value) return value;
  }
  return undefined;
}

export function fieldNumber(record: JsonRecord | null, ...keys: string[]): number | undefined {
  const value = fieldValue(record, ...keys);
  return typeof value === "number" ? value : undefined;
}

export function fieldBoolean(record: JsonRecord | null, ...keys: string[]): boolean | undefined {
  const value = fieldValue(record, ...keys);
  return typeof value === "boolean" ? value : undefined;
}

export function fieldArray(record: JsonRecord | null, ...keys: string[]): unknown[] {
  const value = fieldValue(record, ...keys);
  return Array.isArray(value) ? value : [];
}

export function scalarText(
  value: unknown,
  objectFormatter?: (input: unknown) => string,
): string {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (objectFormatter) return objectFormatter(value);
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

const DEFAULT_KEY_FIELDS = [
  "id",
  "node_id",
  "agentId",
  "workspaceId",
  "browserId",
  "number",
  "name",
  "path",
  "url",
] as const;

export function stableKey(
  value: unknown,
  prefix: string,
  idKeys: readonly string[] = DEFAULT_KEY_FIELDS,
): string {
  const record = asRecord(value);
  const identity = fieldValue(record, ...idKeys);
  if (typeof identity === "string" || typeof identity === "number") {
    return `${prefix}-${identity}`;
  }
  try {
    return `${prefix}-${JSON.stringify(value)}`;
  } catch {
    return prefix;
  }
}

export function toolLeaf(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .split(/__|[.:/]/)
      .at(-1) ?? ""
  );
}

export function compactText(value: string, maxLength = 180): string | undefined {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}…` : normalized;
}

function nextJsonCandidateOffset(source: string, fromIndex: number): number {
  const brace = source.indexOf("{", fromIndex);
  const bracket = source.indexOf("[", fromIndex);
  if (brace === -1) return bracket;
  if (bracket === -1) return brace;
  return brace < bracket ? brace : bracket;
}

/**
 * 从混合文本中提取内嵌 JSON。
 * 为避免大日志触发 O(N²) 重复切片与 JSON.parse 阻塞主线程，限制扫描长度与最大尝试次数。
 */
export function parseEmbeddedJson(
  value: string,
  options?: { maxLength?: number; maxAttempts?: number },
): unknown {
  const maxLength = options?.maxLength ?? MAX_EMBEDDED_JSON_CHARS;
  const maxAttempts = options?.maxAttempts ?? MAX_EMBEDDED_JSON_ATTEMPTS;
  if (value.length > maxLength) return undefined;

  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      // 继续尝试后续偏移，兼容前导文本或日志前缀场景。
    }
  } else {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      // 非纯 JSON 文本，回退到有限偏移扫描。
    }
  }

  let attempts = 0;
  let offset = nextJsonCandidateOffset(value, 0);
  while (offset !== -1 && attempts < maxAttempts) {
    attempts += 1;
    try {
      return JSON.parse(value.slice(offset)) as unknown;
    } catch {
      offset = nextJsonCandidateOffset(value, offset + 1);
    }
  }
  return undefined;
}
