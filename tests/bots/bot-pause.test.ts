import { describe, expect, it } from "vitest";
import { resolveTarget } from "../../server/bots/tools/bots";
import { routineAttention } from "../../shared/bots/routines";
import { makeBot } from "./helpers";

describe("paused bots", () => {
  const caller = (bots: ReturnType<typeof makeBot>[]) =>
    ({ bot: bots[0]!, host: { bots: async () => bots } }) as never;

  it("refuses requests to a paused bot with a reason", async () => {
    const me = makeBot({ id: "bot-me", name: "Me" });
    const paused = makeBot({ id: "bot-p", name: "Scout", paused: true });
    await expect(resolveTarget(caller([me, paused]), "Scout", "handoff")).rejects.toThrow(
      "Scout is paused by the user",
    );
    const active = makeBot({ id: "bot-a", name: "Scout" });
    expect((await resolveTarget(caller([me, active]), "Scout", "handoff")).id).toBe("bot-a");
  });

  it("doesn't count paused skips as failures or missed runs", () => {
    const routine = { enabled: true } as never;
    expect(
      routineAttention(routine, [
        { status: "failed" },
        { status: "failed" },
        { status: "failed" },
        { status: "skipped-paused" },
      ]),
    ).toBe("3 failures in a row");
  });
});
