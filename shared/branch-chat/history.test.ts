import { describe, expect, it } from "vitest";
import {
  buildBranchContext,
  collectBranchMessages,
  fitDisplayText,
  selectDisplayMessages,
  type BranchSourceEntry,
} from "./history";

const user = (seqStart: number, text: string): BranchSourceEntry => ({
  seqStart,
  item: { type: "user_message", text },
});
const assistant = (seqStart: number, text: string): BranchSourceEntry => ({
  seqStart,
  item: { type: "assistant_message", text },
});

describe("collectBranchMessages", () => {
  it("按 seq 排序提取用户与助手文本，忽略工具调用、空文本与重复页", () => {
    const entries: BranchSourceEntry[] = [
      assistant(4, "回答二"),
      user(3, "问题二"),
      { seqStart: 2, item: { type: "tool_call", text: "ls" } },
      assistant(1, "回答一"),
      user(0, "问题一"),
      user(5, "   "),
      user(3, "问题二"),
    ];
    expect(collectBranchMessages(entries)).toEqual([
      { role: "user", text: "问题一" },
      { role: "assistant", text: "回答一" },
      { role: "user", text: "问题二" },
      { role: "assistant", text: "回答二" },
    ]);
  });

  it("展开来源分支继承的 Toolkit 消息，支持多级分支；忽略其他插件与分隔标记", () => {
    const entries: BranchSourceEntry[] = [
      {
        seqStart: 0,
        item: {
          type: "plugin",
          pluginId: "toolkit",
          kind: "branch-message",
          data: { branchId: "b", role: "user", text: "继承的问题" },
        },
      },
      {
        seqStart: 1,
        item: {
          type: "plugin",
          pluginId: "toolkit",
          kind: "branch-marker",
          data: { branchId: "b", variant: "continue" },
        },
      },
      {
        seqStart: 2,
        item: {
          type: "plugin",
          pluginId: "other",
          kind: "branch-message",
          data: { branchId: "b", role: "user", text: "别的插件" },
        },
      },
      user(3, "新问题"),
    ];
    expect(collectBranchMessages(entries)).toEqual([
      { role: "user", text: "继承的问题" },
      { role: "user", text: "新问题" },
    ]);
  });
});

describe("fitDisplayText", () => {
  it("未超预算时原样返回", () => {
    expect(fitDisplayText("hello", 100)).toEqual({ text: "hello", truncated: false });
  });

  it("按 JSON 序列化后的 UTF-8 字节截断", () => {
    const result = fitDisplayText("中".repeat(100), 32);
    expect(result.truncated).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(result.text)).length).toBeLessThanOrEqual(32);
    expect(result.text).toBe("中".repeat(10));
  });

  it("不在代理对中间截断", () => {
    const result = fitDisplayText("😀".repeat(10), 2 + 4 * 2 + 1);
    expect(result.text).toBe("😀😀");
    expect(result.text.length % 2).toBe(0);
  });
});

describe("selectDisplayMessages", () => {
  it("超出上限时只保留最近的消息", () => {
    const messages = Array.from({ length: 5 }, (_, i) => ({
      role: "user" as const,
      text: String(i),
    }));
    const result = selectDisplayMessages(messages, 3);
    expect(result.omitted).toBe(2);
    expect(result.shown.map((m) => m.text)).toEqual(["2", "3", "4"]);
    expect(selectDisplayMessages(messages, 10).omitted).toBe(0);
  });
});

describe("buildBranchContext", () => {
  it("沿用原生 chat-history-summary 格式并标注来源", () => {
    const context = buildBranchContext({
      messages: [
        { role: "user", text: "问" },
        { role: "assistant", text: "答" },
      ],
      sourceTitle: "原会话",
      cwd: "/repo",
    });
    expect(context).toContain("<chat-history-summary>");
    expect(context).toContain("Source agent: 原会话");
    expect(context).toContain("Source directory: /repo");
    expect(context).toContain("[User] 问\n[Assistant] 答");
    expect(context.endsWith("</chat-history-summary>")).toBe(true);
  });

  it("超出预算时优先保留最近的消息，且不超过字符上限", () => {
    const messages = Array.from({ length: 50 }, (_, i) => ({
      role: "user" as const,
      text: `${i}:${"x".repeat(100)}`,
    }));
    const context = buildBranchContext({ messages, maxChars: 2_000 });
    expect(context.length).toBeLessThanOrEqual(2_000);
    expect(context).toContain("[Earlier chat history omitted]");
    expect(context).toContain("49:");
    expect(context).not.toContain("[User] 0:");
  });

  it("单条超长消息保留首尾", () => {
    const text = `HEAD${"y".repeat(5_000)}TAIL`;
    const context = buildBranchContext({ messages: [{ role: "user", text }], maxChars: 1_500 });
    expect(context.length).toBeLessThanOrEqual(1_500);
    expect(context).toContain("[Message truncated]");
    expect(context).toContain("HEAD");
    expect(context).toContain("TAIL");
  });
});
