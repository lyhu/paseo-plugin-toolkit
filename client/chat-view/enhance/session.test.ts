import { expect, it, vi } from "vitest";
import type { PluginComposer } from "@getpaseo/plugin/client";
import type { EnhanceRequest, EnhanceResult } from "../../../shared/chat-view/enhance";
import { createEnhanceSession } from "./session";

function composer(prompt: string) {
  let current = prompt;
  const target = {
    context: "agent" as const,
    get prompt() {
      return current;
    },
    setPrompt: vi.fn((next: string) => {
      current = next;
    }),
  };
  return target as unknown as PluginComposer & {
    prompt: string;
    setPrompt: ReturnType<typeof vi.fn>;
  };
}

function applied(enhanced = "enhanced"): EnhanceResult {
  return { enhanced, applied: true };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

it("applies a result only while the exact prompt is still the same and records Undo", async () => {
  const target = composer("加个缓存");
  const rpc = vi.fn(async (_input: EnhanceRequest) => applied());
  const session = createEnhanceSession({ rpc, getComposer: () => target });
  const outcome = await session.run();
  expect(outcome).toEqual({ kind: "applied" });
  expect(target.setPrompt).toHaveBeenCalledWith("enhanced");
  expect(session.getState()).toMatchObject({
    status: "applied",
    before: "加个缓存",
    after: "enhanced",
  });
  expect(session.view("enhanced")).toBe("applied");
  expect(session.view("加个缓存")).toBe("idle");
  expect(rpc).toHaveBeenCalledWith({ raw: "加个缓存" });
});

it("does not overwrite text the user typed while the model was working", async () => {
  const target = composer("加个缓存");
  const pending = deferred<EnhanceResult>();
  const session = createEnhanceSession({
    rpc: () => pending.promise,
    getComposer: () => target,
  });
  const running = session.run();
  expect(session.getState().status).toBe("loading");
  target.setPrompt("用户新输入");
  pending.resolve(applied());
  expect(await running).toEqual({ kind: "stale" });
  expect(target.prompt).toBe("用户新输入");
  expect(target.setPrompt).not.toHaveBeenCalledWith("enhanced");
  expect(session.getState()).toEqual({ status: "idle" });
});

it("keeps the original wording and records a reason when the model call fails", async () => {
  const target = composer("原文");
  const session = createEnhanceSession({
    rpc: async () => {
      throw new Error("连接失败");
    },
    getComposer: () => target,
  });
  const outcome = await session.run();
  expect(outcome).toEqual({
    kind: "notApplied",
    reason: { code: "requestFailed", detail: "连接失败" },
  });
  expect(target.prompt).toBe("原文");
  expect(target.setPrompt).not.toHaveBeenCalled();
  expect(session.getState()).toMatchObject({
    status: "error",
    reason: { code: "requestFailed", detail: "连接失败" },
  });
  expect(session.view("原文")).toBe("error");
  expect(session.view("别的")).toBe("idle");
});

it("treats an equivalent result as a notice, not a replacement", async () => {
  const target = composer("原文");
  const session = createEnhanceSession({
    rpc: async () => ({ enhanced: "原文", applied: false, reason: { code: "equivalent" } }),
    getComposer: () => target,
  });
  const outcome = await session.run();
  expect(outcome).toEqual({ kind: "notApplied", reason: { code: "equivalent" } });
  expect(target.setPrompt).not.toHaveBeenCalled();
  expect(session.getState()).toEqual({ status: "idle" });
});

it("does not let an old response overwrite a newer request", async () => {
  const target = composer("one");
  const first = deferred<EnhanceResult>();
  const second = deferred<EnhanceResult>();
  const rpc = vi.fn();
  rpc.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const session = createEnhanceSession({ rpc, getComposer: () => target });
  const firstRun = session.run();
  const secondRun = session.run();
  first.resolve(applied("first enhanced"));
  expect(await firstRun).toEqual({ kind: "stale" });
  second.resolve(applied("second enhanced"));
  expect(await secondRun).toEqual({ kind: "applied" });
  expect(target.prompt).toBe("second enhanced");
  expect(session.getState()).toMatchObject({ status: "applied", after: "second enhanced" });
});

it("invalidates an in-flight response when the user edits the prompt", async () => {
  const target = composer("加个缓存");
  const pending = deferred<EnhanceResult>();
  const session = createEnhanceSession({ rpc: () => pending.promise, getComposer: () => target });
  const running = session.run();
  session.sync("加个缓存，先别改");
  expect(session.getState()).toEqual({ status: "idle" });
  pending.resolve(applied());
  expect(await running).toEqual({ kind: "stale" });
  expect(target.setPrompt).not.toHaveBeenCalled();
});

it("invalidates Undo after an edit and only restores while the after text is current", async () => {
  const target = composer("before");
  const session = createEnhanceSession({
    rpc: async () => applied("after"),
    getComposer: () => target,
  });
  await session.run();
  expect(session.view("after")).toBe("applied");
  session.sync("manual edit");
  expect(session.getState()).toEqual({ status: "idle" });
  expect(session.undo()).toEqual({ kind: "unavailable" });
});

it("undo restores the before text exactly once and clears the state", async () => {
  const target = composer("before");
  const session = createEnhanceSession({
    rpc: async () => applied("after"),
    getComposer: () => target,
  });
  await session.run();
  expect(session.undo()).toEqual({ kind: "restored" });
  expect(target.prompt).toBe("before");
  expect(session.undo()).toEqual({ kind: "unavailable" });
  expect(session.getState()).toEqual({ status: "idle" });
});

it("keeps the undo state when writing the original text back fails", async () => {
  const target = composer("before");
  const session = createEnhanceSession({
    rpc: async () => applied("after"),
    getComposer: () => target,
  });
  await session.run();
  target.setPrompt.mockImplementationOnce(() => {
    throw new Error("输入框已关闭");
  });
  const outcome = session.undo();
  expect(outcome).toEqual({
    kind: "failed",
    reason: { code: "requestFailed", detail: "输入框已关闭" },
  });
  expect(session.getState().status).toBe("applied");
  expect(session.undo()).toEqual({ kind: "restored" });
  expect(target.prompt).toBe("before");
});

it("keeps an error visible until the prompt changes or a retry begins", async () => {
  const target = composer("raw");
  let fail = true;
  const session = createEnhanceSession({
    rpc: async () => {
      if (fail) throw new Error("network down");
      return applied();
    },
    getComposer: () => target,
  });
  await session.run();
  expect(session.view("raw")).toBe("error");
  fail = false;
  const outcome = await session.run();
  expect(outcome).toEqual({ kind: "applied" });
  expect(session.view("enhanced")).toBe("applied");
});

it("reset invalidates pending completions", async () => {
  const target = composer("raw");
  const pending = deferred<EnhanceResult>();
  const session = createEnhanceSession({ rpc: () => pending.promise, getComposer: () => target });
  const running = session.run();
  session.reset();
  expect(session.getState()).toEqual({ status: "idle" });
  pending.resolve(applied());
  expect(await running).toEqual({ kind: "stale" });
});

it("sends the slash args as the request and restores them through Undo", async () => {
  const target = composer("");
  const rpc = vi.fn(async (_input: EnhanceRequest) => applied("enhanced"));
  const session = createEnhanceSession({ rpc, getComposer: () => target });
  const outcome = await session.run({
    request: "/enhance 的 args 文本",
    before: "/enhance 的 args 文本",
  });
  expect(outcome).toEqual({ kind: "applied" });
  expect(rpc).toHaveBeenCalledWith({ raw: "/enhance 的 args 文本" });
  expect(session.undo()).toEqual({ kind: "restored" });
  expect(target.prompt).toBe("/enhance 的 args 文本");
});

it("forwards the agent and workspace scope to the rpc input", async () => {
  const target = composer("原文");
  const rpc = vi.fn(async (_input: EnhanceRequest) => applied());
  const session = createEnhanceSession({ rpc, getComposer: () => target });
  await session.run({ scope: { agentId: "agent-1", workspaceId: "ws-1" } });
  expect(rpc).toHaveBeenCalledWith({ raw: "原文", agentId: "agent-1", workspaceId: "ws-1" });
});

it("预览仅约束这一次增强，还原后恢复默认行为", async () => {
  const target = composer("草稿");
  const rpc = vi.fn(async (_input: EnhanceRequest) => applied());
  const session = createEnhanceSession({ rpc, getComposer: () => target });
  const preview = { fingerprint: "a".repeat(64), exclude: ["README.md"], draftOnly: true };
  await session.run({ preview });
  expect(rpc).toHaveBeenCalledWith({ raw: "草稿", preview });
  session.undo();
  await session.run();
  expect(rpc).toHaveBeenLastCalledWith({ raw: "草稿" });
});
