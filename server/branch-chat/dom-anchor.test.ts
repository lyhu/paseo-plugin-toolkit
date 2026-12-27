import { describe, expect, it } from "vitest";
import { resolveDomReplyAnchor, type ReplyAnchorEntry } from "./dom-anchor";

const reply = (seqStart: number, text: string, messageId?: string): ReplyAnchorEntry => ({
  seqStart,
  item: { type: "assistant_message", text, ...(messageId ? { messageId } : {}) },
});
const user = (seqStart: number, text: string): ReplyAnchorEntry => ({
  seqStart,
  item: { type: "user_message", text },
});

const LONG_A = `第一条回复：${"甲".repeat(60)}，包含 [链接](https://example.com) 与 **加粗**。`;
const LONG_B = `第二条回复：${"乙".repeat(60)}`;

describe("resolveDomReplyAnchor", () => {
  it("按行 id 命中 messageId，分段时取该消息的最后一段", () => {
    const entries = [
      user(0, "问"),
      reply(1, "前半", "m1"),
      reply(3, "后半", "m1"),
      reply(5, "下一条", "m2"),
    ];
    expect(resolveDomReplyAnchor(entries, { rowId: "m1" })).toEqual({ ok: true, throughSeq: 3 });
    expect(resolveDomReplyAnchor(entries, { rowId: "m1:segment:abc" })).toEqual({
      ok: true,
      throughSeq: 3,
    });
  });

  it("行 id 为前端临时 id 时按可见文本前缀兜底，忽略 Markdown 标记与链接地址", () => {
    const entries = [user(0, "问"), reply(1, LONG_A), user(2, "再问"), reply(3, LONG_B)];
    const visible = `第一条回复：${"甲".repeat(60)}，包含 链接 与 加粗。`;
    expect(resolveDomReplyAnchor(entries, { rowId: "assistant_1_x_0", text: visible })).toEqual({
      ok: true,
      throughSeq: 1,
    });
  });

  it("短回复要求全文一致，重复时拒绝", () => {
    const entries = [reply(1, "好的。"), reply(3, "好的！"), reply(5, "收到")];
    expect(resolveDomReplyAnchor(entries, { rowId: "tmp", text: "收到" })).toEqual({
      ok: true,
      throughSeq: 5,
    });
    expect(resolveDomReplyAnchor(entries, { rowId: "tmp", text: "好的" })).toEqual({
      ok: false,
      reason: "ambiguous",
    });
  });

  it("找不到时返回 missing", () => {
    const entries = [reply(1, LONG_A, "m1")];
    expect(resolveDomReplyAnchor(entries, { rowId: "gone" })).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(
      resolveDomReplyAnchor(entries, { rowId: "gone", text: "完全不同的内容".repeat(10) }),
    ).toEqual({ ok: false, reason: "missing" });
  });
});
