import { expect, it, vi } from "vitest";
import type { PluginComposer } from "@getpaseo/plugin/client";
import { MAX_RAW_CHARS, type EnhanceResult } from "../../shared/prompt-enhancement";
import { enhanceProblem, enhanceProblemMessage, submitEnhanceIntent } from "./intent";
import { createEnhanceSession } from "./session";

function composer(prompt: string) {
  let current = prompt;
  return {
    context: "agent" as const,
    get prompt() {
      return current;
    },
    setPrompt: vi.fn((next: string) => {
      current = next;
    }),
  } as unknown as PluginComposer & { prompt: string; setPrompt: ReturnType<typeof vi.fn> };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

it("validates empty and overlong input in one place", () => {
  expect(enhanceProblem("  ")).toBe("empty");
  expect(enhanceProblem("x".repeat(MAX_RAW_CHARS + 1))).toBe("tooLong");
  expect(enhanceProblem("ok")).toBeUndefined();
  expect(enhanceProblemMessage("en-US", "tooLong")).toContain(String(MAX_RAW_CHARS));
});

it("runs /enhance with trimmed args and uses them as the text Undo restores", async () => {
  const target = composer("");
  const rpc = vi.fn(async (_input: unknown) => ({ enhanced: "enhanced", applied: true as const }));
  const session = createEnhanceSession({ rpc, getComposer: () => target });
  const notices: [string, string][] = [];
  await submitEnhanceIntent(
    { kind: "slash", args: "  原始诉求  " },
    {
      session,
      locale: "zh-CN",
      scope: { agentId: "a1", workspaceId: "w1" },
      notify: (level, message) => notices.push([level, message]),
    },
  );
  expect(rpc).toHaveBeenCalledWith({ raw: "原始诉求", agentId: "a1", workspaceId: "w1" });
  expect(target.prompt).toBe("enhanced");
  expect(notices).toEqual([]);
  expect(session.undo()).toEqual({ kind: "restored" });
  expect(target.prompt).toBe("原始诉求");
});

it("waits for the slash host to clear the composer before starting the request", async () => {
  const target = composer("宿主已清空的文本");
  const order: string[] = [];
  const session = createEnhanceSession({
    rpc: async () => {
      order.push("rpc");
      return { enhanced: "enhanced", applied: true };
    },
    getComposer: () => target,
  });
  await submitEnhanceIntent(
    { kind: "slash", args: "args" },
    {
      session,
      locale: "zh-CN",
      beforeRun: async () => {
        order.push("before");
      },
      notify: vi.fn(),
    },
  );
  expect(order).toEqual(["before", "rpc"]);
});

it("reports a stale slash result as an error notice", async () => {
  const target = composer("");
  const pending = deferred<EnhanceResult>();
  const session = createEnhanceSession({ rpc: () => pending.promise, getComposer: () => target });
  const notices: [string, string][] = [];
  const running = submitEnhanceIntent(
    { kind: "slash", args: "args" },
    { session, locale: "en-US", notify: (level, message) => notices.push([level, message]) },
  );
  await Promise.resolve();
  await Promise.resolve();
  target.setPrompt("用户在等结果时打的字");
  pending.resolve({ enhanced: "enhanced", applied: true });
  await running;
  expect(notices).toHaveLength(1);
  expect(notices[0][0]).toBe("error");
  expect(notices[0][1]).toContain("prompt changed");
  expect(target.prompt).toBe("用户在等结果时打的字");
});

it("maps an equivalent result to an info notice and a failure to an error notice", async () => {
  const equivalent = composer("原文");
  const equivalentSession = createEnhanceSession({
    rpc: async () => ({ enhanced: "原文", applied: false, reason: { code: "equivalent" } }),
    getComposer: () => equivalent,
  });
  const notices: [string, string][] = [];
  await submitEnhanceIntent(
    { kind: "button", prompt: "原文" },
    {
      session: equivalentSession,
      locale: "zh-CN",
      notify: (level, message) => notices.push([level, message]),
    },
  );
  expect(notices[0][0]).toBe("info");

  const failed = composer("原文");
  const failedSession = createEnhanceSession({
    rpc: async () => ({ enhanced: "原文", applied: false, reason: { code: "notConfigured" } }),
    getComposer: () => failed,
  });
  const errors: [string, string][] = [];
  await submitEnhanceIntent(
    { kind: "button", prompt: "原文" },
    {
      session: failedSession,
      locale: "zh-CN",
      notify: (level, message) => errors.push([level, message]),
    },
  );
  expect(errors[0][0]).toBe("error");
});

it("keeps a stale button result silent because the user kept typing", async () => {
  const target = composer("原文");
  const pending = deferred<EnhanceResult>();
  const session = createEnhanceSession({ rpc: () => pending.promise, getComposer: () => target });
  const notices: [string, string][] = [];
  const running = submitEnhanceIntent(
    { kind: "button", prompt: "原文" },
    { session, locale: "zh-CN", notify: (level, message) => notices.push([level, message]) },
  );
  await Promise.resolve();
  await Promise.resolve();
  target.setPrompt("改了");
  pending.resolve({ enhanced: "enhanced", applied: true });
  await running;
  expect(notices).toEqual([]);
  expect(target.prompt).toBe("改了");
});

it("rejects an empty or overlong intent with the shared message without calling the rpc", async () => {
  const target = composer("原文");
  const rpc = vi.fn(async () => ({ enhanced: "enhanced", applied: true as const }));
  const session = createEnhanceSession({ rpc, getComposer: () => target });
  const notices: [string, string][] = [];
  await submitEnhanceIntent(
    { kind: "slash", args: "   " },
    { session, locale: "zh-CN", notify: (level, message) => notices.push([level, message]) },
  );
  await submitEnhanceIntent(
    { kind: "slash", args: "x".repeat(MAX_RAW_CHARS + 1) },
    { session, locale: "zh-CN", notify: (level, message) => notices.push([level, message]) },
  );
  expect(notices).toEqual([
    ["error", "用法：/enhance <原始提示词>"],
    ["error", `提示词最多 ${MAX_RAW_CHARS} 个字符`],
  ]);
  expect(rpc).not.toHaveBeenCalled();
});
