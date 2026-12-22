import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { HighlightState } from "../../shared/editor-highlight/contracts";
import { paseoHome } from "../models/storage";
import {
  readFileNoFollow,
  writePrivateFile,
  writePrivateJsonFile,
} from "../storage/revisioned-json";
import { patchBundle, patchStart, patchEnd } from "./patch";

const backupSchema = z.object({
  bundle: z.string(),
  originalHash: z.string().regex(/^[a-f0-9]{64}$/),
  patchedHash: z.string().regex(/^[a-f0-9]{64}$/),
});
/** 每个 minor 都要先用 patchBundle 对真实安装包实测，通过后再追加到这里。 */
const VERIFIED_PASEO_MINORS = [18] as const;
const verifiedVersion = new RegExp(`^0\\.(?:${VERIFIED_PASEO_MINORS.join("|")})\\.`);
const newestVerifiedMinor = Math.max(...VERIFIED_PASEO_MINORS);
function assertVerifiedVersion(version: string | null) {
  if (!version) throw new Error("无法读取 Paseo 版本，未修改任何文件。");
  if (verifiedVersion.test(version)) return;
  const minor = Number(/^0\.(\d+)\./.exec(version)?.[1]);
  if (minor > newestVerifiedMinor)
    throw new Error(
      `Paseo ${version} 比已支持的 0.${newestVerifiedMinor}.x 更新，尚未验证，未修改任何文件。`,
    );
  throw new Error("此 Paseo 版本尚未验证，未修改任何文件。");
}
function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
function replaceFile(filename: string, expected: string, next: string) {
  const mode = statSync(filename).mode & 0o777;
  const temporary = `${filename}.toolkit-${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, next, { flag: "wx", mode });
    try {
      chmodSync(temporary, mode);
    } catch {
      // Windows 等平台可能不支持 chmod。
    }
    if (readFileSync(filename, "utf8") !== expected)
      throw new Error("Paseo 文件已变化，已取消修改，请重新检测。");
    renameSync(temporary, filename);
  } finally {
    try {
      rmSync(temporary, { force: true });
    } catch {
      // 清理临时文件失败时不掩盖原始异常。
    }
  }
}

export function createHighlightService({
  appPath = "/Applications/Paseo.app",
  platform = process.platform,
  stateDirectory = join(paseoHome(), "toolkit", "editor-highlight"),
}: {
  appPath?: string;
  platform?: string;
  stateDirectory?: string;
} = {}) {
  let lastError: string | null = null;
  let lastVersion: string | null = null;
  /** 入口 bundle 通常有数 MB：只读状态时按文件指纹复用上次的哈希与补丁标记，不再每次整个读入并算 SHA-256。 */
  let analysis: {
    key: string;
    digest: string;
    hasStart: boolean;
    hasEnd: boolean;
    foreign: boolean;
  } | null = null;
  function analyze(source: string, key: string) {
    analysis = {
      key,
      digest: hash(source),
      hasStart: source.includes(patchStart),
      hasEnd: source.includes(patchEnd),
      foreign: source.includes("toolkit-editor-highlight:"),
    };
    return analysis;
  }
  function fingerprint(filename: string) {
    const stat = statSync(filename, { bigint: true });
    return `${filename}:${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}`;
  }
  function base(status: HighlightState["status"]): HighlightState {
    return {
      status,
      appPath,
      version: null,
      checkedAt: new Date().toISOString(),
      backupPath: null,
      error: null,
    };
  }
  function inspect(light = false) {
    const state = base("ready");
    lastVersion = null;
    if (platform !== "darwin")
      return { state: { ...state, status: "unsupported" as const }, bundle: null };
    if (!existsSync(appPath))
      return { state: { ...state, status: "missing" as const }, bundle: null };
    const contents = join(appPath, "Contents");
    const plist = readFileSync(join(contents, "Info.plist"), "utf8");
    state.version =
      /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] ?? null;
    lastVersion = state.version;
    assertVerifiedVersion(state.version);
    const directory = join(contents, "Resources", "app-dist");
    const html = readFileSync(join(directory, "index.html"), "utf8");
    const scripts = [
      ...html.matchAll(
        /<script\b[^>]*\bsrc=["']\/?(_expo\/static\/js\/web\/index-[a-f0-9]+\.js)["']/g,
      ),
    ];
    if (scripts.length !== 1) throw new Error("无法确认 Paseo 的前端入口，未修改任何文件。");
    const filename = join(directory, scripts[0][1]);
    if (
      !lstatSync(filename).isFile() ||
      !realpathSync(filename).startsWith(realpathSync(appPath) + sep)
    )
      throw new Error("Paseo 前端入口不是安装包内的普通文件，未修改任何文件。");
    const key = fingerprint(filename);
    const reuse = light && analysis?.key === key ? analysis : null;
    const source = reuse ? null : readFileSync(filename, "utf8");
    const { digest, hasStart, hasEnd, foreign } = reuse ?? analyze(source!, key);
    const recordPath = join(stateDirectory, `${digest}.json`);
    if (hasStart !== hasEnd || (!hasStart && foreign)) {
      throw new Error("检测到不完整或其他版本的高亮补丁，请先恢复原始安装包。");
    }
    if (hasStart && hasEnd) {
      state.status = "applied";
      if (!existsSync(recordPath))
        throw new Error("当前高亮补丁无法匹配备份，请先恢复原始安装包。");
      const record = backupSchema.parse(JSON.parse(readFileNoFollow(recordPath)));
      if (record.bundle !== filename || record.patchedHash !== digest)
        throw new Error("安装包与高亮备份不匹配，已取消恢复。");
      const backupPath = join(stateDirectory, `${record.originalHash}.js`);
      if (!existsSync(backupPath)) throw new Error("高亮备份文件缺失，请先恢复原始安装包。");
      state.backupPath = backupPath;
    }
    return { state, bundle: source === null ? null : { filename, source, digest, recordPath } };
  }
  function failure(error: unknown): HighlightState {
    lastError = error instanceof Error ? error.message : String(error);
    return { ...base("error"), version: lastVersion, error: lastError };
  }
  function read(): HighlightState {
    const previousVersion = lastVersion;
    try {
      const { state } = inspect(true);
      if (previousVersion && state.version && state.version !== previousVersion) {
        lastError = null;
      }
      return lastError ? { ...state, status: "error", error: lastError } : state;
    } catch (error) {
      return failure(error);
    }
  }
  function apply(): HighlightState {
    try {
      lastError = null;
      const { state, bundle } = inspect();
      if (!bundle || state.status === "applied") return state;
      const next = patchBundle(bundle.source);
      const patchedHash = hash(next);
      mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
      const backupPath = join(stateDirectory, `${bundle.digest}.js`);
      writePrivateFile(backupPath, bundle.source, { exclusive: true });
      if (hash(readFileNoFollow(backupPath)) !== bundle.digest)
        throw new Error("高亮备份校验失败，未修改任何文件。");
      replaceFile(bundle.filename, bundle.source, next);
      try {
        writePrivateJsonFile(join(stateDirectory, `${patchedHash}.json`), {
          bundle: bundle.filename,
          originalHash: bundle.digest,
          patchedHash,
        });
      } catch (metadataError) {
        // 元数据写入失败时立即尝试回滚目标文件，避免孤立补丁无法被后续识别或恢复。
        try {
          replaceFile(bundle.filename, next, bundle.source);
        } catch {
          // 回滚失败保留原始元数据异常。
        }
        throw metadataError;
      }
      return { ...state, status: "applied", backupPath };
    } catch (error) {
      return failure(error);
    }
  }
  function restore(): HighlightState {
    try {
      lastError = null;
      const { state, bundle } = inspect();
      if (!bundle || state.status !== "applied")
        throw new Error("当前安装包没有可恢复的高亮补丁。");
      const record = backupSchema.parse(JSON.parse(readFileNoFollow(bundle.recordPath)));
      if (record.bundle !== bundle.filename || record.patchedHash !== bundle.digest)
        throw new Error("安装包与高亮备份不匹配，已取消恢复。");
      const backupPath = join(stateDirectory, `${record.originalHash}.js`);
      const original = readFileNoFollow(backupPath);
      if (hash(original) !== record.originalHash) throw new Error("高亮备份校验失败，已取消恢复。");
      replaceFile(bundle.filename, bundle.source, original);
      return { ...state, status: "restored", backupPath: null };
    } catch (error) {
      return failure(error);
    }
  }
  return { read, apply, restore };
}
