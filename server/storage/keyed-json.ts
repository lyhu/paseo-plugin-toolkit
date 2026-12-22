import { createHash } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import {
  DEFAULT_MAX_JSON_BYTES,
  fileStatStamp,
  readFileNoFollow,
  writePrivateJsonFile,
} from "./revisioned-json";

export interface KeyedJsonStore<T extends { revision: number }> {
  read(key: string): T;
  update(key: string, mutate: (current: T) => T): T;
  update(key: string, expectedRevision: number, mutate: (current: T) => T): T;
  remove(key: string): void;
  list(): T[];
}

export interface KeyedJsonStoreOptions<T extends { revision: number }> {
  directory: string;
  schema: z.ZodType<T>;
  create: () => T;
  concurrencyError: string;
  /** LRU 缓存最大条目数，默认 512。 */
  maxEntries?: number;
  /** 单文件最大字节数。 */
  maxBytes?: number;
  /** 将业务 key 映射为磁盘文件名（默认 SHA-256 hex + .json）。 */
  filename?: (key: string) => string;
  /** 读取/解析后可选的兼容转换函数。 */
  normalize?: (value: T) => T;
  /** 匹配目录中的状态文件名，供 list() 过滤。 */
  filePattern?: RegExp;
  /** list() 跳过损坏文件时的回调。 */
  onCorrupt?: (name: string, error: unknown) => void;
}

const DEFAULT_MAX_ENTRIES = 512;
const HASH_JSON_PATTERN = /^[a-f0-9]{64}\.json$/;

function defaultFilename(key: string): string {
  return `${createHash("sha256").update(key).digest("hex")}.json`;
}

/**
 * 深模块：按 key 分片存储的带修订号 JSON 存储。
 * 统一封装受限容量 LRU 缓存、bigint 纳秒 statStamp 校验、增量 list() 扫盘、
 * 防符号链接读取与乐观并发更新，避免调用方在每次读写时重建 store。
 */
export function createKeyedJsonStore<T extends { revision: number }>(
  options: KeyedJsonStoreOptions<T>,
): KeyedJsonStore<T> {
  const {
    directory,
    schema,
    create,
    concurrencyError,
    maxEntries = DEFAULT_MAX_ENTRIES,
    maxBytes = DEFAULT_MAX_JSON_BYTES,
    filename = defaultFilename,
    normalize = (value) => value,
    filePattern = HASH_JSON_PATTERN,
    onCorrupt,
  } = options;

  // Map 维护插入顺序：访问时 delete + set 即可实现 O(1) LRU。
  const cache = new Map<string, { stamp: string; value: T }>();

  function setCache(name: string, stamp: string, value: T) {
    cache.delete(name);
    cache.set(name, { stamp, value: structuredClone(value) });
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }

  function getCached(name: string, stamp: string): T | null {
    const entry = cache.get(name);
    if (!entry || entry.stamp !== stamp) return null;
    // 命中后移到末尾保持 LRU 新鲜度。
    cache.delete(name);
    cache.set(name, entry);
    return structuredClone(entry.value);
  }

  function readByName(name: string): { value: T; stamp: string } | null {
    const path = join(directory, name);
    if (!existsSync(path)) {
      cache.delete(name);
      return null;
    }
    const stamp = fileStatStamp(path);
    const hit = getCached(name, stamp);
    if (hit) return { value: hit, stamp };
    const parsed = normalize(schema.parse(JSON.parse(readFileNoFollow(path, maxBytes))));
    setCache(name, stamp, parsed);
    return { value: structuredClone(parsed), stamp };
  }

  function read(key: string): T {
    const name = filename(key);
    try {
      const loaded = readByName(name);
      if (loaded) return loaded.value;
      return normalize(schema.parse(create()));
    } catch (error) {
      cache.delete(name);
      throw error;
    }
  }

  function update(
    key: string,
    expectedOrMutate: number | ((current: T) => T),
    maybeMutate?: (current: T) => T,
  ): T {
    const hasExpected = typeof expectedOrMutate === "number";
    const mutate = hasExpected ? maybeMutate! : expectedOrMutate;
    const name = filename(key);
    const path = join(directory, name);
    const current = read(key);
    const expectedRevision = hasExpected ? expectedOrMutate : current.revision;
    if (current.revision !== expectedRevision) {
      throw new Error(concurrencyError);
    }
    const mutated = mutate(structuredClone(current));
    const next = normalize(schema.parse({ ...mutated, revision: current.revision + 1 }));
    // 写入前再检查磁盘 revision/stamp，避免同进程内两次无预期版本写入相互静默覆盖。
    const latestOnDisk = existsSync(path) ? fileStatStamp(path) : null;
    const priorEntry = cache.get(name);
    if (
      hasExpected &&
      priorEntry &&
      latestOnDisk &&
      latestOnDisk !== priorEntry.stamp
    ) {
      const fresh = readByName(name);
      if (fresh && fresh.value.revision !== expectedRevision) {
        throw new Error(concurrencyError);
      }
    }
    writePrivateJsonFile(path, next);
    try {
      setCache(name, fileStatStamp(path), next);
    } catch {
      cache.delete(name);
    }
    return structuredClone(next);
  }

  function remove(key: string): void {
    const name = filename(key);
    cache.delete(name);
    rmSync(join(directory, name), { force: true });
  }

  function list(): T[] {
    if (!existsSync(directory)) {
      cache.clear();
      return [];
    }
    const present = new Set<string>();
    const results: T[] = [];
    for (const name of readdirSync(directory)) {
      if (!filePattern.test(name)) continue;
      present.add(name);
      try {
        const loaded = readByName(name);
        if (loaded) results.push(loaded.value);
      } catch (error) {
        cache.delete(name);
        onCorrupt?.(name, error);
      }
    }
    // 增量清理已被外部删除的缓存项。
    for (const cachedName of cache.keys()) {
      if (!present.has(cachedName)) cache.delete(cachedName);
    }
    return results;
  }

  return { read, update, remove, list };
}
