import { describe, expect, it, vi } from "vitest";
import { raceAbort, TimelineWalkError, walkTimelineBackwards } from "./timeline";

describe("walkTimelineBackwards", () => {
  it("freezes tail maxSeq and deduplicates overlapping entries across pages", async () => {
    const pages = [
      {
        epoch: "e1",
        window: { maxSeq: 5 },
        hasOlder: true,
        startCursor: { seq: 3 },
        staleCursor: false,
        gap: false,
        entries: [
          { seqStart: 6, item: { type: "user_message", text: "new turn" } },
          { seqStart: 5, item: { type: "user_message", text: "p1" } },
          { seqStart: 3, item: { type: "assistant_message", text: "a1" } },
        ],
      },
      {
        epoch: "e1",
        window: { maxSeq: 6 },
        hasOlder: false,
        startCursor: null,
        staleCursor: false,
        gap: false,
        entries: [
          { seqStart: 3, item: { type: "assistant_message", text: "duplicate" } },
          { seqStart: 1, item: { type: "user_message", text: "oldest" } },
        ],
      },
    ];
    const refetch = vi.fn(async () => pages.shift()!);
    const seen: number[] = [];
    const result = await walkTimelineBackwards(
      { refetch } as never,
      { signal: new AbortController().signal, projection: "canonical", freezeTail: true },
      (page) => {
        for (const entry of page.entries) seen.push(entry.seqStart);
      },
    );
    expect(result).toEqual({ epoch: "e1", through: 5, hasOlder: false });
    expect(seen).toEqual([5, 3, 1]);
  });

  it("throws structured errors on epoch change and stalled cursor", async () => {
    const epochChanged = vi
      .fn()
      .mockResolvedValueOnce({
        epoch: "e1",
        window: { maxSeq: 2 },
        hasOlder: true,
        startCursor: { seq: 1 },
        entries: [{ seqStart: 2 }],
      })
      .mockResolvedValueOnce({
        epoch: "e2",
        window: { maxSeq: 2 },
        hasOlder: false,
        startCursor: null,
        entries: [{ seqStart: 1 }],
      });
    await expect(
      walkTimelineBackwards(
        { refetch: epochChanged } as never,
        { signal: new AbortController().signal },
        () => {},
      ),
    ).rejects.toMatchObject({ name: "TimelineWalkError", code: "incomplete" });

    const stuck = vi.fn().mockResolvedValue({
      epoch: "e1",
      window: { maxSeq: 2 },
      hasOlder: true,
      startCursor: { seq: 2 },
      entries: [{ seqStart: 2 }],
    });
    try {
      await walkTimelineBackwards(
        { refetch: stuck } as never,
        { signal: new AbortController().signal },
        () => {},
      );
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(TimelineWalkError);
      expect((error as TimelineWalkError).code).toBe("noProgress");
    }
  });

  it("rejects page.reset, stalled first-page cursor, and honors maxPages", async () => {
    await expect(
      walkTimelineBackwards(
        {
          refetch: vi.fn().mockResolvedValue({
            epoch: "e1",
            reset: true,
            hasOlder: false,
            entries: [],
          }),
        } as never,
        { signal: new AbortController().signal },
        () => {},
      ),
    ).rejects.toMatchObject({ code: "incomplete" });

    await expect(
      walkTimelineBackwards(
        {
          refetch: vi.fn().mockResolvedValue({
            epoch: "e1",
            hasOlder: true,
            startCursor: { seq: 10 },
            entries: [{ seqStart: 5 }],
          }),
        } as never,
        { signal: new AbortController().signal },
        () => {},
      ),
    ).rejects.toMatchObject({ code: "noProgress" });

    await expect(
      walkTimelineBackwards(
        {
          refetch: vi.fn().mockResolvedValue({
            epoch: "e1",
            hasOlder: true,
            startCursor: null,
            entries: [{ seqStart: 5 }],
          }),
        } as never,
        { signal: new AbortController().signal },
        () => {},
      ),
    ).rejects.toMatchObject({ code: "noProgress" });

    const refetch = vi
      .fn()
      .mockResolvedValueOnce({
        epoch: "e1",
        hasOlder: true,
        startCursor: { seq: 2 },
        entries: [{ seqStart: 3 }, { seqStart: 2 }],
      })
      .mockResolvedValueOnce({
        epoch: "e1",
        hasOlder: true,
        startCursor: { seq: 1 },
        entries: [{ seqStart: 1 }],
      });
    const limited = await walkTimelineBackwards(
      { refetch } as never,
      { signal: new AbortController().signal, maxPages: 1 },
      () => {},
    );
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(limited.hasOlder).toBe(true);
  });

  it("raceAbort swallows late rejection when signal is already aborted or aborts mid-flight", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const aborted = new AbortController();
      aborted.abort();
      const alreadyRejected = Promise.reject(new Error("late failure 1"));
      await expect(
        raceAbort(alreadyRejected, aborted.signal, () => new Error("canceled")),
      ).rejects.toThrow("canceled");

      const mid = new AbortController();
      let rejectPending!: (reason?: unknown) => void;
      const pending = new Promise<string>((_resolve, reject) => {
        rejectPending = reject;
      });
      const racing = raceAbort(pending, mid.signal, () => new Error("canceled mid"));
      mid.abort();
      rejectPending(new Error("late failure 2"));
      await expect(racing).rejects.toThrow("canceled mid");
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
