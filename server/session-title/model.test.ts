import { expect, it, vi } from "vitest";
import { analyzeConversation, titleContext } from "./model";
import { titleLength, validTitle } from "../../shared/session-title/contracts";
import type { History, HistoryMessage } from "./history";
import { ProviderFailure } from "../../shared/models/failure";
const history: History = {
  epoch: "e",
  through: 1,
  fingerprint: "f",
  messages: [{ role: "user", text: "A".repeat(40000), seq: 1, key: "1" }],
};
const output = (title: string) => ({
  content: JSON.stringify({
    summary: "保留最初的业务目标、关键决策和待办",
    title,
    changed: false,
    reason: "同一目标的细化",
  }),
});
it.each([1, 100, 1000])("bounds model work for %i long user turns", async (turns) => {
  const complete = vi.fn().mockResolvedValue(output("会员业务"));
  const progress = vi.fn();
  const messages = Array.from({ length: turns }, (_, index) => [
    {
      role: "user" as const,
      text: `目标${index}:` + "A".repeat(40000) + `约束${index}`,
      seq: index * 2,
      key: `u${index}`,
    },
    {
      role: "assistant" as const,
      text: "回复".repeat(10000),
      seq: index * 2 + 1,
      key: `a${index}`,
    },
  ]).flat();
  const original = messages.map((message) => message.text);
  const result = await analyzeConversation({
    history: { ...history, messages },
    previousTitle: "会员业务",
    maxLength: 30,
    client: { complete, listModels: vi.fn() },
    signal: new AbortController().signal,
    progress,
  });
  expect(complete).toHaveBeenCalledTimes(1);
  const [request, options] = complete.mock.calls[0]!;
  expect(
    request.reduce(
      (length: number, message: { content: string }) => length + message.content.length,
      0,
    ),
  ).toBeLessThanOrEqual(12000);
  expect(request[1].content).toContain("目标0:");
  expect(request[1].content).toContain(`约束${turns - 1}`);
  expect(JSON.parse(request[1].content).previousTitle).toBe("会员业务");
  expect(options.maxTokens).toBeLessThanOrEqual(4096);
  expect(options.timeoutMs).toBeLessThanOrEqual(30000);
  expect(result.changed).toBe(false);
  expect(result.summary).toContain("命名摘要（选取");
  expect(progress).toHaveBeenLastCalledWith(1, 1);
  expect(messages.map((message) => message.text)).toEqual(original);
});
it("allows reasoning tokens before title output in both generation and repair", async () => {
  // The observed spark2.6 response used 1152 reasoning tokens and 87 text tokens.
  const complete = vi.fn().mockImplementation(async (_messages, options) => {
    if (options.maxTokens < 1239) throw new ProviderFailure("truncatedOutput", "");
    return output(complete.mock.calls.length === 1 ? "超长标题" : "会员");
  });
  const result = await analyzeConversation({
    history,
    previousTitle: null,
    maxLength: 2,
    client: { complete, listModels: vi.fn() },
    signal: new AbortController().signal,
    progress: vi.fn(),
  });
  expect(result.title).toBe("会员");
  expect(complete).toHaveBeenCalledTimes(2);
});
it("repairs an overlong title once, then rejects persistent invalid output", async () => {
  const one = {
    ...history,
    messages: history.messages.map((message) => ({ ...message, text: "问题" })),
  };
  const complete = vi.fn().mockResolvedValue(output("超长标题"));
  const run = () =>
    analyzeConversation({
      history: one,
      previousTitle: null,
      maxLength: 2,
      client: { complete, listModels: vi.fn() },
      signal: new AbortController().signal,
      progress: vi.fn(),
    });
  await expect(run()).rejects.toThrow("长度限制");
  expect(complete).toHaveBeenCalledTimes(2);
  complete
    .mockReset()
    .mockResolvedValueOnce(output("超长标题"))
    .mockResolvedValueOnce(output("会员"));
  expect((await run()).title).toBe("会员");
});
it("counts visible graphemes and enforces both configured and host limits", () => {
  expect(titleLength("会员👨‍👩‍👧‍👦e\u0301")).toBe(4);
  expect(validTitle("会员👨‍👩‍👧‍👦e\u0301", 4)).toBe(true);
  expect(validTitle("A B!", 3)).toBe(false);
  expect(validTitle("换\n行", 30)).toBe(false);
  expect(validTitle("👨‍👩‍👧‍👦".repeat(30), 30)).toBe(false);
});

it("keeps short evidence intact and does not call a model for empty or canceled work", async () => {
  const complete = vi.fn().mockResolvedValue(output("会员业务"));
  const signal = new AbortController();
  const run = (messages = history.messages) =>
    analyzeConversation({
      history: { ...history, messages },
      previousTitle: null,
      maxLength: 30,
      client: { complete, listModels: vi.fn() },
      signal: signal.signal,
      progress: vi.fn(),
    });
  await expect(run([])).rejects.toThrow("没有可总结");
  expect(complete).not.toHaveBeenCalled();
  const messages = [{ ...history.messages[0]!, text: "会员续费方案" }];
  expect((await run(messages)).summary).toBe("保留最初的业务目标、关键决策和待办");
  const prompt = JSON.parse(complete.mock.calls[0]![0][1].content);
  expect(prompt.context.mode).toBe("full");
  expect(prompt.context.messages[0].text).toBe(messages[0]!.text);
  signal.abort();
  await expect(run()).rejects.toThrow("已取消");
  expect(complete).toHaveBeenCalledTimes(1);
});

it("repairs only the title without changing the original decision or summary", async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce(output("超长标题"))
    .mockResolvedValueOnce({
      content: JSON.stringify({
        summary: "错误修改的摘要",
        title: "会员",
        changed: true,
        reason: "错误修改的原因",
      }),
    });
  const result = await analyzeConversation({
    history: { ...history, messages: [{ ...history.messages[0]!, text: "问题" }] },
    previousTitle: "会员",
    maxLength: 2,
    client: { complete, listModels: vi.fn() },
    signal: new AbortController().signal,
    progress: vi.fn(),
  });
  expect(result).toEqual(JSON.parse(output("会员").content));
  expect(complete.mock.calls[1]![1]!.timeoutMs).toBeLessThanOrEqual(15000);
});

it("does not retry timeouts or invalid responses", async () => {
  const complete = vi.fn();
  const run = () =>
    analyzeConversation({
      history,
      previousTitle: null,
      maxLength: 30,
      client: { complete, listModels: vi.fn() },
      signal: new AbortController().signal,
      progress: vi.fn(),
    });
  complete.mockRejectedValueOnce(new Error("timeout"));
  await expect(run()).rejects.toThrow("timeout");
  expect(complete).toHaveBeenCalledTimes(1);
  complete.mockReset().mockResolvedValue({ content: "invalid json" });
  await expect(run()).rejects.toThrow("总结格式无效");
  expect(complete).toHaveBeenCalledTimes(1);
});

it.each([null, undefined, "", "  ", "\u200b", "!!!", "新会话", "好", "\u0000", "A".repeat(401)])(
  "repairs invalid candidate %# with a title-only reply",
  async (title) => {
    const complete = vi
      .fn()
      .mockResolvedValueOnce({
        content: JSON.stringify({ ...JSON.parse(output("初始标题").content), title }),
      })
      .mockResolvedValueOnce({ content: '{"title":"会员权益修复"}' });
    const result = await analyzeConversation({
      history,
      previousTitle: null,
      maxLength: 30,
      client: { complete, listModels: vi.fn() },
      signal: new AbortController().signal,
      progress: vi.fn(),
    });
    expect(result.title).toBe("会员权益修复");
    expect(result.changed).toBe(false);
    expect(complete).toHaveBeenCalledTimes(2);
  },
);

function conversation(rounds: number, text = "会员目标"): HistoryMessage[] {
  return Array.from({ length: rounds }, (_, index) => [
    { role: "user" as const, text: `${text}-${index}`, seq: index * 2, key: `u${index}` },
    { role: "assistant" as const, text: `结论-${index}`, seq: index * 2 + 1, key: `a${index}` },
  ]).flat();
}

it("keeps short conversations intact including assistant decisions", () => {
  const messages = conversation(20);
  const context = titleContext(messages);
  expect(context).toMatchObject({ mode: "full", omittedMessages: 0, truncatedMessages: 0 });
  expect(context.messages).toEqual(messages.map(({ role, text, seq }) => ({ role, text, seq })));
  expect(titleContext([]).messages).toEqual([]);
});

it("prioritizes original and recent user goals while sampling the middle in order", () => {
  const messages = conversation(100);
  const context = titleContext(messages);
  const users = context.messages.filter((message) => message.role === "user");
  expect(context.mode).toBe("user-focused");
  expect(users).toHaveLength(16);
  expect(users.slice(0, 2).map((message) => message.text)).toEqual(["会员目标-0", "会员目标-1"]);
  expect(users.slice(-8).map((message) => message.text)).toEqual(
    Array.from({ length: 8 }, (_, index) => `会员目标-${92 + index}`),
  );
  expect(users.slice(2, 8).every((message) => message.seq > 2 && message.seq < 184)).toBe(true);
  expect(context.messages.slice(-1)[0]?.text).toBe("结论-99");
  expect(context.omittedMessages).toBe(182);
  expect(context.messages.map((message) => message.seq)).toEqual(
    context.messages.map((message) => message.seq).sort((a, b) => a - b),
  );
});

it("clips huge individual messages at both ends and reports incomplete evidence", () => {
  const messages = conversation(1);
  messages[0]!.text = "最初目标" + "长内容".repeat(10000) + "最新约束";
  const context = titleContext(messages);
  expect(context.mode).toBe("user-focused");
  expect(context.truncatedMessages).toBe(1);
  expect(context.messages[0]!.text).toMatch(/^最初目标.*省略中间内容.*最新约束$/s);
  expect(messages[0]!.text).not.toContain("省略");
});

it.each(['\u0000\n\t"\\', "中文👨‍👩‍👧‍👦"])(
  "bounds serialized evidence for escaped and unicode text: %s",
  (text) => {
    const context = titleContext(conversation(100, text.repeat(2000)));
    expect(context.messages.filter((message) => message.role === "user")).toHaveLength(16);
    expect(JSON.stringify(context).length).toBeLessThanOrEqual(10000);
  },
);

it("handles assistant-only history with a bounded sample", () => {
  const messages = conversation(100, "A".repeat(2000))
    .filter((message) => message.role === "assistant")
    .map((message) => ({ ...message, text: "结论".repeat(1000) }));
  const context = titleContext(messages);
  expect(context.totalUserMessages).toBe(0);
  expect(context.messages).toHaveLength(16);
  expect(JSON.stringify(context).length).toBeLessThanOrEqual(10000);
});

it("always terminates under extreme reserve budget and escaped long messages", () => {
  const messages = conversation(50, '\n\t"\\长消息'.repeat(300));
  const context = titleContext(messages, 9800);
  expect(context.mode).toBe("user-focused");
  expect(context.messages.length).toBeLessThanOrEqual(18);
  expect(context.messages.every((message) => !message.text.includes("undefined"))).toBe(true);
});

it("hides obvious secrets before sending the conversation to the model", async () => {
  const complete = vi.fn().mockResolvedValue(output("配置模型"));
  await analyzeConversation({
    history: {
      ...history,
      messages: [
        { role: "user", text: "用 sk-proj-AbCdEf0123456789xyzXYZ 配置模型", seq: 1, key: "1" },
      ],
    },
    previousTitle: null,
    maxLength: 30,
    client: { complete, listModels: vi.fn() },
    signal: new AbortController().signal,
    progress: vi.fn(),
  });
  const [request] = complete.mock.calls[0]!;
  expect(JSON.stringify(request)).not.toContain("sk-proj-AbCdEf0123456789xyzXYZ");
  expect(request[1].content).toContain("[已隐藏]");
});
