import { describe, expect, it, vi } from "vitest";
import { createCompactActivity } from "./register";

vi.mock("./activity", () => ({
  ColorfulReasoning: () => null,
  ColorfulToolCall: () => null,
}));

vi.mock("./image-sizer", () => ({
  setupNaturalImageSizing: () => () => undefined,
}));

describe("createCompactActivity", () => {
  it("disposes registered removers sequentially and continues on error", async () => {
    const order: string[] = [];
    const makeAsyncRemover =
      (id: string, fail = false) =>
      async () => {
        order.push(`start:${id}`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push(`end:${id}`);
        if (fail) throw new Error(`remove failed: ${id}`);
      };

    let idx = 0;
    const client = {
      addTimelineTransformer: vi.fn(() => makeAsyncRemover(`t${++idx}`, idx === 2)),
      addTimelineRenderer: vi.fn(() => makeAsyncRemover(`r${++idx}`)),
    };

    const compact = createCompactActivity(client as never);
    compact.apply("folded");
    await compact.dispose();

    expect(order).toEqual([
      "start:t1",
      "end:t1",
      "start:t2",
      "end:t2",
      "start:t3",
      "end:t3",
      "start:t4",
      "end:t4",
      "start:r5",
      "end:r5",
      "start:r6",
      "end:r6",
    ]);
  });
});
