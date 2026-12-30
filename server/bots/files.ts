import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";

export function missingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

/** A bounded, regular-file read. Never follows a file's symbolic link. */
export async function readRegularText(path: string, limit: number): Promise<string | null> {
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (missingFile(error)) return null;
    throw error;
  }
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error(`Not a regular file: ${path}`);
    if (info.size > limit)
      throw new Error(`File exceeds the ${Math.round(limit / 1024)} KB limit: ${path}`);
    // The file may grow after stat. Read at most limit + 1 bytes even then.
    const buffer = Buffer.alloc(Math.min(info.size + 1, limit + 1));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > limit || offset > info.size)
      throw new Error(`File changed while it was being read: ${path}`);
    return buffer.subarray(0, offset).toString("utf8");
  } finally {
    await file.close();
  }
}

/** 真异步原子写入（目录 0o700、临时文件 0o600、O_NOFOLLOW、先 chmod 后 rename），不阻塞主事件循环。 */
export async function atomicWrite(path: string, text: string): Promise<void> {
  const mode = 0o600;
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => {
    // Windows 等平台可能不支持 chmod。
  });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow,
      mode,
    );
    try {
      await file.writeFile(text, "utf8");
    } finally {
      await file.close();
    }
    await chmod(temporary, mode).catch(() => {
      // Windows 等平台可能不支持 chmod。
    });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true }).catch(() => {
      // 清理临时文件失败时不覆盖原始写入异常。
    });
  }
}

/** Ensure imported paths cannot traverse a symlink already on the host. */
export async function ensureRealDirectory(root: string, directory = root): Promise<void> {
  const rel = relative(root, directory);
  if (rel === ".." || rel.startsWith(`..${sep}`))
    throw new Error("The file path is outside its folder.");
  const paths = [root];
  let current = root;
  for (const part of rel.split(sep).filter(Boolean)) paths.push((current = join(current, part)));
  for (const path of paths) {
    const info = await lstat(path).catch((error: unknown) => {
      if (missingFile(error)) return null;
      throw error;
    });
    if (info && (!info.isDirectory() || info.isSymbolicLink()))
      throw new Error(`Expected a folder, not a link or file: ${path}`);
    if (!info) await mkdir(path, { recursive: true });
  }
}

export function safeFileParts(path: string): string[] {
  const parts = path.split("/");
  if (
    !path ||
    path.includes("\\") ||
    path.includes("\0") ||
    parts.some((part) => !part || part === "." || part === "..")
  )
    throw new Error(`Invalid file path: ${path}`);
  return parts;
}
