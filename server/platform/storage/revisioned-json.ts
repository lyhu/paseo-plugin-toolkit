import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { z } from "zod";

export const DEFAULT_MAX_JSON_BYTES = 16 * 1024 * 1024;

export interface RevisionedJsonStore<T extends { revision: number }> {
  read(): T;
  update(expectedRevision: number, mutate: (current: T) => T): T;
}

export interface WritePrivateFileOptions {
  /** 文件权限，默认 0o600（仅本人可读写）。 */
  mode?: number;
  /** 是否在目标文件已存在时跳过覆盖（使用排他创建语义）。 */
  exclusive?: boolean;
}

/**
 * 使用 O_NOFOLLOW 打开普通文件并带字节上限读取，防止符号链接跟随与超大文件耗尽内存。
 */
export function readFileNoFollow(filename: string, maxBytes = DEFAULT_MAX_JSON_BYTES): string {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const fd = openSync(filename, constants.O_RDONLY | noFollow);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      throw new Error(`目标不是普通文件：${filename}`);
    }
    if (stat.size > maxBytes) {
      throw new Error(`文件超过允许的大小上限（${maxBytes} 字节）：${filename}`);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const buffer = Buffer.allocUnsafe(Math.min(Math.max(stat.size + 1, 1024), 64 * 1024));
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      total += read;
      if (total > maxBytes) {
        throw new Error(`文件超过允许的大小上限（${maxBytes} 字节）：${filename}`);
      }
      chunks.push(Buffer.from(buffer.subarray(0, read)));
    }
    return Buffer.concat(chunks, total).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/**
 * 以仅本人可读权限原子写入文件：
 * - 先在临时文件上写入并执行 chmodSync(0o600)，再 renameSync 替换目标，消除权限窗口；
 * - 若 exclusive=true，则使用 wx 排他创建，若目标已存在则返回 false 而不覆盖。
 */
export function writePrivateFile(
  filename: string,
  content: string | Uint8Array,
  options: WritePrivateFileOptions = {},
): boolean {
  const mode = options.mode ?? 0o600;
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const dir = dirname(filename);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Windows 等平台可能不支持 chmod。
  }
  const writeExclusive = (target: string): boolean => {
    const fd = openSync(
      target,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow,
      mode,
    );
    try {
      writeFileSync(fd, content);
    } finally {
      closeSync(fd);
    }
    try {
      chmodSync(target, mode);
    } catch {
      // Windows 等平台可能不支持 chmod。
    }
    return true;
  };
  if (options.exclusive) {
    try {
      return writeExclusive(filename);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "EEXIST") return false;
      throw error;
    }
  }
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    writeExclusive(temporary);
    renameSync(temporary, filename);
    return true;
  } finally {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // 清理临时文件失败时不覆盖原始写入异常。
    }
  }
}

/** 以仅本人可读权限和原子替换语义写入 JSON 文档。 */
export function writePrivateJsonFile(
  filename: string,
  value: unknown,
  options: WritePrivateFileOptions & { maxBytes?: number } = {},
): boolean {
  const content = JSON.stringify(value, null, 2) + "\n";
  if (options.maxBytes !== undefined && Buffer.byteLength(content) > options.maxBytes)
    throw new Error(`文件超过允许的大小上限（${options.maxBytes} 字节），未保存，请拆分内容。`);
  return writePrivateFile(filename, content, options);
}

/** 生成用于缓存校验的 bigint 纳秒级文件指纹。 */
export function fileStatStamp(filename: string): string {
  const stat = statSync(filename, { bigint: true });
  return `${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}`;
}

/**
 * 宿主 JSON 文档共享的持久化协议：
 * 原子替换、仅本人可读权限、防符号链接读取、schema 校验与基于 revision 的乐观并发控制。
 */
export function createRevisionedJsonStore<T extends { revision: number }>(options: {
  filename: string;
  schema: z.ZodType<T>;
  create: () => T;
  concurrencyError: string;
  readError?: string;
  /** 首次读取时是否原子落盘默认文档。 */
  seed?: boolean;
  /** 单个文档允许的最大字节数。 */
  maxBytes?: number;
}): RevisionedJsonStore<T> {
  const {
    filename,
    schema,
    create,
    concurrencyError,
    readError,
    seed = false,
    maxBytes = DEFAULT_MAX_JSON_BYTES,
  } = options;
  let cached: { stamp: string; value: T } | null = null;
  const statStamp = () => fileStatStamp(filename);

  function read(): T {
    if (!existsSync(filename)) {
      cached = null;
      const initial = schema.parse(create());
      if (seed) {
        const created = writePrivateJsonFile(filename, initial, { exclusive: true, maxBytes });
        if (!created) {
          // 并发进程已抢先创建，改读真实落盘内容以避免覆写。
          return read();
        }
        try {
          cached = { stamp: statStamp(), value: structuredClone(initial) };
        } catch {
          // 忽略偶发 stat 失败。
        }
      }
      return initial;
    }
    try {
      const stamp = statStamp();
      if (cached && cached.stamp === stamp) {
        return structuredClone(cached.value);
      }
      const parsed = schema.parse(JSON.parse(readFileNoFollow(filename, maxBytes)));
      cached = { stamp, value: structuredClone(parsed) };
      return parsed;
    } catch (error) {
      cached = null;
      if (readError) throw new Error(readError, { cause: error });
      throw error;
    }
  }

  function update(expectedRevision: number, mutate: (current: T) => T): T {
    const current = read();
    if (current.revision !== expectedRevision) throw new Error(concurrencyError);
    const stamp = cached?.stamp;
    const mutated = mutate(current);
    // 先递增 revision 再执行 schema 校验，保证 next.revision 始终受 schema 约束。
    const next = schema.parse({ ...mutated, revision: expectedRevision + 1 });
    if ((existsSync(filename) ? statStamp() : undefined) !== stamp)
      throw new Error(concurrencyError);
    writePrivateJsonFile(filename, next, { maxBytes });
    try {
      cached = { stamp: statStamp(), value: structuredClone(next) };
    } catch {
      cached = null;
    }
    return next;
  }

  return { read, update };
}
