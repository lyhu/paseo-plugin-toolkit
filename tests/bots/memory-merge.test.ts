import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { journalSource, journalSummary } from "../../shared/bots/activity";
import { mergeConcurrentLines } from "../../shared/bots/memory-merge";

describe("mergeConcurrentLines", () => {
  it("puts back a line another chat added that a stale write lost, after its neighbour", () => {
    const merged = mergeConcurrentLines({
      base: "# M\n- a\n- z\n",
      start: "# M\n- a\n- z\n",
      seen: "# M\n- a\n- from other\n- z\n",
      current: "# M\n- a\n- z\n- mine\n",
    });
    expect(merged.text).toBe("# M\n- a\n- from other\n- z\n- mine\n");
    expect(merged.restored).toEqual(["- from other"]);
  });

  it("removes again a line the app deleted that a stale write brought back", () => {
    const merged = mergeConcurrentLines({
      base: "- keep\n- secret\n",
      start: "- keep\n- secret\n",
      seen: "- keep\n",
      current: "- keep\n- secret\n- mine\n",
    });
    expect(merged.text).toBe("- keep\n- mine\n");
    expect(merged.dropped).toEqual(["- secret"]);
  });

  it("respects lines the chat could see and removed on purpose", () => {
    // 其他会话在本回合开始前加的行，本回合看得见，删掉就是有意的。
    const merged = mergeConcurrentLines({
      base: "- a\n",
      start: "- a\n- b\n",
      seen: "- a\n- b\n",
      current: "- a\n",
    });
    expect(merged.text).toBe("- a\n");
  });

  it("is a no-op without concurrent recorded changes and ignores spacing", () => {
    const same = { base: "- a\n", start: "- a\n", seen: "- a\n", current: "- b\n" };
    expect(mergeConcurrentLines(same).text).toBe("- b\n");
    const spaced = mergeConcurrentLines({
      base: "",
      start: "",
      seen: "-  new   fact\n",
      current: "- new fact\n",
    });
    expect(spaced.restored).toEqual([]);
  });

  it("appends lost lines when nothing before them survives", () => {
    const merged = mergeConcurrentLines({ base: "", start: "", seen: "- x\n", current: "- y" });
    expect(merged.text).toBe("- y\n- x\n");
  });

  it("words merge rows in the journal", () => {
    const row = {
      file: "MEMORY.md",
      actor: "bot" as const,
      via: "merge" as const,
      chat: { title: "Plan" },
      kind: "edited" as const,
      added: 1,
      removed: 0,
    };
    expect(journalSummary(row, "Scout")).toBe(
      "Put back 1 line in MEMORY.md that a parallel chat overwrote",
    );
    expect(journalSource(row)).toBe('from chat "Plan"');
  });
});

describe("MemoryJournal with parallel chats", () => {
  let home: string;
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "paseo-bots-merge-"));
    process.env.PASEO_HOME = home;
  });
  afterAll(async () => {
    delete process.env.PASEO_HOME;
    await rm(home, { recursive: true, force: true });
  });

  async function setup(botId: string, text: string) {
    const { MemoryJournal } = await import("../../server/bots/journal");
    const { memoryFilePath } = await import("../../server/bots/memory");
    const main = memoryFilePath(botId, "MEMORY.md");
    await mkdir(join(main, ".."), { recursive: true });
    await writeFile(main, text);
    return { journal: new MemoryJournal(), main };
  }

  it("keeps both chats' facts when the later one writes back a stale copy", async () => {
    const { journal, main } = await setup("bot-par", "# Memory\n- base\n");
    await journal.begin("bot-par", "chat-a");
    await journal.begin("bot-par", "chat-b");
    await writeFile(main, "# Memory\n- base\n- from a\n");
    await journal.end("bot-par", { id: "chat-a", title: "A" });
    // chat-b 按开始时读到的旧副本整份写回。
    await writeFile(main, "# Memory\n- base\n- from b\n");
    await journal.end("bot-par", { id: "chat-b", title: "B" });

    expect(await readFile(main, "utf8")).toBe("# Memory\n- base\n- from a\n- from b\n");
    const entries = await journal.list("bot-par");
    expect(entries.map((entry) => [entry.via, entry.chat?.id, entry.added, entry.removed])).toEqual(
      [
        ["merge", "chat-b", 1, 0],
        ["chat", "chat-b", 1, 1],
        ["chat", "chat-a", 1, 0],
      ],
    );
    expect(entries.some((entry) => entry.via === "disk")).toBe(false);
  });

  it("doesn't credit another open chat's edits to the person", async () => {
    const { journal, main } = await setup("bot-attr", "- base\n");
    await journal.begin("bot-attr", "chat-a");
    await writeFile(main, "- base\n- a wrote this\n");
    await journal.begin("bot-attr", "chat-b");
    await journal.end("bot-attr", { id: "chat-a", title: "A" });
    await journal.end("bot-attr", { id: "chat-b", title: "B" });
    const entries = await journal.list("bot-attr");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ via: "chat", chat: { id: "chat-a" }, added: 1 });
  });

  it("doesn't bring back a fact deleted in the app while a chat was running", async () => {
    const { journal, main } = await setup("bot-del", "- keep\n- drop me\n");
    await journal.begin("bot-del", "chat-a");
    await journal.write("bot-del", "MEMORY.md", "- keep\n");
    await writeFile(main, "- keep\n- drop me\n- new from a\n");
    await journal.end("bot-del", { id: "chat-a", title: "A" });
    expect(await readFile(main, "utf8")).toBe("- keep\n- new from a\n");
    expect((await journal.list("bot-del"))[0]).toMatchObject({ via: "merge", removed: 1 });
  });
});
