import { mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearDocumentStoreCache,
  DocumentStore,
  readJsonDocument,
  writeJsonDocument,
} from "../../server/bots/document-store";

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "paseo-document-store-"));
});
beforeEach(() => {
  clearDocumentStoreCache();
});
afterAll(async () => {
  clearDocumentStoreCache();
  await rm(directory, { recursive: true, force: true });
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("document store", () => {
  it("serializes concurrent changes and lets a queued read see the last write", async () => {
    let state = { count: 0 };
    const saved: number[] = [];
    const changes: number[] = [];
    const store = new DocumentStore<{ count: number }>(
      async () => ({ ...state }),
      async (next) => {
        await wait(1);
        state = next;
        saved.push(next.count);
      },
      () => changes.push(1),
    );

    await Promise.all([
      store.change((next) => {
        next.count += 1;
      }),
      store.change((next) => {
        next.count += 1;
      }),
    ]);
    expect(state.count).toBe(2);
    expect(saved).toEqual([1, 2]);
    expect(changes).toHaveLength(2);
    expect(await store.readQueued((next) => next.count)).toBe(2);
  });

  it("keeps accepting changes after one work callback fails", async () => {
    let state = { count: 0 };
    const store = new DocumentStore<{ count: number }>(
      async () => ({ ...state }),
      async (next) => {
        state = next;
      },
    );

    await expect(
      store.change(() => {
        throw new Error("bad change");
      }),
    ).rejects.toThrow("bad change");
    await store.change((next) => {
      next.count = 7;
    });
    expect(state.count).toBe(7);
  });
});

describe("json documents", () => {
  it("returns the empty value for a missing file and round-trips a written one", async () => {
    const path = join(directory, "missing.json");
    expect(
      await readJsonDocument(
        path,
        1024,
        () => ({ ok: true }),
        () => ({ ok: false }),
      ),
    ).toEqual({ ok: true });

    await writeJsonDocument(path, { value: 3 });
    const parsed = await readJsonDocument(
      path,
      1024,
      () => ({ value: 0 }),
      (raw) => raw as { value: number },
    );
    expect(parsed).toEqual({ value: 3 });
  });

  it("keeps a damaged file intact and reports the path", async () => {
    const path = join(directory, "damaged.json");
    await writeFile(path, "{not json", "utf8");
    await expect(
      readJsonDocument(
        path,
        1024,
        () => null,
        (raw) => raw,
      ),
    ).rejects.toThrow(`Couldn't parse ${path}`);
    expect(await readFile(path, "utf8")).toBe("{not json");
  });

  it("caches parsed documents by stat fingerprint and returns deep clones", async () => {
    const path = join(directory, "cached.json");
    const parse = vi.fn((raw: unknown) => raw as { items: string[] });
    await writeJsonDocument(path, { items: ["a"] });

    const first = await readJsonDocument(path, 1024, () => ({ items: [] }), parse);
    first.items.push("mutated");
    const second = await readJsonDocument(path, 1024, () => ({ items: [] }), parse);

    expect(parse).toHaveBeenCalledTimes(1);
    expect(second).toEqual({ items: ["a"] });

    clearDocumentStoreCache();
    await readJsonDocument(path, 1024, () => ({ items: [] }), parse);
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it("invalidates cache on write, external modification, and file deletion", async () => {
    const path = join(directory, "invalidated.json");
    const parse = vi.fn((raw: unknown) => raw as { count: number });
    await writeJsonDocument(path, { count: 1 });
    expect(await readJsonDocument(path, 1024, () => ({ count: 0 }), parse)).toEqual({ count: 1 });
    expect(parse).toHaveBeenCalledTimes(1);

    // writeJsonDocument 写前写后双失效
    await writeJsonDocument(path, { count: 2 });
    expect(await readJsonDocument(path, 1024, () => ({ count: 0 }), parse)).toEqual({ count: 2 });
    expect(parse).toHaveBeenCalledTimes(2);

    // 外部覆盖文件（内容长度变化确保指纹不同）
    await wait(5);
    await writeFile(path, JSON.stringify({ count: 300 }), "utf8");
    expect(await readJsonDocument(path, 1024, () => ({ count: 0 }), parse)).toEqual({ count: 300 });
    expect(parse).toHaveBeenCalledTimes(3);

    // 删除文件清缓存并返空值
    await unlink(path);
    expect(await readJsonDocument(path, 1024, () => ({ count: -1 }), parse)).toEqual({ count: -1 });
  });

  it("preserves exact errors for oversized files and symlinks", async () => {
    const target = join(directory, "real.json");
    const link = join(directory, "link.json");
    await writeFile(target, JSON.stringify({ value: "x".repeat(200) }), "utf8");
    await symlink(target, link);

    await expect(
      readJsonDocument(
        target,
        64,
        () => null,
        (raw) => raw,
      ),
    ).rejects.toThrow("File exceeds");

    await expect(
      readJsonDocument(
        link,
        1024,
        () => null,
        (raw) => raw,
      ),
    ).rejects.toThrow();
  });
});
