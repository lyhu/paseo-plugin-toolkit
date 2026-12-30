import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import type { PaseoAgent } from "../../platform/paseo/types";
import { readFileNoFollow } from "../../platform/storage/revisioned-json";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MAX_HISTORY_BYTES = 128 * 1024 * 1024;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
class MissingCodexHistory extends Error {}
const LINE_CHUNK_BYTES = 1024 * 1024;
/**
 * 按字节逐行读取（每行保留末尾换行符），以 O_NOFOLLOW 打开并带字节上限。
 * 内存只占一个读块加最长的一行，不再把最大 128MB 的历史整个读成字符串再 split。
 */
function forEachLine(file: string, maxBytes: number, visit: (line: Buffer) => void) {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const fd = openSync(file, constants.O_RDONLY | noFollow);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(`目标不是普通文件：${file}`);
    const tooLarge = () => new Error(`文件超过允许的大小上限（${maxBytes} 字节）：${file}`);
    if (stat.size > maxBytes) throw tooLarge();
    const chunk = Buffer.allocUnsafe(Math.min(Math.max(stat.size + 1, 1024), LINE_CHUNK_BYTES));
    let pending: Buffer[] = [];
    let total = 0;
    for (;;) {
      const read = readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      total += read;
      if (total > maxBytes) throw tooLarge();
      const data = chunk.subarray(0, read);
      let start = 0;
      for (let end = data.indexOf(10, start); end !== -1; end = data.indexOf(10, start)) {
        const piece = data.subarray(start, end + 1);
        visit(pending.length ? Buffer.concat([...pending, piece]) : piece);
        pending = [];
        start = end + 1;
      }
      // 读块会被复用，跨块的半行必须复制。
      if (start < read) pending.push(Buffer.from(data.subarray(start)));
    }
    if (pending.length) visit(Buffer.concat(pending));
  } finally {
    closeSync(fd);
  }
}
const isBlank = (line: Buffer) => {
  for (const byte of line)
    if (byte !== 32 && byte !== 9 && byte !== 10 && byte !== 13) return false;
  return true;
};
function sameDirectory(value: unknown, expected: string) {
  if (typeof value !== "string") return false;
  if (value === expected) return true;
  try {
    return realpathSync(value) === realpathSync(expected);
  } catch {
    return false;
  }
}
function readRolloutHeader(path: string) {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const fd = openSync(path, constants.O_RDONLY | noFollow);
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    const size = readSync(fd, buffer, 0, buffer.length, 0);
    const end = buffer.indexOf(10, 0);
    if (end < 0 && size === buffer.length) throw new Error("原始历史头部过长，已停止删除。");
    return record(JSON.parse(buffer.subarray(0, end < 0 ? size : end).toString("utf8")));
  } finally {
    closeSync(fd);
  }
}

export function providerLocation(provider: string, providers: unknown) {
  const configs = record(providers);
  const seen = new Set<string>();
  const chain: Record<string, unknown>[] = [];
  let base = provider;
  while (true) {
    if (seen.has(base)) throw new Error("Provider 配置存在循环，尚未删除会话。");
    seen.add(base);
    const config = record(configs[base]);
    chain.unshift(config);
    if (typeof config.extends !== "string") break;
    base = config.extends;
  }
  const command = chain.findLast((config) => config.command)?.command;
  const grokCommand =
    Array.isArray(command) &&
    (command.length === 2 ||
      (command.length === 3 && command[1] === "agent" && command[2] === "stdio")) &&
    typeof command[0] === "string" &&
    /^(grok|grok\.exe)$/.test(basename(command[0])) &&
    (command[1] === "acp" || command[1] === "agent");
  if (base === "acp" && grokCommand) base = "grok";
  if (base !== "codex" && base !== "claude" && base !== "grok")
    throw new Error("此 Provider 尚不支持原始历史物理删除，尚未删除会话。");
  if (chain.some((config) => config.command) && !(base === "grok" && grokCommand))
    throw new Error("自定义 Provider 启动命令暂不支持物理删除，尚未删除会话。");
  const env = { ...process.env };
  for (const config of chain)
    for (const [key, value] of Object.entries(record(config.env)))
      if (typeof value === "string") env[key] = value;
  const home =
    base === "grok"
      ? (env.GROK_HOME ?? join(homedir(), ".grok"))
      : base === "codex"
        ? (env.CODEX_HOME ?? join(homedir(), ".codex"))
        : (env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"));
  if (!isAbsolute(home)) throw new Error("Provider 历史目录必须是绝对路径，尚未删除会话。");
  return { base, home: resolve(home), env };
}

function safePath(root: string, path: string) {
  const normalizedRoot = resolve(root);
  const normalizedPath = resolve(path);
  if (lstatSync(normalizedRoot).isSymbolicLink())
    throw new Error("历史目录是符号链接，已停止删除。");
  const realRoot = realpathSync(normalizedRoot);
  const lexical = relative(normalizedRoot, normalizedPath);
  const rel =
    lexical && !lexical.startsWith("..") && !isAbsolute(lexical)
      ? lexical
      : relative(realRoot, normalizedPath);
  if (!rel || rel.startsWith("..") || isAbsolute(rel))
    throw new Error("历史文件路径越界，已停止删除。");
  let current = realRoot;
  for (const part of rel.split(/[\\/]/)) {
    if (!part || part === ".") continue;
    if (part === "..") throw new Error("历史文件路径越界，已停止删除。");
    current = join(current, part);
    try {
      const stat = lstatSync(current);
      if (stat.isSymbolicLink()) throw new Error("历史文件是符号链接，已停止删除。");
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") throw error;
    }
  }
  return normalizedPath;
}

// 逐字节保留无关提示词；替换前通过 bigint 纳秒指纹检测并发写入。
export function removeHistoryLines(home: string, name: string, id: string, fields: string[]) {
  const file = join(home, name);
  if (!existsSync(file)) return;
  safePath(home, file);
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = statSync(file, { bigint: true });
    const temporary = join(home, `.${name}.${randomUUID()}.tmp`);
    try {
      // 流式过滤：每行仍完整校验 JSON（无法安全解析时拒绝删除），保留行按原字节写入临时文件。
      const out = openSync(temporary, "wx", 0o600);
      let removed = false;
      // 合并小写入，避免百万行历史产生百万次 write 系统调用。
      const buffer = Buffer.allocUnsafe(LINE_CHUNK_BYTES);
      let used = 0;
      const flush = () => {
        let offset = 0;
        while (offset < used) offset += writeSync(out, buffer, offset, used - offset);
        used = 0;
      };
      try {
        forEachLine(file, MAX_HISTORY_BYTES, (line) => {
          if (!isBlank(line)) {
            const value = record(JSON.parse(line.toString("utf8")));
            if (fields.some((key) => value[key] === id)) {
              removed = true;
              return;
            }
          }
          if (line.length > buffer.length - used) flush();
          if (line.length > buffer.length) {
            let offset = 0;
            while (offset < line.length) offset += writeSync(out, line, offset);
          } else {
            line.copy(buffer, used);
            used += line.length;
          }
        });
        flush();
      } finally {
        closeSync(out);
      }
      if (!removed) return;
      try {
        chmodSync(temporary, 0o600);
      } catch {
        // Windows 等平台可能不支持 chmod。
      }
      const after = statSync(file, { bigint: true });
      if (
        before.ino !== after.ino ||
        before.size !== after.size ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs
      )
        continue;
      renameSync(temporary, file);
      return;
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  throw new Error("Provider 历史正在更新，请稍后重试永久删除。");
}

// 仅用于元数据操作的独立 app-server 连接，不会启动或恢复模型轮次。
export function codexHistory(env: NodeJS.ProcessEnv) {
  const child = spawn("codex", ["app-server"], { env, stdio: ["pipe", "pipe", "ignore"] });
  let next = 0;
  let closed = false;
  const pending = new Map<
    number,
    { method: string; resolve(value: unknown): void; reject(error: Error): void }
  >();
  const lines = createInterface({ input: child.stdout });
  const fail = () => {
    for (const request of pending.values())
      request.reject(new Error("Codex 历史接口不可用，请检查版本后重试。"));
    pending.clear();
  };
  child.on("error", fail);
  child.on("exit", fail);
  child.stdin.on("error", fail);
  lines.on("line", (line) => {
    try {
      const message = JSON.parse(line);
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) {
        const ErrorType = /not found|not loaded|does not exist|no rollout|unable to find/i.test(
          String(message.error.message),
        )
          ? MissingCodexHistory
          : Error;
        request.reject(
          new ErrorType(
            `Codex 的 ${request.method} 操作失败（${Number(message.error.code) || "未知"}），请检查原始历史及 CLI 版本。`,
          ),
        );
      } else request.resolve(message.result);
    } catch {
      fail();
    }
  });
  const request = (method: string, params: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Codex 历史接口超时，请重试。"));
      }, 15000);
      pending.set(id, {
        method,
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n", (error) => {
        if (error) fail();
      });
    });
  return {
    request,
    async initialize() {
      await request("initialize", {
        clientInfo: { name: "toolkit-session-delete", version: "1" },
        capabilities: { experimentalApi: true },
      });
      child.stdin.write(JSON.stringify({ method: "initialized", params: {} }) + "\n", (error) => {
        if (error) fail();
      });
    },
    close() {
      if (closed) return;
      closed = true;
      lines.close();
      child.stdin.end();
      child.kill();
      const killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }, 2000);
      killTimer.unref?.();
      child.once("exit", () => clearTimeout(killTimer));
      fail();
    },
  };
}

export async function prepareProviderHistory(
  agent: PaseoAgent,
  providers: unknown,
  options: { allowMissing?: boolean } = {},
) {
  const location = providerLocation(agent.provider, providers);
  const persistence = agent.persistence;
  if (!persistence) throw new Error("缺少 Provider 原始会话标识，尚未删除会话。");
  if (providerLocation(persistence.provider, providers).base !== location.base)
    throw new Error("原始会话 Provider 不匹配，尚未删除会话。");
  const id = persistence.nativeHandle ?? persistence.sessionId;
  if (
    !uuid.test(id) ||
    (persistence.nativeHandle && persistence.nativeHandle !== persistence.sessionId)
  )
    throw new Error("Provider 原始会话标识无效，尚未删除会话。");
  if (location.base === "grok")
    return prepareGrokHistory(location.home, id, agent.cwd, options.allowMissing ?? false);
  if (location.base === "codex") {
    const api = codexHistory(location.env);
    try {
      await api.initialize();
      let thread: Record<string, unknown>;
      try {
        const result = record(
          await api.request("thread/read", { threadId: id, includeTurns: false }),
        );
        thread = record(result.thread);
      } catch (error) {
        // Codex 对部分空归档 rollout 拒绝元数据读取，直接校对其头部。
        const matches: string[] = [];
        const visit = (directory: string) => {
          if (!existsSync(directory)) return;
          safePath(location.home, directory);
          for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const path = join(directory, entry.name);
            if (entry.isSymbolicLink()) throw new Error("历史目录包含符号链接，已停止删除。");
            if (entry.isDirectory()) visit(path);
            else if (entry.name.endsWith(`-${id}.jsonl`)) {
              safePath(location.home, path);
              matches.push(path);
            }
          }
        };
        visit(join(location.home, "sessions"));
        visit(join(location.home, "archived_sessions"));
        if (
          !matches.length &&
          error instanceof MissingCodexHistory &&
          (options.allowMissing || agent.lastUserMessageAt === null)
        ) {
          thread = { id, cwd: agent.cwd, path: null };
        } else {
          if (matches.length !== 1) throw error;
          const header = readRolloutHeader(matches[0]!);
          const metadata = record(header.payload);
          if (
            header.type !== "session_meta" ||
            metadata.id !== id ||
            !sameDirectory(metadata.cwd, agent.cwd)
          )
            throw error;
          thread = { id, cwd: metadata.cwd, path: matches[0] };
        }
      }
      if (
        thread.id !== id ||
        !sameDirectory(thread.cwd, agent.cwd) ||
        (thread.path !== null && typeof thread.path !== "string")
      )
        throw new Error("Codex 原始会话归属不匹配，尚未删除会话。");
      if (typeof thread.path === "string") safePath(location.home, thread.path);
      return {
        id,
        close: api.close,
        async remove() {
          removeHistoryLines(location.home, "history.jsonl", id, ["session_id"]);
          removeHistoryLines(location.home, "session_index.jsonl", id, ["id"]);
          try {
            await api.request("thread/delete", { threadId: id });
          } catch (error) {
            if (!(thread.path === null && error instanceof MissingCodexHistory)) throw error;
          }
          if (typeof thread.path === "string" && existsSync(thread.path))
            throw new Error("Codex 原始历史仍存在，请重试永久删除。");
        },
      };
    } catch (error) {
      api.close();
      throw error;
    }
  }
  const projects = join(location.home, "projects");
  if (!existsSync(projects)) throw new Error("找不到 Claude 原始历史目录，尚未删除会话。");
  safePath(location.home, projects);
  const targets: string[] = [];
  for (const entry of readdirSync(projects, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(projects, entry.name, `${id}.jsonl`);
    if (!existsSync(file)) continue;
    safePath(location.home, file);
    // 流式校验归属，不保留逐行对象；发现其他会话的行立即停止。
    let owned = false;
    let foreign = false;
    forEachLine(file, MAX_HISTORY_BYTES, (line) => {
      if (foreign) return;
      const text = line.toString("utf8");
      if (text === "\n" || text === "") return;
      const message = record(JSON.parse(text));
      if (typeof message.sessionId === "string" && message.sessionId !== id) {
        foreign = true;
        return;
      }
      if (!owned && message.sessionId === id && sameDirectory(message.cwd, agent.cwd)) owned = true;
    });
    if (!owned || foreign) throw new Error("Claude 原始会话归属不匹配，尚未删除会话。");
    targets.push(file);
    const sidecar = join(projects, entry.name, id);
    if (existsSync(sidecar)) {
      safePath(location.home, sidecar);
      // 拒绝嵌套符号链接，防止删除子会话历史时越界。
      const check = (path: string) => {
        for (const item of readdirSync(path, { withFileTypes: true })) {
          const child = safePath(location.home, join(path, item.name));
          if (item.isDirectory()) check(child);
        }
      };
      check(sidecar);
      targets.push(sidecar);
    }
  }
  if (!targets.length) {
    if (options.allowMissing) return { id, close() {}, async remove() {} };
    throw new Error("找不到 Claude 原始会话历史，尚未删除会话。");
  }
  return {
    id,
    close() {},
    async remove() {
      // 先清理提示词索引：若索引被占用导致重试，仍可重新校验原始会话文件。
      removeHistoryLines(location.home, "history.jsonl", id, ["sessionId"]);
      for (const path of targets) {
        safePath(location.home, path);
        rmSync(path, { recursive: true, force: true });
      }
    },
  };
}

const EXPECTED_GROK_TRIGGERS = new Set(["session_docs_ad", "session_docs_ai", "session_docs_au"]);

async function prepareGrokHistory(home: string, id: string, cwd: string, allowMissing = false) {
  const directory = join(home, "sessions");
  if (!existsSync(directory)) throw new Error("找不到 Grok 原始历史目录，尚未删除会话。");
  safePath(home, directory);
  const targets: string[] = [];
  const indexes: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (/^session_search(?:[._-].*)?\.sqlite$/.test(entry.name)) {
      indexes.push(safePath(home, join(directory, entry.name)));
    }
    if (!entry.isDirectory()) continue;
    const target = join(directory, entry.name, id);
    if (!existsSync(target)) continue;
    safePath(home, target);
    const summary = safePath(home, join(target, "summary.json"));
    const info = record(record(JSON.parse(readFileNoFollow(summary, MAX_HISTORY_BYTES))).info);
    if (info.id !== id || !sameDirectory(info.cwd, cwd))
      throw new Error("Grok 原始会话归属不匹配，尚未删除会话。");
    targets.push(target);
  }
  const state = join(directory, id);
  if (existsSync(state)) targets.push(safePath(home, state));
  const checkTree = (path: string) => {
    safePath(home, path);
    if (lstatSync(path).isDirectory())
      for (const entry of readdirSync(path)) checkTree(join(path, entry));
  };
  for (const target of targets) checkTree(target);
  // Grok 仅删除 session_docs，由 FTS5 触发器原子级同步删除可搜索文本。
  const { DatabaseSync } = await import("node:sqlite");
  let indexMatched = false;
  const checkIndex = (file: string, remove = false) => {
    safePath(home, file);
    const db = new DatabaseSync(file, { readOnly: !remove });
    try {
      db.exec("PRAGMA busy_timeout = 2000");
      const row = db.prepare("SELECT cwd FROM session_docs WHERE session_id = ?").get(id);
      if (row) {
        if (!sameDirectory(row.cwd, cwd))
          throw new Error("Grok 搜索索引归属不匹配，尚未删除会话。");
        indexMatched = true;
      }
      const fts = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'session_docs_fts'",
        )
        .get();
      if (fts) {
        const trigger = db
          .prepare(
            "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'session_docs_ad'",
          )
          .get();
        if (!String(trigger?.sql).includes("session_docs_fts"))
          throw new Error("Grok 搜索索引格式无法确认，尚未删除会话。");
      }
      if (remove && row) {
        // 开启 trusted_schema 前校验 session_docs 上不存在未知触发器，降低恶意 SQLite 风险。
        const triggers = db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'session_docs'",
          )
          .all() as Array<{ name: unknown }>;
        if (
          triggers.some(
            (item) => typeof item.name !== "string" || !EXPECTED_GROK_TRIGGERS.has(item.name),
          )
        ) {
          throw new Error("Grok 搜索索引包含未预期的触发器，已停止删除。");
        }
        const trusted = db.prepare("PRAGMA trusted_schema").get() as
          | { trusted_schema?: number }
          | undefined;
        const previousTrusted = trusted?.trusted_schema === 1 ? "ON" : "OFF";
        db.exec("PRAGMA trusted_schema = ON");
        try {
          db.prepare("DELETE FROM session_docs WHERE session_id = ? AND cwd = ?").run(id, row.cwd);
          if (db.prepare("SELECT 1 FROM session_docs WHERE session_id = ?").get(id))
            throw new Error("Grok 搜索索引清理未完成，请重试。");
        } finally {
          db.exec(`PRAGMA trusted_schema = ${previousTrusted}`);
        }
      }
    } finally {
      db.close();
    }
  };
  for (const file of indexes) checkIndex(file);
  if (!targets.length && !indexMatched) {
    if (allowMissing) return { id, close() {}, async remove() {} };
    throw new Error("找不到 Grok 原始会话历史，尚未删除会话。");
  }
  return {
    id,
    close() {},
    async remove() {
      for (const target of targets) {
        if (!existsSync(target)) continue;
        checkTree(target);
        rmSync(target, { recursive: true, force: true });
      }
      for (const file of indexes) checkIndex(file, true);
    },
  };
}
