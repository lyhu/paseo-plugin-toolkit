import { chmodSync, lstatSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_BUSY_TIMEOUT_MS = 5_000;
const PRIVATE_FILE_MODE = 0o600;
const PRIVATE_DIR_MODE = 0o700;

export interface SqliteMigration {
  version: number;
  name: string;
  up(db: DatabaseSync): void;
}

export interface OpenPrivateSqliteOptions {
  path: string;
  migrations?: readonly SqliteMigration[];
  busyTimeoutMs?: number;
}

export interface PrivateSqlite {
  readonly path: string;
  readonly db: DatabaseSync;
  readonly closed: boolean;
  /** 原子执行工作单元；嵌套调用使用 SAVEPOINT，确保局部失败可干净回滚。 */
  transaction<T>(work: (db: DatabaseSync) => T): T;
  /** 按升序列出已应用的 schema 迁移版本。 */
  appliedMigrations(): { version: number; name: string; appliedAt: string }[];
  close(): void;
}

function tightenPermissions(path: string, mode: number): void {
  try {
    chmodSync(path, mode);
  } catch {
    // Windows 等平台可能不支持 chmod，或附属 -wal/-shm 文件尚未创建。
  }
}

function assertSafeTargetPath(path: string): void {
  if (path === ":memory:") return;
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return;
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error(`Refusing to open non-regular SQLite database path: ${path}`);
  }
}

function ensurePrivateDirectory(path: string): void {
  if (path === ":memory:") return;
  const dir = resolve(dirname(path));
  // 收集本次需要新建的目录链，遇到已存在的祖先目录即停止。
  // 只对本次新建的目录收紧权限，绝不静默修改用户已有目录（例如相对路径的 '.' 或共享目录）。
  const missing: string[] = [];
  let current = dir;
  while (!lstatSync(current, { throwIfNoEntry: false })) {
    missing.push(current);
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (missing.length === 0) return;
  mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
  for (const created of missing) tightenPermissions(created, PRIVATE_DIR_MODE);
}

/**
 * 使用 Node 内置 `node:sqlite` 打开私密（0600 权限）WAL 模式 SQLite 数据库，
 * 拒绝符号链接、启用外键并原子应用带版本的 schema 迁移。
 */
export function openPrivateSqlite(options: OpenPrivateSqliteOptions): PrivateSqlite {
  const { path, migrations = [], busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS } = options;
  assertSafeTargetPath(path);
  ensurePrivateDirectory(path);

  const db = new DatabaseSync(path);
  let closed = false;
  let txDepth = 0;
  let savepointSeq = 0;

  const ensureOpen = () => {
    if (closed) throw new Error(`SQLite database is already closed: ${path}`);
  };

  const tightenDbFiles = () => {
    if (path === ":memory:") return;
    tightenPermissions(path, PRIVATE_FILE_MODE);
    tightenPermissions(`${path}-wal`, PRIVATE_FILE_MODE);
    tightenPermissions(`${path}-shm`, PRIVATE_FILE_MODE);
  };

  const transaction = <T>(work: (database: DatabaseSync) => T): T => {
    ensureOpen();
    if (txDepth === 0) {
      db.exec("BEGIN IMMEDIATE");
      txDepth = 1;
      try {
        const result = work(db);
        db.exec("COMMIT");
        return result;
      } catch (error) {
        try {
          db.exec("ROLLBACK");
        } catch {
          // 保留原始业务异常。
        }
        throw error;
      } finally {
        txDepth = 0;
      }
    }
    const sp = `sp_${++savepointSeq}`;
    db.exec(`SAVEPOINT ${sp}`);
    txDepth += 1;
    try {
      const result = work(db);
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (error) {
      try {
        db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
        db.exec(`RELEASE SAVEPOINT ${sp}`);
      } catch {
        // 保留原始业务异常。
      }
      throw error;
    } finally {
      txDepth -= 1;
    }
  };

  try {
    // 明确限制安全参数，禁止依赖默认非持久化或关闭外键；非有限超时回退默认值。
    const resolvedBusyTimeout = Number.isFinite(busyTimeoutMs)
      ? busyTimeoutMs
      : DEFAULT_BUSY_TIMEOUT_MS;
    const timeout = Math.max(0, Math.floor(resolvedBusyTimeout));
    db.exec(`PRAGMA busy_timeout = ${timeout}`);
    db.exec("PRAGMA foreign_keys = ON");
    if (path !== ":memory:") {
      db.exec("PRAGMA journal_mode = WAL");
      db.exec("PRAGMA synchronous = NORMAL");
      tightenDbFiles();
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    INTEGER PRIMARY KEY,
        name       TEXT NOT NULL,
        applied_at TEXT NOT NULL
      )
    `);

    const ordered = [...migrations].sort((a, b) => a.version - b.version);
    const seenVersions = new Set<number>();
    for (const migration of ordered) {
      if (!Number.isInteger(migration.version) || migration.version < 1) {
        throw new Error(`Invalid SQLite migration version: ${migration.version}`);
      }
      if (seenVersions.has(migration.version)) {
        throw new Error(`Duplicate SQLite migration version: ${migration.version}`);
      }
      seenVersions.add(migration.version);
    }

    const appliedRows = db
      .prepare("SELECT version FROM schema_migrations ORDER BY version ASC")
      .all() as { version: number }[];
    const applied = new Set(appliedRows.map((row) => row.version));

    for (const migration of ordered) {
      if (applied.has(migration.version)) continue;
      transaction((database) => {
        // 事务内重新检查：并发打开同一数据库的连接可能已在本连接读取 applied 之后应用该迁移。
        const alreadyApplied = database
          .prepare("SELECT 1 AS present FROM schema_migrations WHERE version = ?")
          .get(migration.version) as { present: number } | undefined;
        if (alreadyApplied) return;
        migration.up(database);
        database
          .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
          .run(migration.version, migration.name, new Date().toISOString());
      });
    }
    tightenDbFiles();
  } catch (error) {
    closed = true;
    try {
      db.close();
    } catch {
      // 保留打开/迁移失败原因。
    }
    throw error;
  }

  return {
    path,
    get db() {
      ensureOpen();
      return db;
    },
    get closed() {
      return closed;
    },
    transaction,
    appliedMigrations() {
      ensureOpen();
      const rows = db
        .prepare("SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC")
        .all() as { version: number; name: string; applied_at: string }[];
      return rows.map((row) => ({
        version: row.version,
        name: row.name,
        appliedAt: row.applied_at,
      }));
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        db.close();
      } finally {
        tightenDbFiles();
      }
    },
  };
}
