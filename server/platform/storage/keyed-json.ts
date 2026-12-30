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
  /**
   * 轻量列表：只缓存 `project` 的小投影，按文件 stamp 增量失效。
   * 目录未变化时不逐个 stat 文件；不会污染完整文档的 LRU。
   * 同一 `project` 函数引用共享一份缓存，返回的投影对象应视为只读。
   */
  listProjected<P>(project: (value: T) => P): P[];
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
/** 目录 stamp 未变时，最多信任投影缓存这么久，之后强制逐文件校验一次（防外部原地编辑）。 */
const PROJECTION_REVALIDATE_MS = 30_000;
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

  interface ProjectionCache {
    dirStamp: string | null;
    validatedAt: number;
    entries: Map<string, { stamp: string; value: unknown }>;
  }
  const projections = new Map<(value: T) => unknown, ProjectionCache>();
  /** 本进程写入后增量更新已热投影缓存的该单条记录与目录指纹，避免下次 listProjected 触发全目录 readdir/lstat 风暴。 */
  function updateProjections(name: string, stamp: string, value: T) {
    if (projections.size === 0 || !filePattern.test(name)) return;
    let dirStamp: string | null = null;
    try {
      dirStamp = fileStatStamp(directory);
    } catch {
      dirStamp = null;
    }
    const now = Date.now();
    for (const [project, state] of projections) {
      if (state.dirStamp === null) continue;
      state.entries.set(name, { stamp, value: project(value) });
      state.dirStamp = dirStamp;
      state.validatedAt = now;
    }
  }
  function removeFromProjections(name: string) {
    if (projections.size === 0) return;
    let dirStamp: string | null = null;
    try {
      dirStamp = fileStatStamp(directory);
    } catch {
      dirStamp = null;
    }
    const now = Date.now();
    for (const state of projections.values()) {
      if (state.dirStamp === null) continue;
      state.entries.delete(name);
      state.dirStamp = dirStamp;
      state.validatedAt = now;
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
    const loaded = readByName(name);
    const current = loaded?.value ?? normalize(schema.parse(create()));
    const expectedRevision = hasExpected ? expectedOrMutate : current.revision;
    if (current.revision !== expectedRevision) {
      throw new Error(concurrencyError);
    }
    const mutated = mutate(current);
    const next = normalize(schema.parse({ ...mutated, revision: current.revision + 1 }));
    // 对照读取时的指纹，包含原先不存在的分片，不依赖回调可能更新的 LRU。
    const latest = existsSync(path) ? fileStatStamp(path) : undefined;
    if (latest !== loaded?.stamp) throw new Error(concurrencyError);
    writePrivateJsonFile(path, next, { maxBytes });
    try {
      const nextStamp = fileStatStamp(path);
      setCache(name, nextStamp, next);
      updateProjections(name, nextStamp, next);
    } catch {
      cache.delete(name);
      for (const state of projections.values()) state.dirStamp = null;
    }
    return next;
  }

  function remove(key: string): void {
    const name = filename(key);
    cache.delete(name);
    rmSync(join(directory, name), { force: true });
    removeFromProjections(name);
  }

  /** 解析一个文件但不写入 LRU：顺序扫描不应把热点条目挤出缓存。 */
  function parseUncached(name: string): { value: T; stamp: string } | null {
    const path = join(directory, name);
    let stamp: string;
    try {
      stamp = fileStatStamp(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        cache.delete(name);
        return null;
      }
      throw error;
    }
    const entry = cache.get(name);
    if (entry && entry.stamp === stamp) return { value: entry.value, stamp };
    const parsed = normalize(schema.parse(JSON.parse(readFileNoFollow(path, maxBytes))));
    return { value: parsed, stamp };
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
        const loaded = parseUncached(name);
        // 命中缓存的对象需要克隆；未命中时是刚解析出的新对象，可直接返回。
        if (loaded)
          results.push(
            cache.get(name)?.value === loaded.value ? structuredClone(loaded.value) : loaded.value,
          );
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

  function listProjected<P>(project: (value: T) => P): P[] {
    const key = project as (value: T) => unknown;
    let state = projections.get(key);
    if (!state) {
      state = { dirStamp: null, validatedAt: 0, entries: new Map() };
      projections.set(key, state);
    }
    let dirStamp: string;
    try {
      dirStamp = fileStatStamp(directory);
    } catch {
      state.dirStamp = null;
      state.entries.clear();
      return [];
    }
    const now = Date.now();
    if (
      state.dirStamp !== null &&
      state.dirStamp === dirStamp &&
      now - state.validatedAt < PROJECTION_REVALIDATE_MS
    ) {
      return [...state.entries.values()].map((entry) => entry.value as P);
    }
    const present = new Set<string>();
    const results: P[] = [];
    for (const name of readdirSync(directory)) {
      if (!filePattern.test(name)) continue;
      present.add(name);
      try {
        const path = join(directory, name);
        let stamp: string;
        try {
          stamp = fileStatStamp(path);
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
            present.delete(name);
            continue;
          }
          throw error;
        }
        const prior = state.entries.get(name);
        if (prior && prior.stamp === stamp) {
          results.push(prior.value as P);
          continue;
        }
        const loaded = parseUncached(name);
        if (!loaded) {
          present.delete(name);
          continue;
        }
        const value = project(loaded.value);
        state.entries.set(name, { stamp: loaded.stamp, value });
        results.push(value);
      } catch (error) {
        state.entries.delete(name);
        cache.delete(name);
        onCorrupt?.(name, error);
      }
    }
    for (const name of state.entries.keys()) if (!present.has(name)) state.entries.delete(name);
    // 目录 stamp 在扫描前读取：扫描期间若有写入，下次会因 stamp 不同再次校验。
    state.dirStamp = dirStamp;
    state.validatedAt = now;
    return results;
  }

  return { read, update, remove, list, listProjected };
}
