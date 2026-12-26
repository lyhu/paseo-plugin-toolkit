import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createKeyedJsonStore } from "./keyed-json";

const roots: string[] = [];
const schema = z.object({
  revision: z.number().int().nonnegative(),
  value: z.string(),
});

function setup(maxEntries = 2) {
  const directory = mkdtempSync(join(tmpdir(), "toolkit-keyed-json-"));
  roots.push(directory);
  const store = createKeyedJsonStore({
    directory,
    schema,
    create: () => ({ revision: 0, value: "init" }),
    concurrencyError: "stale",
    maxEntries,
  });
  return { directory, store };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("keyed JSON store", () => {
  it("supports read, update with optional expectedRevision, remove, and list", () => {
    const { store } = setup();
    expect(store.read("a")).toEqual({ revision: 0, value: "init" });
    expect(store.update("a", (cur) => ({ ...cur, value: "one" }))).toEqual({
      revision: 1,
      value: "one",
    });
    expect(() => store.update("a", 0, (cur) => ({ ...cur, value: "bad" }))).toThrow("stale");
    expect(store.update("a", 1, (cur) => ({ ...cur, value: "two" }))).toEqual({
      revision: 2,
      value: "two",
    });
    expect(store.list()).toEqual([{ revision: 2, value: "two" }]);
    store.remove("a");
    expect(store.list()).toEqual([]);
    expect(store.read("a")).toEqual({ revision: 0, value: "init" });
  });

  it("evicts least recently used entries and refreshes on external change", () => {
    const { store, directory } = setup(2);
    store.update("a", (cur) => ({ ...cur, value: "A" }));
    store.update("b", (cur) => ({ ...cur, value: "B" }));
    store.update("c", (cur) => ({ ...cur, value: "C" }));
    expect(
      store
        .list()
        .map((item) => item.value)
        .sort(),
    ).toEqual(["A", "B", "C"]);
    const badFile = join(directory, `${"0".repeat(64)}.json`);
    writeFileSync(badFile, "{not-json");
    const list = store.list();
    expect(list.map((item) => item.value).sort()).toEqual(["A", "B", "C"]);
    rmSync(badFile);
    expect(statSync(directory).mode & 0o777).toBe(0o700);
  });

  it("rejects symlink files on read", () => {
    const { directory, store } = setup();
    const real = join(directory, "real.json");
    writeFileSync(real, JSON.stringify({ revision: 0, value: "secret" }));
    store.update("a", (cur) => ({ ...cur, value: "ok" }));
    const file = join(directory, `${"f".repeat(64)}.json`);
    symlinkSync(real, file);
    expect(store.list()).toEqual([{ revision: 1, value: "ok" }]);
    expect(readFileSync(real, "utf8")).toContain("secret");
  });
});

describe("keyed JSON store scans", () => {
  it("list() does not evict hot entries from the LRU when there are more files than capacity", () => {
    const directory = mkdtempSync(join(tmpdir(), "toolkit-keyed-json-"));
    roots.push(directory);
    let parsed = 0;
    const store = createKeyedJsonStore({
      directory,
      schema,
      create: () => ({ revision: 0, value: "init" }),
      concurrencyError: "stale",
      maxEntries: 2,
      normalize: (value) => {
        parsed++;
        return value;
      },
    });
    for (const key of ["a", "b", "c", "d"]) store.update(key, (cur) => ({ ...cur, value: key }));
    expect(store.read("a").value).toBe("a");
    parsed = 0;
    // Sequential scans used to push every cached entry out of a 2-entry LRU.
    expect(
      store
        .list()
        .map((item) => item.value)
        .sort(),
    ).toEqual(["a", "b", "c", "d"]);
    store.list();
    const scanned = parsed;
    expect(store.read("a").value).toBe("a");
    expect(parsed).toBe(scanned);
  });

  it("listProjected caches small projections and invalidates on writes, removals and external edits", () => {
    const { store, directory } = setup(2);
    let projected = 0;
    const project = (value: { value: string }) => {
      projected++;
      return value.value;
    };
    store.update("a", (cur) => ({ ...cur, value: "A" }));
    store.update("b", (cur) => ({ ...cur, value: "B" }));
    expect(store.listProjected(project).sort()).toEqual(["A", "B"]);
    expect(projected).toBe(2);
    // Nothing changed: served from the projection cache without re-parsing.
    expect(store.listProjected(project).sort()).toEqual(["A", "B"]);
    expect(projected).toBe(2);
    store.update("a", (cur) => ({ ...cur, value: "A2" }));
    expect(store.listProjected(project).sort()).toEqual(["A2", "B"]);
    expect(projected).toBe(3);
    store.remove("b");
    expect(store.listProjected(project)).toEqual(["A2"]);
    // A file written by someone else changes the directory stamp and is picked up.
    const external = join(directory, `${"e".repeat(64)}.json`);
    writeFileSync(external, JSON.stringify({ revision: 1, value: "E" }));
    expect(store.listProjected(project).sort()).toEqual(["A2", "E"]);
    // Corrupt files are skipped, like list().
    writeFileSync(join(directory, `${"0".repeat(64)}.json`), "{bad");
    expect(store.listProjected(project).sort()).toEqual(["A2", "E"]);
  });
});

it("拒绝超出 UTF-8 限额一字节的分片，保留可冷读的旧修订", () => {
  const { directory } = setup();
  const value = '表情🙂"';
  const maxBytes = Buffer.byteLength(JSON.stringify({ revision: 1, value }, null, 2) + "\n");
  const create = () =>
    createKeyedJsonStore({
      directory,
      schema,
      maxBytes,
      create: () => ({ revision: 0, value: "" }),
      concurrencyError: "stale",
    });
  const store = create();
  const saved = store.update("a", (x) => ({ ...x, value }));
  expect(() => store.update("a", 1, (x) => ({ ...x, value: value + "a" }))).toThrow("上限");
  expect(store.read("a")).toEqual(saved);
  expect(create().read("a")).toEqual(saved);
});

it("首次写入期间有其他修订抢先落盘时保留先写入的数据", () => {
  const { store } = setup();
  expect(() =>
    store.update("w", 0, (x) => {
      store.update("w", (y) => ({ ...y, value: "已保存" }));
      return x;
    }),
  ).toThrow("stale");
  expect(store.read("w")).toEqual({ revision: 1, value: "已保存" });
});
