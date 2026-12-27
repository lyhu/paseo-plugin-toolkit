import { describe, expect, it, vi } from "vitest";
import { readPredictionHistory } from "./history";

interface Entry {
  seqStart: number;
  item: { type: string; text?: string };
}

function page(
  entries: Entry[],
  options: { older?: boolean; maxSeq?: number; cursor?: number | null } = {},
) {
  return {
    epoch: "e",
    reset: false,
    staleCursor: false,
    gap: false,
    error: null,
    window: { maxSeq: options.maxSeq ?? 100 },
    hasOlder: options.older ?? false,
    startCursor:
      options.cursor === undefined
        ? null
        : options.cursor === null
          ? null
          : { seq: options.cursor },
    entries,
  };
}

const message = (seq: number, type: "user_message" | "assistant_message", text: string): Entry => ({
  seqStart: seq,
  item: { type, text },
});

describe("composer prediction history", () => {
  it("walks backwards through the current thread and keeps user/assistant text in order", async () => {
    const refetch = vi
      .fn()
      .mockResolvedValueOnce(
        page(
          [
            message(6, "user_message", " 最新问题 "),
            message(5, "assistant_message", "最新回答"),
            { seqStart: 4, item: { type: "tool_call" } },
          ],
          { older: true, cursor: 2, maxSeq: 6 },
        ),
      )
      .mockResolvedValueOnce(
        page([message(2, "user_message", "旧问题"), message(1, "assistant_message", "旧回答")]),
      );
    const result = await readPredictionHistory({ refetch } as never, new AbortController().signal);
    expect(result).toEqual([
      { role: "assistant", text: "旧回答" },
      { role: "user", text: "旧问题" },
      { role: "assistant", text: "最新回答" },
      { role: "user", text: "最新问题" },
    ]);
    expect(refetch).toHaveBeenCalledTimes(2);
    expect(refetch.mock.calls[0]![0]).toMatchObject({
      direction: "tail",
      limit: 100,
      projection: "canonical",
    });
    expect(refetch.mock.calls[1]![0]).toMatchObject({
      direction: "before",
      cursor: { seq: 2 },
      projection: "canonical",
    });
  });

  it("drops empty messages and non-conversation items", async () => {
    const refetch = vi
      .fn()
      .mockResolvedValue(
        page([
          message(4, "user_message", "   "),
          { seqStart: 3, item: { type: "reasoning", text: "思考" } },
          { seqStart: 2, item: { type: "tool_result", text: "结果" } },
          message(1, "assistant_message", "保留"),
        ]),
      );
    const result = await readPredictionHistory({ refetch } as never, new AbortController().signal);
    expect(result).toEqual([{ role: "assistant", text: "保留" }]);
  });

  it("keeps only the newest 24 messages", async () => {
    const entries = Array.from({ length: 30 }, (_, index) =>
      message(30 - index, "user_message", `消息${30 - index}`),
    );
    const refetch = vi.fn().mockResolvedValue(page(entries));
    const result = await readPredictionHistory({ refetch } as never, new AbortController().signal);
    expect(result).toHaveLength(24);
    expect(result[0]!.text).toBe("消息7");
    expect(result[23]!.text).toBe("消息30");
  });

  it("keeps the newest 24 messages when the page is in ascending seq order", async () => {
    // Paseo 的分页条目按 seq 升序返回（startCursor 指向最早一条）。
    const entries = Array.from({ length: 40 }, (_, index) =>
      message(
        index + 1,
        index % 2 === 0 ? "user_message" : "assistant_message",
        `消息${index + 1}`,
      ),
    );
    const refetch = vi.fn().mockResolvedValue(page(entries, { maxSeq: 40 }));
    const result = await readPredictionHistory({ refetch } as never, new AbortController().signal);
    expect(result).toHaveLength(24);
    expect(result[0]!.text).toBe("消息17");
    expect(result[23]!.text).toBe("消息40");
  });

  it("spends the character budget on the newest messages of an ascending page", async () => {
    const entries = Array.from({ length: 5 }, (_, index) =>
      message(index + 1, "user_message", `${index + 1}${"长".repeat(7_999)}`),
    );
    const refetch = vi
      .fn()
      .mockResolvedValueOnce(page(entries, { older: true, cursor: 1, maxSeq: 5 }));
    const result = await readPredictionHistory({ refetch } as never, new AbortController().signal);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(result.map((item) => item.text[0])).toEqual(["3", "4", "5"]);
  });

  it("truncates a single oversized message", async () => {
    const refetch = vi
      .fn()
      .mockResolvedValue(page([message(1, "user_message", "长".repeat(9000))]));
    const result = await readPredictionHistory({ refetch } as never, new AbortController().signal);
    expect(result).toHaveLength(1);
    expect(result[0]!.text).toContain("内容过长已截断");
    expect(result[0]!.text.length).toBeLessThan(9000);
  });

  it("stops following pagination when the model context budget is full", async () => {
    const entries = Array.from({ length: 3 }, (_, index) =>
      message(3 - index, "user_message", "长".repeat(8000)),
    );
    const refetch = vi
      .fn()
      .mockResolvedValueOnce(page(entries, { older: true, cursor: 1, maxSeq: 3 }));
    const result = await readPredictionHistory({ refetch } as never, new AbortController().signal);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((item) => item.text.length <= 8000)).toBe(true);
  });

  it("does not fetch when already aborted", async () => {
    const refetch = vi.fn();
    const controller = new AbortController();
    controller.abort();
    await expect(
      readPredictionHistory({ refetch } as never, controller.signal),
    ).rejects.toMatchObject({ code: "canceled" });
    expect(refetch).not.toHaveBeenCalled();
  });
});
