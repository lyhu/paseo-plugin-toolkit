import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { registerQuickQuestions } from "./register";
import { createModelStore } from "../models/storage";
import {
  readWorkspaceChanges,
  readSummaryChanges,
  readSummary,
  removeCandidate,
  saveQuestions,
  saveSummarySettings,
  sendQuestion,
  startSummary,
  workspaceVersion,
} from "../../shared/quick-questions/contracts";

it("历史总结的后台任务使用插件长期客户端，而不是处理函数返回后即失效的调用方客户端", async () => {
  const home = mkdtempSync(join(tmpdir(), "toolkit-summary-"));
  vi.stubEnv("PASEO_HOME", home);
  const handlers = new Map<unknown, (input: any, context?: any) => any>();
  const longLivedList = vi.fn(async () => ({ entries: [], pageInfo: { nextCursor: null } }));
  // 调用方作用域客户端在处理函数返回后关闭，在途请求会以 "Daemon client closed" 失败。
  const scopedList = vi.fn(async () => {
    throw new Error("Daemon client closed");
  });
  const scoped = {
    workspaces: { ref: () => ({ refresh: async () => ({ id: "w" }) }) },
    agents: { list: scopedList },
  };
  const models = {
    read: () => ({ effectiveModel: null }),
    resolve: () => ({ baseUrl: "http://127.0.0.1:1", model: "m", apiKey: "" }),
  };
  const dispose = registerQuickQuestions(
    {
      paseo: { agents: { list: longLivedList } },
      handle: (contract: unknown, handler: any) => handlers.set(contract, handler),
    } as never,
    models as never,
    async () => ({ quickQuestionsEnabled: true }),
  );
  try {
    await handlers.get(startSummary)!({ workspaceId: "w" }, { paseo: scoped });
    await vi.waitFor(() => {
      expect(handlers.get(readSummary)!({ workspaceId: "w" }).phase).toBe("error");
    });
    expect(longLivedList).toHaveBeenCalled();
    expect(scopedList).not.toHaveBeenCalled();
    expect(handlers.get(readSummary)!({ workspaceId: "w" }).error).toMatchObject({
      key: "quickQuestions.error.noQuestions",
    });
  } finally {
    dispose();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});

it("returns no unchanged payload and still detects remote question and feature changes", async () => {
  const home = mkdtempSync(join(tmpdir(), "toolkit-sync-"));
  vi.stubEnv("PASEO_HOME", home);
  const handlers = new Map<unknown, (input: any, context?: any) => any>();
  let enabled = true;
  const dispose = registerQuickQuestions(
    { handle: (contract: unknown, handler: any) => handlers.set(contract, handler) } as never,
    createModelStore(home),
    async () => ({ quickQuestionsEnabled: enabled }),
  );
  try {
    const read = handlers.get(readWorkspaceChanges)!;
    const first = await read({ workspaceId: "w" });
    const known = workspaceVersion(first);
    expect(await read({ workspaceId: "w", known })).toBeNull();
    await handlers.get(saveQuestions)!({
      workspaceId: "w",
      revision: 0,
      enabled: true,
      questions: [],
    });
    const next = await read({ workspaceId: "w", known });
    expect(next.revision).toBe(1);
    enabled = false;
    expect((await read({ workspaceId: "w", known: workspaceVersion(next) })).featureEnabled).toBe(
      false,
    );
    await expect(
      handlers.get(saveQuestions)!({
        workspaceId: "w",
        revision: 1,
        enabled: true,
        questions: [],
      }),
    ).rejects.toMatchObject({ key: "quickQuestions.error.featureDisabled" });
    await expect(
      handlers.get(saveSummarySettings)!({ workspaceId: "w", revision: 1, historyLimit: 20 }),
    ).rejects.toMatchObject({ key: "quickQuestions.error.featureDisabled" });
    await expect(
      handlers.get(startSummary)!({ workspaceId: "w" }, { paseo: {} }),
    ).rejects.toMatchObject({ key: "quickQuestions.error.featureDisabled" });
    await expect(
      handlers.get(removeCandidate)!({ workspaceId: "w", jobId: "j", candidateId: "c" }),
    ).rejects.toMatchObject({ key: "quickQuestions.error.featureDisabled" });
    expect(handlers.get(readSummaryChanges)!({ workspaceId: "w", known: "none" })).toEqual({
      unchanged: true,
      job: null,
    });
  } finally {
    dispose();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});

it("允许向空闲、已关闭或出错结束的会话直接发送快捷提问，运行中与已归档的会话仍需等待", async () => {
  const home = mkdtempSync(join(tmpdir(), "toolkit-quick-questions-send-"));
  vi.stubEnv("PASEO_HOME", home);
  const handlers = new Map<unknown, (input: any, context?: any) => any>();
  const send = vi.fn(async () => {});
  const agent = {
    workspaceId: "w",
    status: "idle",
    archivedAt: null as string | null,
  };
  const reload = vi.fn(async () => ({ agent }));
  const paseo = {
    agents: { ref: () => ({ refresh: async () => ({ agent }), reload, send }) },
  };
  const dispose = registerQuickQuestions(
    { handle: (contract: unknown, handler: any) => handlers.set(contract, handler) } as never,
    createModelStore(home),
    async () => ({ quickQuestionsEnabled: true }),
  );
  const sendHandler = handlers.get(sendQuestion)!;
  const input = { workspaceId: "w", agentId: "a", text: "我想看下今天的 AI编程资讯" };
  try {
    await handlers.get(saveQuestions)!({
      workspaceId: "w",
      revision: 0,
      enabled: true,
      questions: [],
    });
    for (const status of ["idle", "closed", "error"] as const) {
      agent.status = status;
      send.mockClear();
      reload.mockClear();
      await expect(sendHandler(input, { paseo })).resolves.toEqual({ sent: true });
      expect(send).toHaveBeenCalledWith(input.text);
      expect(send).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();
    }
    const sentCount = send.mock.calls.length;
    for (const status of ["running", "initializing"]) {
      agent.status = status;
      await expect(sendHandler(input, { paseo })).rejects.toMatchObject({
        key: "quickQuestions.error.waitIdle",
      });
    }
    agent.status = "idle";
    agent.archivedAt = "2026-12-31T00:00:00.000Z";
    await expect(sendHandler(input, { paseo })).rejects.toMatchObject({
      key: "quickQuestions.error.conversationArchived",
    });
    expect(send).toHaveBeenCalledTimes(sentCount);
  } finally {
    dispose();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  }
});
