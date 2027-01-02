import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openPrivateSqlite, type SqliteMigration } from "./sqlite";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "paseo-sqlite-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("openPrivateSqlite", () => {
  it("opens WAL mode with foreign keys enabled and private file permissions", () => {
    const dir = createTempDir();
    const dbPath = join(dir, "nested", "control-plane.sqlite");
    const sqlite = openPrivateSqlite({ path: dbPath });

    try {
      const journalMode = sqlite.db.prepare("PRAGMA journal_mode").get() as {
        journal_mode: string;
      };
      const foreignKeys = sqlite.db.prepare("PRAGMA foreign_keys").get() as {
        foreign_keys: number;
      };
      expect(journalMode.journal_mode.toLowerCase()).toBe("wal");
      expect(foreignKeys.foreign_keys).toBe(1);

      if (process.platform !== "win32") {
        const dbMode = statSync(dbPath).mode & 0o777;
        const dirMode = statSync(join(dir, "nested")).mode & 0o777;
        expect(dbMode).toBe(0o600);
        expect(dirMode).toBe(0o700);
      }
    } finally {
      sqlite.close();
    }

    expect(sqlite.closed).toBe(true);
    expect(() => sqlite.appliedMigrations()).toThrow(/already closed/i);
  });

  it("keeps pre-existing directory permissions unchanged", () => {
    const dir = createTempDir();
    const shared = join(dir, "shared");
    mkdirSync(shared, { mode: 0o755 });
    chmodSync(shared, 0o755);
    const dbPath = join(shared, "control-plane.sqlite");
    const sqlite = openPrivateSqlite({ path: dbPath });

    try {
      if (process.platform !== "win32") {
        // 已存在的共享目录不能被静默改为 0700，数据库文件本身仍然收紧为 0600。
        expect(statSync(shared).mode & 0o777).toBe(0o755);
        expect(statSync(dbPath).mode & 0o777).toBe(0o600);
      }
    } finally {
      sqlite.close();
    }
  });

  it("rejects symlinks as database targets", () => {
    const dir = createTempDir();
    const realFile = join(dir, "real.sqlite");
    const linkFile = join(dir, "link.sqlite");
    writeFileSync(realFile, "");
    symlinkSync(realFile, linkFile);

    expect(() => openPrivateSqlite({ path: linkFile })).toThrow(/non-regular/i);
  });

  it("applies migrations in ascending version order, skips applied ones, and rolls back failed migrations", () => {
    const dir = createTempDir();
    const dbPath = join(dir, "migrate.sqlite");
    const order: number[] = [];

    const migrations: SqliteMigration[] = [
      {
        version: 2,
        name: "add_items",
        up(db) {
          order.push(2);
          db.exec(
            "CREATE TABLE items (id TEXT PRIMARY KEY, parent_id TEXT REFERENCES parents(id))",
          );
        },
      },
      {
        version: 1,
        name: "add_parents",
        up(db) {
          order.push(1);
          db.exec("CREATE TABLE parents (id TEXT PRIMARY KEY)");
        },
      },
    ];

    const first = openPrivateSqlite({ path: dbPath, migrations });
    expect(order).toEqual([1, 2]);
    expect(first.appliedMigrations().map((m) => [m.version, m.name])).toEqual([
      [1, "add_parents"],
      [2, "add_items"],
    ]);
    first.close();

    // Reopen with a failing migration v3: v1 and v2 are not re-run, and v3 rolls back cleanly.
    const failingMigrations: SqliteMigration[] = [
      ...migrations,
      {
        version: 3,
        name: "failing_step",
        up(db) {
          db.exec("CREATE TABLE should_not_exist (id TEXT PRIMARY KEY)");
          throw new Error("boom in migration 3");
        },
      },
    ];
    expect(() => openPrivateSqlite({ path: dbPath, migrations: failingMigrations })).toThrow(
      /boom in migration 3/,
    );
    expect(order).toEqual([1, 2]);

    const reopened = openPrivateSqlite({ path: dbPath, migrations });
    try {
      expect(reopened.appliedMigrations().map((m) => m.version)).toEqual([1, 2]);
      const table = reopened.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'should_not_exist'",
        )
        .get();
      expect(table).toBeUndefined();
    } finally {
      reopened.close();
    }
  });

  it("skips a migration already recorded inside the transaction before running up", () => {
    const dir = createTempDir();
    const dbPath = join(dir, "race.sqlite");
    const ran: number[] = [];
    const migrations: SqliteMigration[] = [
      {
        version: 1,
        name: "first",
        up(db) {
          ran.push(1);
          db.exec("CREATE TABLE first_table (id TEXT PRIMARY KEY)");
          // 模拟并发连接在本连接读取 applied 快照之后抢先应用并登记了 v2
          db.prepare(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
          ).run(2, "claimed_elsewhere", "2027-01-01T00:00:00.000Z");
        },
      },
      {
        version: 2,
        name: "second",
        up() {
          ran.push(2);
        },
      },
    ];

    const sqlite = openPrivateSqlite({ path: dbPath, migrations });
    try {
      expect(ran).toEqual([1]);
      expect(sqlite.appliedMigrations().map((m) => [m.version, m.name])).toEqual([
        [1, "first"],
        [2, "claimed_elsewhere"],
      ]);
    } finally {
      sqlite.close();
    }
  });

  it("rejects duplicate or invalid migration versions", () => {
    expect(() =>
      openPrivateSqlite({
        path: ":memory:",
        migrations: [
          { version: 1, name: "a", up() {} },
          { version: 1, name: "b", up() {} },
        ],
      }),
    ).toThrow(/Duplicate/);

    expect(() =>
      openPrivateSqlite({
        path: ":memory:",
        migrations: [{ version: 0, name: "zero", up() {} }],
      }),
    ).toThrow(/Invalid/);
  });

  it("supports top-level rollback and nested SAVEPOINT partial rollback", () => {
    const sqlite = openPrivateSqlite({
      path: ":memory:",
      migrations: [
        {
          version: 1,
          name: "kv",
          up(db) {
            db.exec("CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
          },
        },
      ],
    });

    try {
      // Top-level rollback
      expect(() =>
        sqlite.transaction((db) => {
          db.prepare("INSERT INTO kv (k, v) VALUES (?, ?)").run("rolled", "back");
          throw new Error("abort top-level");
        }),
      ).toThrow(/abort top-level/);

      const afterTopRollback = sqlite.db.prepare("SELECT COUNT(*) AS c FROM kv").get() as {
        c: number;
      };
      expect(afterTopRollback.c).toBe(0);

      // Nested SAVEPOINT rollback inside a committed outer transaction
      sqlite.transaction((db) => {
        db.prepare("INSERT INTO kv (k, v) VALUES (?, ?)").run("outer", "kept");
        expect(() =>
          sqlite.transaction((innerDb) => {
            innerDb.prepare("INSERT INTO kv (k, v) VALUES (?, ?)").run("inner", "discarded");
            throw new Error("abort inner savepoint");
          }),
        ).toThrow(/abort inner savepoint/);
        db.prepare("INSERT INTO kv (k, v) VALUES (?, ?)").run("outer2", "also-kept");
      });

      const rows = sqlite.db.prepare("SELECT k, v FROM kv ORDER BY k ASC").all() as {
        k: string;
        v: string;
      }[];
      expect(rows).toEqual([
        { k: "outer", v: "kept" },
        { k: "outer2", v: "also-kept" },
      ]);
    } finally {
      sqlite.close();
    }
  });
});
