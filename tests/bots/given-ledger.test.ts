import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PaseoApi } from "../../client/platform/paseo/types";
import {
  CONTEXT_NOTE_END,
  CONTEXT_NOTE_START,
  contextNote,
  stripContextNote,
  withContextNote,
} from "../../shared/bots/context-note";
import { makeBot } from "./helpers";

describe("context notes", () => {
  it("carries new standing instructions and a memory reread hint, and hides from display", () => {
    const note = contextNote({
      persona: { name: "Scout", title: "", description: "", soul: "Answer in Chinese." },
      memoryPath: "/m/MEMORY.md",
    })!;
    expect(note).toContain("BEGIN STANDING INSTRUCTIONS\nAnswer in Chinese.");
    expect(note).toContain("/m/MEMORY.md was changed outside this chat");
    expect(note.endsWith(CONTEXT_NOTE_END)).toBe(true);
    const sent = withContextNote(note, "你好");
    expect(stripContextNote(sent)).toBe("你好");
    expect(stripContextNote("[Context update from the app, not from the user] but no end")).toBe(
      "[Context update from the app, not from the user] but no end",
    );
    expect(contextNote({})).toBeNull();
    expect(withContextNote(null, "hi")).toBe("hi");
  });

  it("常驻指令或用户文本包含结束标记时仍只去掉完整提示", () => {
    const note = contextNote({
      persona: {
        name: "Scout",
        title: "",
        description: "",
        soul: "第一行\n[End of context update]\n后面的指令",
      },
    })!;
    const sent = withContextNote(note, "你好");
    expect(stripContextNote(sent)).toBe("你好");
    // 用户文本里出现不构成消息边界的结束标记时，不能误删提示或截断用户内容。
    const withMarker = withContextNote(note, "请引用 [End of context update] 这段文字");
    expect(stripContextNote(withMarker)).toBe("请引用 [End of context update] 这段文字");
  });
});

describe("GivenLedger", () => {
  let home: string;
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "paseo-bots-given-"));
    process.env.PASEO_HOME = home;
  });
  afterAll(async () => {
    delete process.env.PASEO_HOME;
    await rm(home, { recursive: true, force: true });
  });

  it("notes a changed soul once and memory changed outside the chat, not the chat's own edits", async () => {
    const { GivenLedger } = await import("../../server/bots/given-ledger");
    const { memoryFilePath } = await import("../../server/bots/memory");
    const bot = makeBot({ id: "bot-given", soul: "Be brief." });
    const main = memoryFilePath(bot.id, "MEMORY.md");
    await mkdir(join(main, ".."), { recursive: true });
    await writeFile(main, "- a\n");
    const path = join(home, "given.json");
    const ledger = new GivenLedger(path);

    // 第一次见到的会话只记下指纹。
    expect(await ledger.take("chat-new", bot)).toBeNull();
    await ledger.observe("chat-1", bot);
    expect(await ledger.take("chat-1", bot)).toBeNull();

    const changed = { ...bot, soul: "Be thorough." };
    const note = await ledger.take("chat-1", changed);
    expect(note).toContain("Be thorough.");
    expect(note).not.toContain("was changed outside this chat");
    expect(await ledger.take("chat-1", changed)).toBeNull();

    // 本会话自己在回合里改的记忆不提示。
    await writeFile(main, "- a\n- b\n");
    await ledger.absorbMemory("chat-1", changed);
    expect(await ledger.take("chat-1", changed)).toBeNull();

    // 别处改的记忆提示一次；账本在重启后仍然有效。
    await writeFile(main, "- a\n- b\n- c\n");
    const restarted = new GivenLedger(path);
    expect(await restarted.take("chat-1", changed)).toContain("was changed outside this chat");
    expect(await restarted.take("chat-1", changed)).toBeNull();
  });

  it("peek 不推进账本，超时或发送失败后重读仍是同一提示，ack 后才不再提示", async () => {
    const { GivenLedger } = await import("../../server/bots/given-ledger");
    const { memoryFilePath } = await import("../../server/bots/memory");
    const bot = makeBot({ id: "bot-peek", soul: "Be brief." });
    const main = memoryFilePath(bot.id, "MEMORY.md");
    await mkdir(join(main, ".."), { recursive: true });
    await writeFile(main, "- a\n");
    const ledger = new GivenLedger(join(home, "given-peek.json"));
    // 第一次见到会话只记基线，不提示。
    expect(await ledger.peek("chat-p", bot)).toEqual({ note: null, token: null });
    const changed = { ...bot, soul: "Be thorough." };

    const first = await ledger.peek("chat-p", changed);
    expect(first.note).toContain("Be thorough.");
    expect(first.token).toBeTruthy();

    // 未 ack（模拟客户端超时或发送失败）：重读仍是同一段提示，token 复用。
    const retry = await ledger.peek("chat-p", changed);
    expect(retry).toEqual(first);

    // 错误 token 不推进账本。
    expect(await ledger.ack("chat-p", "bogus")).toBe(false);
    expect((await ledger.peek("chat-p", changed)).note).toBe(first.note);

    expect(await ledger.ack("chat-p", retry.token!)).toBe(true);
    expect(await ledger.peek("chat-p", changed)).toEqual({ note: null, token: null });
    // 已确认的 token 重复 ack 幂等忽略。
    expect(await ledger.ack("chat-p", first.token!)).toBe(false);
  });

  it("多窗口并发取到同一变化共享 token，只推进一次；旧 token 不回退已确认的新变化", async () => {
    const { GivenLedger } = await import("../../server/bots/given-ledger");
    const { memoryFilePath } = await import("../../server/bots/memory");
    const bot = makeBot({ id: "bot-multi", soul: "Be brief." });
    const main = memoryFilePath(bot.id, "MEMORY.md");
    await mkdir(join(main, ".."), { recursive: true });
    await writeFile(main, "- a\n");
    const ledger = new GivenLedger(join(home, "given-multi.json"));
    await ledger.peek("chat-m", bot);
    const v1 = { ...bot, soul: "Version one." };

    const [windowA, windowB, windowC] = await Promise.all([
      ledger.peek("chat-m", v1),
      ledger.peek("chat-m", v1),
      ledger.peek("chat-m", v1),
    ]);
    expect(windowA.note).toBe(windowB.note);
    expect(windowA.note).toBe(windowC.note);
    expect(windowA.token).toBe(windowB.token);
    expect(windowA.token).toBe(windowC.token);

    expect(await ledger.ack("chat-m", windowA.token!)).toBe(true);
    // 另一个窗口稍后确认同一个 token：幂等忽略，不会重复推进。
    expect(await ledger.ack("chat-m", windowB.token!)).toBe(false);
    expect(await ledger.ack("chat-m", windowC.token!)).toBe(false);
    expect(await ledger.peek("chat-m", v1)).toEqual({ note: null, token: null });

    // 窗口 A 取了 v2 未确认，期间人设又变为 v3，窗口 B 取到 v3 并确认。
    const v2 = { ...bot, soul: "Version two." };
    const v3 = { ...bot, soul: "Version three." };
    const stale = await ledger.peek("chat-m", v2);
    const fresh = await ledger.peek("chat-m", v3);
    expect(fresh.note).toContain("Version three.");
    expect(fresh.token).not.toBe(stale.token);
    expect(await ledger.ack("chat-m", fresh.token!)).toBe(true);
    // 窗口 A 迟到的旧 token 确认被忽略，账本不会回退到 v2。
    expect(await ledger.ack("chat-m", stale.token!)).toBe(false);
    expect(await ledger.peek("chat-m", v3)).toEqual({ note: null, token: null });
  });

  it("未确认的 pending 在回合结束吸收记忆时保留，ack 后才清空", async () => {
    const { GivenLedger } = await import("../../server/bots/given-ledger");
    const { memoryFilePath } = await import("../../server/bots/memory");
    const bot = makeBot({ id: "bot-pending-absorb", soul: "Be brief." });
    const main = memoryFilePath(bot.id, "MEMORY.md");
    await mkdir(join(main, ".."), { recursive: true });
    await writeFile(main, "- a\n");
    const ledger = new GivenLedger(join(home, "given-pending-absorb.json"));
    await ledger.peek("chat-pa", bot);
    const changed = { ...bot, soul: "Pending soul." };
    const first = await ledger.peek("chat-pa", changed);
    expect(first.token).toBeTruthy();

    // 回合结束吸收记忆：存在未确认 pending 时不推进账本，也不丢弃 pending。
    await ledger.absorbMemory("chat-pa", changed);
    const retry = await ledger.peek("chat-pa", changed);
    expect(retry).toEqual(first);

    // 回合中记忆又有新变化：下一次 peek 基于旧 given 生成新提示并替换 pending。
    await writeFile(main, "- a\n- b\n");
    await ledger.absorbMemory("chat-pa", changed);
    const next = await ledger.peek("chat-pa", changed);
    expect(next.note).toContain("Pending soul.");
    expect(next.note).toContain("was changed outside this chat");
    expect(next.token).toBeTruthy();
    expect(next.token).not.toBe(first.token);
    expect(await ledger.ack("chat-pa", first.token!)).toBe(false);
    expect(await ledger.ack("chat-pa", next.token!)).toBe(true);
    expect(await ledger.peek("chat-pa", changed)).toEqual({ note: null, token: null });
  });

  it("未确认的上下文更新在账本重启后仍然可读", async () => {
    const { GivenLedger } = await import("../../server/bots/given-ledger");
    const { memoryFilePath } = await import("../../server/bots/memory");
    const bot = makeBot({ id: "bot-restart-pending", soul: "Be brief." });
    const main = memoryFilePath(bot.id, "MEMORY.md");
    await mkdir(join(main, ".."), { recursive: true });
    await writeFile(main, "- a\n");
    const path = join(home, "given-restart-pending.json");
    const ledger = new GivenLedger(path);
    await ledger.peek("chat-r", bot);
    const changed = { ...bot, soul: "Restarted soul." };
    const first = await ledger.peek("chat-r", changed);
    expect(first.token).toBeTruthy();
    // 重启后再次读取：变化尚未确认，仍返回同一段提示与 token。
    const restarted = new GivenLedger(path);
    const retry = await restarted.peek("chat-r", changed);
    expect(retry.note).toBe(first.note);
    expect(retry.token).toBe(first.token);
    expect(await restarted.ack("chat-r", retry.token!)).toBe(true);
    expect(await restarted.peek("chat-r", changed)).toEqual({ note: null, token: null });
  });
});

describe("上下文更新的发送确认（outbox）", () => {
  let home: string;
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "paseo-bots-outbox-given-"));
    process.env.PASEO_HOME = home;
  });
  afterAll(async () => {
    delete process.env.PASEO_HOME;
    await rm(home, { recursive: true, force: true });
  });

  async function setupChat(id: string) {
    const { GivenLedger } = await import("../../server/bots/given-ledger");
    const { memoryFilePath } = await import("../../server/bots/memory");
    const { deliverOutgoing, clearSentAttachments } =
      await import("../../client/bots/chat/session/outbox");
    clearSentAttachments();
    const bot = makeBot({ id: `bot-${id}`, soul: "Be brief." });
    const main = memoryFilePath(bot.id, "MEMORY.md");
    await mkdir(join(main, ".."), { recursive: true });
    await writeFile(main, "- a\n");
    const ledger = new GivenLedger(join(home, `given-${id}.json`));
    await ledger.peek("chat-o", bot);
    const changed = { ...bot, soul: "Updated soul." };
    return { ledger, changed, deliverOutgoing };
  }

  function fakeApi(send: (text: string) => Promise<void>): PaseoApi {
    return {
      agents: { ref: () => ({ send }) },
    } as unknown as PaseoApi;
  }

  it("发送失败不推进账本，重试仍附带提示；确认成功后不再重复", async () => {
    const { ledger, changed, deliverOutgoing } = await setupChat("retry");
    const texts: string[] = [];
    let failNext = true;
    const api = fakeApi(async (text) => {
      if (failNext) {
        failNext = false;
        throw new Error("offline");
      }
      texts.push(text);
    });
    const ack = vi.fn(async (agentId: string, token: string) => {
      await ledger.ack(agentId, token);
    });
    const base = {
      api,
      agentId: "chat-o",
      sessionKey: "chat-o",
      isLocal: true,
      sendBehavior: "steer" as const,
      onStart: async () => {},
      contextNote: () => ledger.peek("chat-o", changed),
      contextNoteAck: ack,
    };

    await expect(
      deliverOutgoing({ ...base, message: { text: "first", attachments: [] } }),
    ).rejects.toThrow("offline");
    expect(texts).toHaveLength(0);
    expect(ack).not.toHaveBeenCalled();

    await deliverOutgoing({ ...base, message: { text: "second", attachments: [] } });
    expect(texts[0]).toContain(CONTEXT_NOTE_START);
    expect(texts[0]).toContain("Updated soul.");
    expect(texts[0]!.endsWith("second")).toBe(true);
    expect(ack).toHaveBeenCalledTimes(1);

    // 已确认后不再附带、不再重复确认。
    await deliverOutgoing({ ...base, message: { text: "third", attachments: [] } });
    expect(texts[1]).toBe("third");
    expect(ack).toHaveBeenCalledTimes(1);
  });

  it("取上下文更新超时仍正常发送且不确认，下一条消息补上提示", async () => {
    const { ledger, changed, deliverOutgoing } = await setupChat("timeout");
    const texts: string[] = [];
    const api = fakeApi(async (text) => {
      texts.push(text);
    });
    const ack = vi.fn(async (agentId: string, token: string) => {
      await ledger.ack(agentId, token);
    });
    const base = {
      api,
      agentId: "chat-o",
      sessionKey: "chat-o",
      isLocal: true,
      sendBehavior: "steer" as const,
      onStart: async () => {},
    };

    // 第一次取上下文更新卡住超过超时时间：照常发送纯用户消息，不确认账本。
    await deliverOutgoing({
      ...base,
      message: { text: "no-wait", attachments: [] },
      contextNote: () => new Promise(() => {}),
      contextNoteAck: ack,
    });
    expect(texts[0]).toBe("no-wait");
    expect(ack).not.toHaveBeenCalled();

    // 下一条消息正常取回仍未确认的提示并附带发送。
    await deliverOutgoing({
      ...base,
      message: { text: "with-note", attachments: [] },
      contextNote: () => ledger.peek("chat-o", changed),
      contextNoteAck: ack,
    });
    expect(texts[1]).toContain(CONTEXT_NOTE_START);
    expect(texts[1]!.endsWith("with-note")).toBe(true);
    expect(ack).toHaveBeenCalledTimes(1);
  });

  it("ack 失败不影响消息成功发送，下一条消息会再次附带提示", async () => {
    const { ledger, changed, deliverOutgoing } = await setupChat("ack-fail");
    const texts: string[] = [];
    const api = fakeApi(async (text) => {
      texts.push(text);
    });
    let failAck = true;
    const ack = async (agentId: string, token: string) => {
      if (failAck) {
        failAck = false;
        throw new Error("ack failed");
      }
      await ledger.ack(agentId, token);
    };
    const base = {
      api,
      agentId: "chat-o",
      sessionKey: "chat-o",
      isLocal: true,
      sendBehavior: "steer" as const,
      onStart: async () => {},
      contextNote: () => ledger.peek("chat-o", changed),
      contextNoteAck: ack,
    };

    await deliverOutgoing({ ...base, message: { text: "one", attachments: [] } });
    expect(texts[0]).toContain(CONTEXT_NOTE_START);
    // 账本未推进：第二条消息再次带上提示，这次确认成功。
    await deliverOutgoing({ ...base, message: { text: "two", attachments: [] } });
    expect(texts[1]).toContain(CONTEXT_NOTE_START);
    expect(texts[1]!.endsWith("two")).toBe(true);
    await deliverOutgoing({ ...base, message: { text: "three", attachments: [] } });
    expect(texts[2]).toBe("three");
  });
});
