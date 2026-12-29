import { describe, expect, it, vi } from "vitest";
import { BOT_LABEL } from "../../shared/bots/bot";
import { readWorkspaceQuestions } from "./workspace";

function user(seqStart: number, text: string, timestamp: string) {
  return { seqStart, timestamp, item: { type: "user_message", text } };
}

function assistant(seqStart: number, text: string, timestamp: string) {
  return { seqStart, timestamp, item: { type: "assistant_message", text } };
}

describe("工作区历史提问", () => {
  it("只读普通会话的用户提问，按时间倒序合并重复并计数", async () => {
    const list = vi.fn().mockResolvedValue({
      entries: [
        { agent: { id: "a", workspaceId: "w", lastUserMessageAt: "2025-01-03T00:00:00.000Z" } },
        { agent: { id: "b", workspaceId: "w", lastUserMessageAt: "2025-01-02T00:00:00.000Z" } },
        {
          agent: {
            id: "bot",
            workspaceId: "w",
            lastUserMessageAt: "2025-01-04T00:00:00.000Z",
            labels: { [BOT_LABEL]: "x" },
          },
        },
        {
          agent: {
            id: "bg",
            workspaceId: "w",
            lastUserMessageAt: "2025-01-04T00:00:00.000Z",
            background: true,
          },
        },
        {
          agent: { id: "other", workspaceId: "w2", lastUserMessageAt: "2025-01-04T00:00:00.000Z" },
        },
        { agent: { id: "never", workspaceId: "w", lastUserMessageAt: null } },
      ],
      pageInfo: { nextCursor: null },
    });
    const timelines: Record<string, unknown[]> = {
      a: [
        user(1, "跑一下单测", "2025-01-03T00:00:00.000Z"),
        assistant(2, "好的", "2025-01-03T00:00:01.000Z"),
        user(3, "  ", "2025-01-03T00:00:02.000Z"),
      ],
      b: [
        user(1, "跑一下 单测", "2025-01-01T00:00:00.000Z"),
        user(2, "发布 0.8.2", "2025-01-02T00:00:00.000Z"),
      ],
    };
    const ref = vi.fn((id: string) => ({
      timeline: { refetch: vi.fn().mockResolvedValue({ entries: timelines[id] ?? [] }) },
    }));
    const questions = await readWorkspaceQuestions(
      { agents: { list, ref } } as never,
      "w",
      new AbortController().signal,
    );
    expect(ref.mock.calls.map(([id]) => id)).toEqual(["a", "b"]);
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ filter: { workspaceId: "w", includeArchived: true } }),
    );
    expect(questions).toEqual([
      { text: "跑一下单测", at: "2025-01-03T00:00:00.000Z", count: 2 },
      { text: "发布 0.8.2", at: "2025-01-02T00:00:00.000Z", count: 1 },
    ]);
  });

  it("单个会话读取失败时跳过，超长提问只保留开头", async () => {
    const list = vi.fn().mockResolvedValue({
      entries: [
        { agent: { id: "a", workspaceId: "w", lastUserMessageAt: "2025-01-03T00:00:00.000Z" } },
        { agent: { id: "b", workspaceId: "w", lastUserMessageAt: "2025-01-02T00:00:00.000Z" } },
      ],
      pageInfo: {},
    });
    const ref = vi.fn((id: string) => ({
      timeline: {
        refetch:
          id === "a"
            ? vi.fn().mockRejectedValue(new Error("offline"))
            : vi.fn().mockResolvedValue({
                entries: [user(1, "x".repeat(2000), "2025-01-02T00:00:00.000Z")],
              }),
      },
    }));
    const questions = await readWorkspaceQuestions(
      { agents: { list, ref } } as never,
      "w",
      new AbortController().signal,
    );
    expect(questions).toHaveLength(1);
    expect(questions[0]!.text).toHaveLength(600);
  });
});
