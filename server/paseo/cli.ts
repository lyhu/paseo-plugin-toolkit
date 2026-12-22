import { execFile as nodeExecFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { paseoHome } from "../models/storage";

export type ExecFileLike = (
  file: string,
  args: string[],
  options: {
    timeout: number;
    maxBuffer: number;
    signal: AbortSignal;
    env: NodeJS.ProcessEnv;
  },
) => Promise<{ stdout: string; stderr: string }>;

export interface PaseoCliOptions {
  /** 可选注入执行函数，便于单测替换。 */
  execFile?: ExecFileLike;
  /** 可选注入 PASEO_HOME，默认调用 paseoHome()。 */
  home?: () => string;
  /** 缓存 daemon 监听地址的有效期（毫秒）。 */
  cacheTtlMs?: number;
  /** 单次命令超时时间（毫秒）。 */
  timeoutMs?: number;
  /** 解析 CLI 二进制路径，默认优先使用 macOS 安装包内自带二进制。 */
  binary?: () => string;
}

export interface PaseoCliAdapter {
  localAgentCommand(args: string[], signal: AbortSignal): Promise<unknown>;
  clearListenCache(): void;
}

export function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: unknown; code?: unknown };
  return err.name === "AbortError" || err.code === "ABORT_ERR";
}

function defaultExecFile(): ExecFileLike {
  const execAsync = promisify(nodeExecFile);
  return (file, args, options) => execAsync(file, args, options);
}

function defaultBinary(): string {
  return process.platform === "darwin" &&
    existsSync("/Applications/Paseo.app/Contents/Resources/bin/paseo")
    ? "/Applications/Paseo.app/Contents/Resources/bin/paseo"
    : "paseo";
}

/**
 * 创建可注入的本地 Paseo CLI 适配器。
 * 每个实例持有独立的 listen 缓存，避免全局单例状态污染；
 * AbortError 原样向上抛出，不误包装为命令失败、也不误清缓存。
 */
export function createPaseoCli(options: PaseoCliOptions = {}): PaseoCliAdapter {
  const resolveExec = options.execFile ?? defaultExecFile();
  const resolveHome = options.home ?? paseoHome;
  const resolveBinary = options.binary ?? defaultBinary;
  const cacheTtlMs = options.cacheTtlMs ?? 60_000;
  const timeoutMs = options.timeoutMs ?? 20_000;
  let cachedListen: { address: string; home: string; expiresAt: number } | null = null;

  function clearListenCache() {
    cachedListen = null;
  }

  async function localAgentCommand(args: string[], signal: AbortSignal): Promise<unknown> {
    if (signal.aborted) {
      const error = new Error("The operation was aborted");
      error.name = "AbortError";
      throw error;
    }
    const home = resolveHome();
    const binary = resolveBinary();
    const execOptions = {
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      signal,
      env: { ...process.env, PASEO_HOME: home, PASEO_HOST: "" },
    };
    try {
      let listen =
        cachedListen && cachedListen.home === home && cachedListen.expiresAt > Date.now()
          ? cachedListen.address
          : null;
      if (!listen) {
        const { stdout } = await resolveExec(
          binary,
          ["--home", home, "daemon", "status", "--json"],
          execOptions,
        );
        const status = JSON.parse(stdout) as {
          home?: string;
          listen?: string;
          connectedDaemon?: string;
        };
        if (
          !status.home ||
          resolve(status.home) !== resolve(home) ||
          !status.listen ||
          status.connectedDaemon !== "reachable"
        ) {
          throw new Error("daemon unreachable or home mismatch");
        }
        // 使用 status 返回的本地监听地址，避免误操作用户选中的远程 CLI 目标。
        listen = status.listen.replace(/^0\.0\.0\.0:/, "127.0.0.1:").replace(/^\[::\]:/, "[::1]:");
        cachedListen = { address: listen, home, expiresAt: Date.now() + cacheTtlMs };
      }
      const result = await resolveExec(
        binary,
        ["--host", listen, "agent", ...args, "--json"],
        execOptions,
      );
      return JSON.parse(result.stdout) as unknown;
    } catch (error) {
      if (isAbortError(error, signal)) {
        throw error;
      }
      cachedListen = null;
      throw error;
    }
  }

  return { localAgentCommand, clearListenCache };
}
