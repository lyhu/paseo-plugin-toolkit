import { lstat } from "node:fs/promises";
import { atomicWrite, missingFile, readRegularText } from "./files";

const MAX_CACHE_ENTRIES = 64;

interface CacheEntry {
  stamp: string;
  limit: number;
  parse: (value: unknown) => unknown;
  value: unknown;
}

const documentCache = new Map<string, CacheEntry>();

/** 清理 JSON 文档读取缓存（主要用于测试隔离）。 */
export function clearDocumentStoreCache(): void {
  documentCache.clear();
}

// 单写者文档：一个版本化文件、一个串行写队列、一次原子替换。
// 各域提供自己的 load / save（读策略、schema、trim），这里只保证写入不交错。

export class DocumentStore<T> {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly load: () => Promise<T>,
    private readonly save: (state: T) => Promise<void>,
    private readonly onChange?: () => void,
  ) {}

  /** 只读路径：不进入写队列，也不产生写入副作用。 */
  read(): Promise<T> {
    return this.load();
  }

  /** 只读但等待已排队的写入完成，用于需要与写顺序一致的查询。 */
  readQueued<R>(work: (state: T) => R): Promise<R> {
    const next = this.queue.then(async () => work(await this.load()));
    this.queue = next.catch(() => {});
    return next;
  }

  /** 读全量 → 修改 → 原子写；同一 store 的写入严格串行。 */
  change<R>(work: (state: T) => R | Promise<R>): Promise<R> {
    const next = this.queue.then(async () => {
      const state = await this.load();
      const result = await work(state);
      await this.save(state);
      this.onChange?.();
      return result;
    });
    this.queue = next.catch(() => {});
    return next;
  }
}

/** 读取一个 JSON 文档；文件不存在时返回 empty()，损坏时保留原文件并报错。 */
export async function readJsonDocument<T>(
  path: string,
  limit: number,
  empty: () => T,
  parse: (value: unknown) => T,
): Promise<T> {
  let stamp: string | null = null;
  try {
    const info = await lstat(path, { bigint: true });
    if (!info.isSymbolicLink() && info.isFile() && info.size <= BigInt(limit)) {
      stamp = `${info.ino}:${info.mtimeNs}:${info.ctimeNs}:${info.size}`;
      const cached = documentCache.get(path);
      if (cached && cached.stamp === stamp && cached.limit === limit && cached.parse === parse) {
        documentCache.delete(path);
        documentCache.set(path, cached);
        return structuredClone(cached.value) as T;
      }
    }
  } catch (error) {
    if (missingFile(error)) {
      documentCache.delete(path);
      return empty();
    }
    // 非 ENOENT 的 lstat 异常或符号链接/超限回退 readRegularText 保留原有精确错误语义。
  }
  documentCache.delete(path);
  const text = await readRegularText(path, limit);
  if (text === null) return empty();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(`Couldn't parse ${path}. The existing file was kept intact.`, { cause: error });
  }
  const parsed = parse(raw);
  if (stamp !== null) {
    if (!documentCache.has(path) && documentCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = documentCache.keys().next().value;
      if (oldest !== undefined) documentCache.delete(oldest);
    }
    documentCache.set(path, { stamp, limit, parse, value: structuredClone(parsed) });
  }
  return parsed;
}

/** 原子写入一个 JSON 文档，格式与各 store 现有文件保持一致。 */
export async function writeJsonDocument(
  path: string,
  value: unknown,
  limit?: number,
): Promise<void> {
  const text = JSON.stringify(value, null, 2);
  if (limit !== undefined && Buffer.byteLength(text) > limit)
    throw new Error(
      `Document exceeds the read limit for ${path}. The original file was preserved.`,
    );
  documentCache.delete(path);
  try {
    await atomicWrite(path, text);
  } finally {
    documentCache.delete(path);
  }
}
