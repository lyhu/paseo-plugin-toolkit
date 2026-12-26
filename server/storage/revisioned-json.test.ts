import { afterEach, describe, expect, it, vi } from "vitest";
import {
  renameSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createRevisionedJsonStore, readFileNoFollow, writePrivateFile } from "./revisioned-json";

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});
const roots: string[] = [];
const schema = z.object({
  revision: z.number().int().nonnegative(),
  value: z.string().trim().min(1),
});
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "toolkit-revisioned-"));
  roots.push(home);
  return { home, filename: join(home, "nested", "document.json") };
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
describe("revisioned JSON store", () => {
  it("creates the default document with owner-only permissions", () => {
    const { filename } = fixture();
    const store = createRevisionedJsonStore({
      filename,
      schema,
      create: () => ({ revision: 0, value: "default" }),
      seed: true,
      concurrencyError: "stale",
    });
    expect(store.read()).toEqual({ revision: 0, value: "default" });
    expect(statSync(filename).mode & 0o777).toBe(0o600);
    expect(statSync(join(filename, "..")).mode & 0o777).toBe(0o700);
    expect(JSON.parse(readFileSync(filename, "utf8"))).toEqual({ revision: 0, value: "default" });
  });
  it("increments the revision and rejects a stale expected revision without writing", () => {
    const { filename } = fixture();
    const store = createRevisionedJsonStore({
      filename,
      schema,
      create: () => ({ revision: 0, value: "default" }),
      concurrencyError: "stale",
    });
    expect(store.update(0, (current) => ({ ...current, value: "first" }))).toEqual({
      revision: 1,
      value: "first",
    });
    expect(() => store.update(0, (current) => ({ ...current, value: "stale" }))).toThrow("stale");
    expect(store.read()).toEqual({ revision: 1, value: "first" });
  });
  it("does not write a document that fails validation", () => {
    const { filename } = fixture();
    const store = createRevisionedJsonStore({
      filename,
      schema,
      create: () => ({ revision: 0, value: "default" }),
      concurrencyError: "stale",
    });
    expect(() => store.update(0, (current) => ({ ...current, value: " " }))).toThrow();
    expect(store.read()).toEqual({ revision: 0, value: "default" });
  });
  it("replaces an unreadable document with the configured read error", () => {
    const { filename } = fixture();
    const store = createRevisionedJsonStore({
      filename,
      schema,
      create: () => ({ revision: 0, value: "default" }),
      concurrencyError: "stale",
      readError: "unreadable",
    });
    store.update(0, (current) => current);
    writeFileSync(filename, "not json");
    expect(() => store.read()).toThrow("unreadable");
  });
  it("returns an isolated clone of the cached snapshot so caller mutations cannot poison cache", () => {
    const { filename } = fixture();
    const store = createRevisionedJsonStore({
      filename,
      schema,
      create: () => ({ revision: 0, value: "default" }),
      concurrencyError: "stale",
      seed: true,
    });
    const first = store.read();
    first.value = "mutated";
    const second = store.read();
    expect(second).toEqual({ revision: 0, value: "default" });
    expect(first).not.toBe(second);
  });
  it("preserves cause on readError and validates incremented revision against schema", () => {
    const { filename } = fixture();
    const store = createRevisionedJsonStore({
      filename,
      schema: z.object({ revision: z.number().int().max(0), value: z.string() }),
      create: () => ({ revision: 0, value: "default" }),
      concurrencyError: "stale",
      readError: "unreadable",
      seed: true,
    });
    expect(() => store.update(0, (current) => ({ ...current, value: "next" }))).toThrow();
    writeFileSync(filename, "{bad");
    try {
      store.read();
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toBe("unreadable");
      expect((error as Error).cause).toBeInstanceOf(SyntaxError);
    }
  });
  it("supports exclusive writePrivateFile and readFileNoFollow safety checks", () => {
    const { home, filename } = fixture();
    expect(writePrivateFile(filename, "first", { exclusive: true })).toBe(true);
    expect(writePrivateFile(filename, "second", { exclusive: true })).toBe(false);
    expect(readFileNoFollow(filename)).toBe("first");
    expect(statSync(filename).mode & 0o777).toBe(0o600);
    expect(() => readFileNoFollow(filename, 3)).toThrow("上限");
    const link = join(home, "link.json");
    symlinkSync(filename, link);
    expect(() => readFileNoFollow(link)).toThrow();
  });
});

it("按最终序列化字节限制种子和更新，失败时保留缓存及磁盘修订", () => {
  const { filename } = fixture();
  const value = '中"\\';
  const limit = Buffer.byteLength(JSON.stringify({ revision: 1, value }, null, 2) + "\n");
  const create = (maxBytes = limit) =>
    createRevisionedJsonStore({
      filename,
      schema,
      maxBytes,
      seed: true,
      create: () => ({ revision: 0, value }),
      concurrencyError: "stale",
    });
  expect(() => create(limit - 1).read()).toThrow("上限");
  const store = create();
  expect(store.update(0, (x) => x).revision).toBe(1);
  expect(statSync(filename).size).toBe(limit);
  expect(() => store.update(1, (x) => ({ ...x, value: value + "a" }))).toThrow("上限");
  expect(store.read()).toEqual({ revision: 1, value });
  expect(create().read()).toEqual(store.read());
});

it("拒绝回调期间的并发修订，写盘中断时保留原件", () => {
  const { filename } = fixture();
  const create = () =>
    createRevisionedJsonStore({
      filename,
      schema,
      create: () => ({ revision: 0, value: "初始" }),
      concurrencyError: "stale",
    });
  const store = create();
  expect(() =>
    store.update(0, (current) => {
      create().update(0, (x) => ({ ...x, value: "已保存" }));
      return current;
    }),
  ).toThrow("stale");
  vi.mocked(renameSync).mockImplementationOnce(() => {
    throw new Error("中断");
  });
  expect(() => store.update(1, (x) => ({ ...x, value: "未保存" }))).toThrow("中断");
  expect(store.read()).toEqual({ revision: 1, value: "已保存" });
  expect(create().read()).toEqual(store.read());
});
