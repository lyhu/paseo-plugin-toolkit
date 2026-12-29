import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PaseoApi, PaseoAgentTimelineHandle } from "@getpaseo/client";
import { createTitleStore } from "./storage";
import { createTitleService } from "./service";
import { sessionTitleSettings } from "../../shared/session-title/contracts";
import type { ChatClient } from "../models/chat-client";
import { ProviderFailure } from "../../shared/models/failure";
import type { TitleFailureEvent } from "./failure-log";
import { InvalidTitleError } from "./errors";

type Page = Awaited<ReturnType<PaseoAgentTimelineHandle["refetch"]>>;
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "toolkit-title-"));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  const store = createTitleStore(home);
  const agent = {
    id: "a",
    workspaceId: "w",
    title: null as string | null,
    status: "idle",
    activeTurn: null,
    archivedAt: null as string | null,
  };
  let epoch = "epoch";
  const entries: Page["entries"] = [];
  const add = (role: "user_message" | "assistant_message", text: string) => {
    const seq = entries.length + 1;
    entries.push({
      provider: "codex",
      item: { type: role, text, messageId: `message-${seq}` },
      timestamp: "2026-10-26T00:00:00Z",
      seqStart: seq,
      seqEnd: seq,
      sourceSeqRanges: [],
      collapsed: [],
    });
  };
  const refetch = vi.fn(
    async (): Promise<Page> => ({
      requestId: "r",
      agentId: "a",
      agent: null,
      direction: "tail",
      projection: "canonical",
      epoch,
      reset: false,
      staleCursor: false,
      gap: false,
      window: { minSeq: 1, maxSeq: entries.length, nextSeq: entries.length + 1 },
      startCursor: entries.length ? { epoch, seq: 1 } : null,
      endCursor: null,
      hasOlder: false,
      hasNewer: false,
      entries: [...entries],
      error: null,
    }),
  );
  const refresh = vi.fn(async () => ({ agent: { ...agent }, project: null }));
  const archive = vi.fn(async () => {
    agent.archivedAt = "2026-10-26T10:00:00Z";
    agent.status = "closed";
    service.archived("a", agent.archivedAt, paseo);
    return { archivedAt: agent.archivedAt };
  });
  const paseo = {
    agents: { ref: () => ({ refresh, archive, timeline: { refetch } }) },
  } as unknown as PaseoApi;
  const complete = vi.fn<ChatClient["complete"]>().mockImplementation(async () => ({
    content: JSON.stringify({
      summary: "目标：修复会员权益同步。已确认根因，待回归测试。",
      title: "修复会员权益同步",
      changed: true,
      reason: "主要目标已明确",
    }),
  }));
  const rename = vi.fn(async (_id: string, title: string, _signal: AbortSignal) => {
    agent.title = title;
  });
  const settings = sessionTitleSettings.schema.parse({});
  const failures: TitleFailureEvent[] = [];
  let settingsError: Error | null = null;
  const build = () =>
    createTitleService({
      store,
      models: { resolve: vi.fn() },
      settings: async () => {
        if (settingsError) throw settingsError;
        return settings;
      },
      rename,
      client: () => ({ complete, listModels: vi.fn() }),
      onFailure: (failure) => failures.push(failure),
    });
  let service = build();
  service.created("a", null, "w");
  const round = (text = "修复会员权益同步") => {
    add("user_message", text);
    add("assistant_message", "完成根因分析，需要回归测试。");
  };
  return {
    home,
    store,
    agent,
    add,
    round,
    paseo,
    complete,
    rename,
    archive,
    settings,
    failures,
    refetch,
    refresh,
    get service() {
      return service;
    },
    reopen: async () => {
      await service.dispose();
      service = build();
    },
    replaceHistory: () => {
      epoch = "replacement";
    },
    failPage: (field: "error" | "staleCursor" | "gap") => {
      const original = refetch.getMockImplementation()!;
      refetch.mockImplementationOnce(async () => ({ ...(await original()), [field]: true }));
    },
    setSettingsError: (error: Error | null) => {
      settingsError = error;
    },
  };
}
it.each(["automatic", "command"])(
  "reports truncated output for %s naming without exposing provider details",
  async (source) => {
    const f = fixture();
    f.round();
    f.complete.mockRejectedValueOnce(
      new ProviderFailure("truncatedOutput", "private provider detail"),
    );
    if (source === "automatic") await f.service.automatic(f.paseo, "a");
    else await f.service.start(f.paseo, "a");
    await f.service.settled("a");
    expect(f.service.read("a").job).toMatchObject({
      phase: "error",
      error: "模型输出达到 token 上限，标题生成被截断，请重试。",
    });
    expect(f.service.read("a").error).toBe("模型输出达到 token 上限，标题生成被截断，请重试。");
    expect(f.rename).not.toHaveBeenCalled();
  },
);
it("records a structured failure for a rejected model call", async () => {
  const f = fixture();
  f.round();
  f.complete.mockRejectedValueOnce(new ProviderFailure("timeout", "30000"));
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  expect(f.failures).toHaveLength(1);
  expect(f.failures[0]).toMatchObject({
    agentId: "a",
    workspaceId: "w",
    stage: "summarizing",
    message: "模型请求失败，请检查 Toolkit 模型配置后重试。",
    job: { source: "command", phase: "error", completed: 0, total: 1 },
    settings: { enabled: true, rounds: 5, maxLength: 30 },
    rounds: 0,
    trace: { history: { messages: 2, through: 2 } },
  });
  expect(f.failures[0]!.error).toBeInstanceOf(ProviderFailure);
});
it("records automatic failures that happen before a naming job exists", async () => {
  const f = fixture();
  f.round();
  f.agent.status = "running";
  await f.service.automatic(f.paseo, "a");
  await f.service.settled("a");
  expect(f.failures).toHaveLength(1);
  expect(f.failures[0]).toMatchObject({
    agentId: "a",
    stage: "automatic",
    job: null,
    message: "请等待当前会话执行完成后再总结。",
  });
});
it("records a rejected generated title with its length and limit", async () => {
  const f = fixture();
  f.round();
  const title = "标".repeat(31);
  f.complete.mockResolvedValue({
    content: JSON.stringify({
      summary: "目标：修复会员权益同步。",
      title,
      changed: true,
      reason: "目标已明确",
    }),
  });
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  expect(f.failures[0]).toMatchObject({
    stage: "summarizing",
    message: "推荐标题超过长度限制或格式无效，原标题已保留。",
  });
  expect(f.failures[0]!.error).toBeInstanceOf(InvalidTitleError);
  expect(f.failures[0]!.error).toMatchObject({ title, limit: 30 });
});
it("links a failed job to its failure log record and exposes it in the session list", async () => {
  const f = fixture();
  f.round();
  f.refetch.mockRejectedValueOnce(new Error("timeline unavailable"));
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  const job = f.service.read("a").job!;
  expect(job.failure).toMatchObject({
    id: f.failures[0]!.failureId,
    reason: "history.read",
    stage: "reading",
    causes: [
      { name: "TitleFailureError", message: "会话历史读取失败，请在智能命名中重试。" },
      { name: "Error", message: "timeline unavailable" },
    ],
  });
  expect(f.service.job("a", job.id)).toMatchObject({ id: job.id, failure: job.failure });
  expect(f.service.job("a", "missing")).toBeNull();
  await f.reopen();
  expect(f.service.list("w")[0]).toMatchObject({
    agentId: "a",
    phase: "error",
    error: "会话历史读取失败，请在智能命名中重试。",
    failureId: job.failure!.id,
  });
  f.round("继续修复会员权益同步");
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  expect(f.service.list("w")[0]).toMatchObject({ phase: "done", error: null });
  expect(f.service.list("w")[0]!.failureId).toBeUndefined();
});
it("records the underlying history read error behind the friendly message", async () => {
  const f = fixture();
  f.round();
  f.refetch.mockRejectedValueOnce(new Error("timeline unavailable"));
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  expect(f.failures[0]).toMatchObject({
    stage: "reading",
    message: "会话历史读取失败，请在智能命名中重试。",
    error: { message: "会话历史读取失败，请在智能命名中重试。" },
  });
  expect((f.failures[0]!.error as Error & { cause?: Error }).cause?.message).toBe(
    "timeline unavailable",
  );
});
it("records a silent automatic title rejection as skipped", async () => {
  const f = fixture();
  f.round();
  const title = "标".repeat(31);
  f.complete.mockResolvedValue({
    content: JSON.stringify({
      summary: "目标：修复会员权益同步。",
      title,
      changed: true,
      reason: "目标已明确",
    }),
  });
  await f.service.automatic(f.paseo, "a");
  await f.service.settled("a");
  expect(f.failures).toHaveLength(1);
  expect(f.failures[0]).toMatchObject({
    stage: "summarizing",
    outcome: "skipped",
    title: { source: "rejected", value: title },
  });
  expect(f.failures[0]!.error).toBeInstanceOf(InvalidTitleError);
});
it("records automatic failures before enqueue with workspace context", async () => {
  const f = fixture();
  f.round();
  f.setSettingsError(new Error("设置读取失败"));
  await expect(f.service.automatic(f.paseo, "a")).rejects.toThrow("设置读取失败");
  expect(f.failures[0]).toMatchObject({
    agentId: "a",
    workspaceId: "w",
    stage: "automatic",
    message: "设置读取失败",
  });
  f.setSettingsError(null);
});
it("records a start failure with workspace context", async () => {
  const f = fixture();
  await f.service.dispose();
  await expect(f.service.start(f.paseo, "a")).rejects.toThrow("会话总结服务已停止。");
  expect(f.failures[0]).toMatchObject({
    agentId: "a",
    workspaceId: "w",
    stage: "start",
    message: "会话总结服务已停止。",
  });
});
it("keeps structured diagnostics for an incomplete history", async () => {
  const f = fixture();
  f.round();
  f.failPage("gap");
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  expect(f.failures[0]).toMatchObject({
    stage: "reading",
    message: "会话历史不完整，请刷新后重试；未执行改名。",
  });
  expect((f.failures[0]!.error as Error & { cause?: unknown }).cause).toMatchObject({
    gap: true,
    staleCursor: false,
    epochChanged: false,
  });
});
it("records archive failures on the naming job", async () => {
  const f = fixture();
  f.round();
  f.archive.mockRejectedValueOnce(new Error("archive offline"));
  await expect(f.service.archive(f.paseo, "a")).rejects.toThrow("会话归档未完成");
  expect(f.failures[0]).toMatchObject({
    stage: "archive",
    job: { source: "archive", phase: "error" },
    message: "会话归档未完成，请检查连接后重试。",
  });
});

it("manually renames an archived session and protects it from later automatic naming", async () => {
  const f = fixture();
  f.round();
  f.agent.archivedAt = "archived";
  f.agent.status = "closed";
  expect(await f.service.rename(f.paseo, "a", "w", null, "我的业务标题")).toEqual({
    renamed: true,
  });
  expect(f.agent.title).toBe("我的业务标题");
  expect(f.store.read("a").protected).toBe(true);
  f.agent.archivedAt = null;
  f.agent.status = "idle";
  f.round();
  await f.service.automatic(f.paseo, "a");
  expect(f.complete).not.toHaveBeenCalled();
});
it("refuses stale manual renames and cross-workspace writes", async () => {
  const f = fixture();
  await expect(f.service.rename(f.paseo, "a", "other", null, "标题")).rejects.toThrow();
  await expect(f.service.rename(f.paseo, "a", "w", "outdated", "标题")).rejects.toThrow();
  expect(f.rename).not.toHaveBeenCalled();
});
it("cancels an in-flight model before applying a manual title", async () => {
  const f = fixture();
  f.round();
  let finish!: () => void;
  const started = new Promise<void>((resolve) => {
    f.complete.mockImplementationOnce(async () => {
      resolve();
      await new Promise<void>((done) => {
        finish = done;
      });
      return {
        content: JSON.stringify({
          summary: "旧总结",
          title: "旧标题",
          changed: true,
          reason: "旧原因",
        }),
      };
    });
  });
  await f.service.start(f.paseo, "a");
  await started;
  const renamed = f.service.rename(f.paseo, "a", "w", null, "人工标题");
  finish();
  await renamed;
  expect(f.agent.title).toBe("人工标题");
  expect(f.store.read("a").protected).toBe(true);
});
it("does not recreate deleted summaries after lifecycle events or plugin reload", async () => {
  const f = fixture();
  f.round();
  await f.service.start(f.paseo, "a");
  await f.service.block("a");
  f.service.forget("a");
  f.service.invalidate("a");
  f.service.archived("a", "archived", f.paseo);
  await f.service.automatic(f.paseo, "a");
  expect(f.store.list()).toHaveLength(0);
  await expect(f.service.start(f.paseo, "a")).rejects.toThrow("正在删除");
});
describe("session title lifecycle", () => {
  it("names only the first five completed requests, persists across reload, and ignores duplicate hooks", async () => {
    const f = fixture();
    for (let index = 0; index < 6; index++) {
      f.round(`会员需求 ${index}`);
      f.complete.mockResolvedValueOnce({
        content: JSON.stringify({
          title: `会员需求${index}`,
          summary: "摘要",
          changed: true,
          reason: "新目标",
        }),
      });
      await f.service.automatic(f.paseo, "a");
      await f.service.automatic(f.paseo, "a");
      if (index === 1) await f.reopen();
    }
    expect(f.complete).toHaveBeenCalledTimes(5);
    expect(f.rename).toHaveBeenCalledTimes(5);
    expect(f.store.read("a").rounds).toBe(5);
    expect(f.store.read("a").result?.applied).toBe(true);
    expect(f.service.read("a").job?.source).toBe("automatic");
    const file = join(
      f.home,
      "toolkit",
      "session-title",
      `${createHash("sha256").update("a").digest("hex")}.json`,
    );
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
  it("protects explicit initial titles and unknown old sessions", async () => {
    const f = fixture();
    f.agent.title = "人工指定的业务标题";
    f.round();
    await f.service.automatic(f.paseo, "a");
    expect(f.store.read("a").protected).toBe(true);
    await f.service.automatic(f.paseo, "old");
    expect(f.complete).not.toHaveBeenCalled();
  });
  it("accepts Paseo's provisional first-line title on a newly observed session", async () => {
    const f = fixture();
    f.agent.title = "修复会员权益同步";
    f.round();
    f.complete.mockResolvedValueOnce({
      content: JSON.stringify({
        title: "会员权益同步修复",
        summary: "摘要",
        changed: false,
        reason: "明确首名",
      }),
    });
    await f.service.automatic(f.paseo, "a");
    expect(f.rename).toHaveBeenCalledOnce();
  });
  it("keeps a stable title on refinement and stops after an outside rename", async () => {
    const f = fixture();
    f.round();
    await f.service.automatic(f.paseo, "a");
    f.complete.mockResolvedValue({
      content: JSON.stringify({
        summary: "补充测试",
        title: "会员权益回归测试",
        changed: false,
        reason: "同一业务目标的细化",
      }),
    });
    f.round("补充回归测试");
    await f.service.automatic(f.paseo, "a");
    expect(f.rename).toHaveBeenCalledTimes(1);
    expect(f.store.read("a").result?.analysis.summary).toBe("补充测试");
    f.agent.title = "用户亲自命名";
    f.round();
    await f.service.automatic(f.paseo, "a");
    expect(f.store.read("a").protected).toBe(true);
    expect(f.complete).toHaveBeenCalledTimes(2);
  });
  it("does not count a hook without a new user request or an assistant answer", async () => {
    const f = fixture();
    f.add("user_message", "问题");
    await f.service.automatic(f.paseo, "a");
    expect(f.store.read("a").rounds).toBe(0);
    f.add("assistant_message", "回答");
    await f.service.automatic(f.paseo, "a");
    f.add("assistant_message", "自动续跑的更多输出");
    await f.service.automatic(f.paseo, "a");
    expect(f.complete).toHaveBeenCalledTimes(1);
  });
  it("stops automatic processing after a history replacement or missed request boundary", async () => {
    const f = fixture();
    f.round();
    await f.service.automatic(f.paseo, "a");
    f.replaceHistory();
    f.round();
    await f.service.automatic(f.paseo, "a");
    expect(f.store.read("a").protected).toBe(true);
    expect(f.complete).toHaveBeenCalledTimes(1);
    const other = fixture();
    other.round();
    other.round();
    await other.service.automatic(other.paseo, "a");
    expect(other.complete).not.toHaveBeenCalled();
  });
  it("the explicit command silently summarizes all history and applies even with automatic naming disabled", async () => {
    const f = fixture();
    f.settings.enabled = false;
    for (let index = 0; index < 12; index++) f.round();
    const job = await f.service.start(f.paseo, "a");
    await f.service.settled("a");
    expect(job.phase).toBe("done");
    expect(f.rename).toHaveBeenCalledOnce();
    expect(f.service.read("a").result?.messages).toBe(24);
    await f.reopen();
    const result = f.service.read("a").result!;
    expect(f.store.read("a").protected).toBe(true);
    expect(f.service.read("a").result?.applied).toBe(true);
    await expect(f.service.apply(f.paseo, "a", result.id)).rejects.toThrow("已应用");
  });
  it.each(["title", "messages", "epoch"])(
    "the silent command rejects its result when %s changes during analysis",
    async (change) => {
      const f = fixture();
      f.round();
      const original = f.complete.getMockImplementation()!;
      f.complete.mockImplementation(async (...args) => {
        const response = await original(...args);
        if (change === "title") f.agent.title = "人工修改";
        if (change === "messages") f.round();
        if (change === "epoch") f.replaceHistory();
        return response;
      });
      await f.service.start(f.paseo, "a");
      await f.service.settled("a");
      expect(f.service.read("a").job?.phase).toBe("error");
      expect(f.service.read("a").job?.error).toContain("已变化");
      expect(f.rename).not.toHaveBeenCalled();
    },
  );
  it("does not overwrite a manual rename made while the model was responding", async () => {
    const f = fixture();
    f.round();
    const original = f.complete.getMockImplementation()!;
    f.complete.mockImplementation(async (...args) => {
      const response = await original(...args);
      f.agent.title = "期间手动改名";
      return response;
    });
    await f.service.automatic(f.paseo, "a");
    expect(f.rename).not.toHaveBeenCalled();
    expect(f.store.read("a").error).toContain("标题已变化");
  });
  it("disabling automatic naming during a model request prevents its write", async () => {
    const f = fixture();
    f.round();
    const original = f.complete.getMockImplementation()!;
    f.complete.mockImplementation(async (...args) => {
      f.settings.enabled = false;
      return original(...args);
    });
    await f.service.automatic(f.paseo, "a");
    expect(f.rename).not.toHaveBeenCalled();
  });
  it("cancel and new-turn invalidation abort in-flight requests and preserve the prior result", async () => {
    const f = fixture();
    f.round();
    await f.service.start(f.paseo, "a");
    await f.service.settled("a");
    const previous = f.service.read("a").result;
    let entered!: () => void;
    const pending = new Promise<void>((resolve) => {
      entered = resolve;
    });
    f.complete.mockImplementation(
      (_messages, options) =>
        new Promise((_resolve, reject) => {
          entered();
          options!.signal!.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    );
    await f.service.start(f.paseo, "a");
    await pending;
    expect(f.service.cancel("a")).toBe(true);
    await f.service.settled("a");
    expect(f.service.read("a").job?.phase).toBe("canceled");
    expect(f.service.read("a").result).toEqual(previous);
    f.agent.status = "running";
    await f.service.start(f.paseo, "a");
    await f.service.settled("a");
    expect(f.service.read("a").job?.error).toContain("执行完成");
  });
  it("invalid model output cannot erase the saved summary or expose provider errors", async () => {
    const f = fixture();
    f.round();
    await f.service.start(f.paseo, "a");
    await f.service.settled("a");
    const previous = f.service.read("a").result;
    f.complete.mockRejectedValue(new Error("secret provider body api-key-123"));
    await f.service.start(f.paseo, "a");
    await f.service.settled("a");
    expect(f.service.read("a").result).toEqual(previous);
    expect(f.service.read("a").job?.error).not.toContain("secret");
    expect(f.rename).toHaveBeenCalledOnce();
  });
  it("keeps a failed silent write inspectable and lets diagnostics retry it without another model call", async () => {
    const f = fixture();
    f.round();
    f.rename.mockRejectedValueOnce(
      new Error("会话标题写回失败，请检查此 Host 的 Paseo CLI 与 daemon 连接。"),
    );
    await f.service.start(f.paseo, "a");
    await f.service.settled("a");
    const state = f.service.read("a");
    expect(state.job).toMatchObject({ source: "command", phase: "error" });
    expect(state.result?.applied).toBe(false);
    expect(state.error).toContain("写回失败");
    await f.service.apply(f.paseo, "a", state.result!.id);
    expect(f.service.read("a").job).toMatchObject({ phase: "done", error: null });
    expect(f.complete).toHaveBeenCalledOnce();
  });
  it("archives immediately, continues after the archive hook, and stores browsable workspace history", async () => {
    const f = fixture();
    f.round();
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = f.complete.getMockImplementation()!;
    f.complete.mockImplementation(async (...args) => {
      enter();
      await gate;
      return original(...args);
    });
    expect(await f.service.archive(f.paseo, "a")).toEqual({ archived: true });
    expect(f.agent.status).toBe("closed");
    await entered;
    expect(f.rename).not.toHaveBeenCalled();
    expect(f.store.read("a").archiveRequest).not.toBeNull();
    release();
    await f.service.settled("a");
    expect(f.rename).toHaveBeenCalledOnce();
    expect(f.store.read("a").archiveRequest).toBeNull();
    expect(f.service.list("w")).toMatchObject([
      { agentId: "a", archived: true, runs: 1, phase: "done" },
    ]);
    expect(f.service.list("unrelated-workspace")).toEqual([]);
    await f.reopen();
    expect(f.service.read("a").history).toMatchObject([
      { source: "archive", phase: "done", result: { applied: true } },
    ]);
  });
  it("queues naming without reading history, running the model, or archiving, then continues after native /clear", async () => {
    const f = fixture();
    f.round();
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = f.complete.getMockImplementation()!;
    f.complete.mockImplementation(async (...args) => {
      enter();
      await gate;
      return original(...args);
    });
    const job = await f.service.queueClear(f.paseo, "a");
    expect(job.phase).toBe("queued");
    expect(f.refetch).not.toHaveBeenCalled();
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.archive).not.toHaveBeenCalled();
    expect(f.agent.archivedAt).toBeNull();
    expect(f.store.read("a").archiveRequest?.jobId).toBe(job.id);
    expect((await f.service.queueClear(f.paseo, "a")).id).toBe(job.id);
    await f.archive(); // The host's native /clear owns this side effect and its draft navigation.
    await entered;
    f.service.archived("a", f.agent.archivedAt!, f.paseo); // duplicate lifecycle delivery
    expect(f.rename).not.toHaveBeenCalled();
    expect(f.agent.status).toBe("closed");
    release();
    await f.service.settled("a");
    expect(f.complete).toHaveBeenCalledOnce();
    expect(f.rename).toHaveBeenCalledWith("a", "修复会员权益同步", expect.any(AbortSignal));
    expect(f.service.read("a").job?.phase).toBe("done");
    expect(f.store.read("a").archiveRequest).toBeNull();
  });
  it("records a model failure after native /clear without reversing the archive", async () => {
    const f = fixture();
    f.round();
    f.complete.mockRejectedValue(new Error("model offline"));
    await f.service.queueClear(f.paseo, "a");
    await f.archive();
    await f.service.settled("a");
    expect(f.agent.archivedAt).not.toBeNull();
    expect(f.rename).not.toHaveBeenCalled();
    expect(f.service.read("a").job).toMatchObject({ source: "archive", phase: "error" });
  });
  it("resumes a queued native-clear intent if the archive event arrives after a plugin reload", async () => {
    const f = fixture();
    f.round();
    await f.service.queueClear(f.paseo, "a");
    await f.reopen();
    await f.archive();
    await f.service.settled("a");
    expect(f.complete).toHaveBeenCalledOnce();
    expect(f.rename).toHaveBeenCalledOnce();
  });
  it("does not rename a restored conversation from an old native-clear task", async () => {
    const f = fixture();
    f.round();
    await f.service.queueClear(f.paseo, "a");
    f.agent.title = "用户的新标题";
    await f.archive();
    await f.service.settled("a");
    expect(f.rename).not.toHaveBeenCalled();
    expect(f.service.read("a").job?.phase).toBe("error");
  });
  it("abandons only an unsubmitted matching native-clear task", async () => {
    const f = fixture();
    const job = await f.service.queueClear(f.paseo, "a");
    expect(f.service.cancel("a", "unrelated-job")).toBe(false);
    expect(f.store.read("a").archiveRequest).not.toBeNull();
    expect(f.service.cancel("a", job.id)).toBe(true);
    expect(f.store.read("a").archiveRequest).toBeNull();
    expect(f.service.read("a").job?.phase).toBe("canceled");
    f.round();
    const later = await f.service.queueClear(f.paseo, "a");
    await f.archive();
    expect(f.service.cancel("a", later.id)).toBe(false);
    await f.service.settled("a");
    expect(f.rename).toHaveBeenCalledOnce();
  });
  it("starts native-clear naming after aborting an earlier automatic request", async () => {
    const f = fixture();
    f.round();
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    f.complete.mockImplementationOnce(
      (_messages, options) =>
        new Promise((_resolve, reject) => {
          enter();
          options!.signal!.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    );
    const automatic = f.service.automatic(f.paseo, "a");
    await entered;
    await f.service.queueClear(f.paseo, "a");
    await f.archive();
    await automatic;
    await f.service.settled("a");
    expect(f.rename).toHaveBeenCalledOnce();
    expect(f.service.read("a").job).toMatchObject({ phase: "done", source: "archive" });
  });
  it("recovers interrupted archived work without archiving again", async () => {
    const f = fixture();
    f.round();
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const original = f.complete.getMockImplementation()!;
    f.complete.mockImplementation(
      (_messages, options) =>
        new Promise((_resolve, reject) => {
          enter();
          options!.signal!.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    );
    await f.service.archive(f.paseo, "a");
    await entered;
    await f.reopen();
    expect(f.store.read("a").archiveRequest).not.toBeNull();
    f.complete.mockImplementation(original);
    expect(await f.service.recover(f.paseo)).toEqual({ resumed: 1 });
    await f.service.settled("a");
    expect(f.archive).toHaveBeenCalledOnce();
    expect(f.rename).toHaveBeenCalledOnce();
    expect(f.service.read("a").job).toMatchObject({ phase: "done", source: "archive" });
  });
  it("preserves the archive and original title when the model fails, and keeps every later attempt", async () => {
    const f = fixture();
    f.round();
    const original = f.complete.getMockImplementation()!;
    f.complete.mockRejectedValueOnce(new Error("model unavailable"));
    await f.service.archive(f.paseo, "a");
    await f.service.settled("a");
    expect(f.agent.archivedAt).not.toBeNull();
    expect(f.agent.title).toBeNull();
    expect(f.service.read("a").history).toMatchObject([{ phase: "error", source: "archive" }]);
    f.complete.mockImplementation(original);
    await f.service.start(f.paseo, "a");
    await f.service.settled("a");
    await f.reopen();
    expect(f.service.read("a").history.map((job) => job.phase)).toEqual(["error", "done"]);
  });
  it("does not start the model if archiving fails and ignores duplicate archive requests", async () => {
    const f = fixture();
    f.round();
    f.archive.mockRejectedValueOnce(new Error("offline"));
    await expect(f.service.archive(f.paseo, "a")).rejects.toThrow("归档未完成");
    expect(f.complete).not.toHaveBeenCalled();
    expect(f.agent.archivedAt).toBeNull();
    expect(f.store.read("a").archiveRequest).toBeNull();
    await f.service.archive(f.paseo, "a");
    await f.service.archive(f.paseo, "a");
    await f.service.settled("a");
    expect(f.archive).toHaveBeenCalledTimes(2); // one failed attempt, one actual archive
    expect(f.complete).toHaveBeenCalledOnce();
  });
  it("verifies a lost archive acknowledgement without archiving the same session twice", async () => {
    const f = fixture();
    f.round();
    f.archive.mockImplementationOnce(async () => {
      f.agent.archivedAt = "2026-10-26T10:00:00Z";
      f.agent.status = "closed";
      throw new Error("acknowledgement lost");
    });
    expect(await f.service.archive(f.paseo, "a")).toEqual({ archived: true });
    await f.service.settled("a");
    expect(f.archive).toHaveBeenCalledOnce();
    expect(f.rename).toHaveBeenCalledOnce();
  });
  it("retains an unknown archive intent through offline recovery and later resumes without repeating the side effect", async () => {
    const f = fixture();
    f.round();
    f.archive.mockImplementationOnce(async () => {
      f.refresh.mockRejectedValueOnce(new Error("offline"));
      throw new Error("ack lost");
    });
    await expect(f.service.archive(f.paseo, "a")).rejects.toThrow("归档未完成");
    expect(f.store.read("a").archiveRequest).not.toBeNull();
    f.refresh.mockRejectedValueOnce(new Error("still offline"));
    expect(await f.service.recover(f.paseo)).toEqual({ resumed: 0 });
    expect(f.store.read("a").archiveRequest).not.toBeNull();
    f.agent.archivedAt = "2026-10-26T10:00:00Z";
    f.agent.status = "closed";
    expect(await f.service.recover(f.paseo)).toEqual({ resumed: 1 });
    await f.service.settled("a");
    expect(f.archive).toHaveBeenCalledOnce();
    expect(f.rename).toHaveBeenCalledOnce();
  });
});

describe("title write policy", () => {
  it.each([1, 2])("keeps an external rename during history read %i", async (read) => {
    const f = fixture();
    f.round();
    const original = f.refetch.getMockImplementation()!;
    f.refetch.mockImplementation(async () => {
      if (f.refetch.mock.calls.length === read) f.agent.title = "人工新标题";
      return original();
    });
    await f.service.automatic(f.paseo, "a");
    expect(f.agent.title).toBe("人工新标题");
    expect(f.rename).not.toHaveBeenCalled();
  });
  it("recovers first naming after failure without losing round deduplication", async () => {
    const f = fixture();
    f.round();
    f.complete.mockRejectedValueOnce(new Error("timeout"));
    await f.service.automatic(f.paseo, "a");
    await f.reopen();
    f.round();
    f.complete.mockResolvedValue({
      content: JSON.stringify({
        title: "补充会员权益",
        summary: "摘要",
        changed: false,
        reason: "同一目标",
      }),
    });
    await f.service.automatic(f.paseo, "a");
    await f.service.automatic(f.paseo, "a");
    expect(f.agent.title).toBe("补充会员权益");
    expect(f.rename).toHaveBeenCalledOnce();
    expect(f.store.read("a").rounds).toBe(2);
  });
  it("does not lock automatic naming after a failed manual write", async () => {
    const f = fixture();
    f.rename.mockRejectedValueOnce(new Error("failed"));
    await expect(f.service.rename(f.paseo, "a", "w", null, "人工标题")).rejects.toThrow();
    expect(f.store.read("a").protected).toBe(false);
  });
  it.each(["clear", "archive"])(
    "protects manual titles on %s and blocks bypass via apply",
    async (mode) => {
      const f = fixture();
      f.round();
      await f.service.rename(f.paseo, "a", "w", null, "人工验收标题");
      if (mode === "clear") {
        await f.service.queueClear(f.paseo, "a");
        await f.archive();
      } else await f.service.archive(f.paseo, "a");
      await f.service.settled("a");
      expect(f.agent.title).toBe("人工验收标题");
      const result = f.store.read("a").result!;
      expect(result.analysis.summary).toContain("会员");
      await expect(f.service.apply(f.paseo, "a", result.id)).rejects.toThrow();
      expect(f.rename).toHaveBeenCalledOnce();
    },
  );
});

it("confirms provisional title once and avoids duplicate writes across reload", async () => {
  const f = fixture();
  f.agent.title = "修复会员权益同步";
  f.round();
  await f.service.automatic(f.paseo, "a");
  await f.reopen();
  expect(f.store.read("a").establishedTitle).toBe(f.agent.title);
  f.round();
  await f.service.automatic(f.paseo, "a");
  expect(f.rename).not.toHaveBeenCalled();
  expect(f.service.read("a").job?.feedback).toBe("unchanged");
  await expect(f.service.apply(f.paseo, "a", f.store.read("a").result!.id)).rejects.toThrow();
});
it("checks the title seen by the initiating client", async () => {
  const f = fixture();
  f.round();
  f.agent.title = "外部修改";
  await f.service.start(f.paseo, "a", { expectedTitle: null, workspaceId: "w" });
  await f.service.settled("a");
  expect(f.complete).not.toHaveBeenCalled();
  expect(f.rename).not.toHaveBeenCalled();
  expect(f.service.read("a").job?.feedback).toBe("changed");
});
it("keeps an established title after a model outage and a refinement", async () => {
  const f = fixture();
  f.round();
  await f.service.automatic(f.paseo, "a");
  f.round();
  f.complete.mockRejectedValueOnce(new Error("timeout"));
  await f.service.automatic(f.paseo, "a");
  f.round();
  f.complete.mockResolvedValueOnce({
    content: JSON.stringify({
      summary: "摘要",
      reason: "相同",
      changed: false,
      title: "会员变更测试",
    }),
  });
  await f.service.automatic(f.paseo, "a");
  expect(f.rename).toHaveBeenCalledOnce();
  expect(f.agent.title).toBe("修复会员权益同步");
});
it("confirms lost manual acknowledgements without issuing a second write", async () => {
  const f = fixture();
  f.rename.mockImplementationOnce(async (_, title) => {
    f.agent.title = title;
    throw new Error("timeout");
  });
  await f.service.rename(f.paseo, "a", "w", null, "测试人工命名");
  expect(f.rename).toHaveBeenCalledOnce();
  expect(f.store.read("a").protected).toBe(true);
});
it("retains legacy protection through archive recovery without repairing an unused candidate", async () => {
  const f = fixture();
  f.round();
  f.agent.title = "旧人工标题";
  f.store.update("a", (s) => ({ ...s, title: f.agent.title, protected: true }));
  await f.service.queueClear(f.paseo, "a");
  await f.reopen();
  f.complete.mockResolvedValueOnce({
    content: JSON.stringify({ title: "", summary: "归档摘要", changed: true, reason: "收尾" }),
  });
  await f.archive();
  await f.service.settled("a");
  expect(f.complete).toHaveBeenCalledOnce();
  expect(f.rename).not.toHaveBeenCalled();
  expect(f.store.read("a").result?.analysis.summary).toBe("归档摘要");
});
it("reuses only a verified summary prefix", async () => {
  const f = fixture();
  f.round();
  await f.service.automatic(f.paseo, "a");
  f.round();
  await f.service.automatic(f.paseo, "a");
  const prompt = () => JSON.parse(f.complete.mock.calls.at(-1)![0][1]!.content);
  expect(prompt().previousSummary).toContain("会员");
  f.store.update("a", (s) => ({ ...s, result: { ...s.result!, fingerprint: "bad" } }));
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  expect(prompt().previousSummary).toBeUndefined();
});
it("skips assistant-only sessions", async () => {
  const f = fixture();
  f.add("assistant_message", "自动消息");
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  expect(f.complete).not.toHaveBeenCalled();
  expect(f.service.read("a").job?.feedback).toBe("empty");
});
it("honors a reduced title length before committing", async () => {
  const f = fixture();
  f.round();
  const original = f.complete.getMockImplementation()!;
  f.complete.mockImplementationOnce(async (...args) => {
    f.settings.maxLength = 3;
    return original(...args);
  });
  await f.service.automatic(f.paseo, "a");
  expect(f.rename).not.toHaveBeenCalled();
});

it("makes an explicit command authoritative even when automatic naming is off", async () => {
  const f = fixture();
  f.round();
  f.settings.enabled = false;
  await f.service.rename(f.paseo, "a", "w", null, "人工验收标题");
  f.complete.mockResolvedValueOnce({
    content: JSON.stringify({
      title: "更新验收标题",
      summary: "摘要",
      changed: false,
      reason: "相同目标",
    }),
  });
  await f.service.start(f.paseo, "a", { expectedTitle: "人工验收标题", workspaceId: "w" });
  await f.service.settled("a");
  expect(f.agent.title).toBe("更新验收标题");
  expect(f.store.read("a").protectionReason).toBe("command");
});
it("does not reapply a failed candidate after a manual same-title confirmation", async () => {
  const f = fixture();
  f.round();
  f.agent.title = "人工验收标题";
  f.rename.mockRejectedValueOnce(new Error("write failed"));
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  const result = f.store.read("a").result!;
  expect(result.retryable).toBe(true);
  await f.service.rename(f.paseo, "a", "w", f.agent.title, f.agent.title);
  await expect(f.service.apply(f.paseo, "a", result.id)).rejects.toThrow();
  expect(f.rename).toHaveBeenCalledOnce();
});
it("checks an unknown write on the next turn", async () => {
  const f = fixture();
  f.round();
  f.rename.mockImplementationOnce(async () => {
    f.refresh.mockRejectedValueOnce(new Error("offline"));
    throw new Error("timeout");
  });
  await expect(f.service.rename(f.paseo, "a", "w", null, "人工命名")).rejects.toThrow();
  expect(f.store.read("a").pendingManual).toBeDefined();
  await f.reopen();
  f.agent.title = "人工命名";
  await f.service.automatic(f.paseo, "a");
  expect(f.store.read("a").protectionReason).toBe("manual");
  expect(f.complete).not.toHaveBeenCalled();
});
it.each([1, 20])("limits automatic work to %i turns with no duplicate writes", async (limit) => {
  const f = fixture();
  f.settings.rounds = limit;
  for (let i = 0; i <= limit; i++) {
    f.round();
    await f.service.automatic(f.paseo, "a");
  }
  expect(f.complete).toHaveBeenCalledTimes(limit);
  expect(f.rename).toHaveBeenCalledOnce();
});
it("refuses cancel after a session is blocked and deleted so no zombie state is recreated", async () => {
  const f = fixture();
  await f.service.block("del-1");
  f.service.forget("del-1");
  expect(f.service.cancel("del-1")).toBe(false);
  expect(f.store.list().some((state) => state.agentId === "del-1")).toBe(false);
});
it("skips corrupted session title JSON files in store.list", async () => {
  const f = fixture();
  f.store.update("healthy", (state) => ({ ...state, agentId: "healthy" }));
  const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const badName = `${"a".repeat(64)}.json`;
  writeFileSync(join(f.home, "toolkit", "session-title", badName), "{broken json", "utf8");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const listed = f.store.list();
  warn.mockRestore();
  expect(listed.some((state) => state.agentId === "healthy")).toBe(true);
});

it("does not overwrite a finished archive job when a late archive hook arrives", async () => {
  const f = fixture();
  f.round();
  await f.service.archive(f.paseo, "a");
  await f.service.settled("a");
  expect(f.service.read("a").job?.phase).toBe("done");
  f.service.archived("a", f.agent.archivedAt ?? "2026-10-26T10:00:00Z", f.paseo);
  await f.service.settled("a");
  expect(f.service.read("a").job?.phase).toBe("done");
  expect(f.complete).toHaveBeenCalledTimes(1);
});

it("rejects queued rename when invalidated or disposed instead of claiming success", async () => {
  const f = fixture();
  f.round();
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  f.complete.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        entered();
        release = () => reject(new Error("done"));
      }),
  );
  await f.service.start(f.paseo, "a");
  await started;
  const pendingRename = f.service.rename(f.paseo, "a", "w", null, "人工标题");
  await new Promise((resolve) => setTimeout(resolve, 0));
  f.service.invalidate("a");
  release();
  await expect(pendingRename).rejects.toThrow("已取消");
  expect(f.rename).not.toHaveBeenCalled();
});

it("persists failure, updates jobs map, and reports onFailure when apply fails", async () => {
  const f = fixture();
  f.round();
  f.rename.mockRejectedValueOnce(new Error("write failed"));
  await f.service.start(f.paseo, "a");
  await f.service.settled("a");
  const result = f.store.read("a").result!;
  expect(result.retryable).toBe(true);

  f.rename.mockRejectedValueOnce(new Error("still failing"));
  await expect(f.service.apply(f.paseo, "a", result.id)).rejects.toThrow();
  expect(f.service.read("a").job?.phase).toBe("error");
  expect(f.service.read("a").error).toBeTruthy();
  expect(f.failures.some((event) => event.stage === "applying")).toBe(true);
});

it("第二个客户端接入不打断等待原生归档的命名，归档后只执行一次", async () => {
  const f = fixture();
  f.round();
  const job = await f.service.queueClear(f.paseo, "a");
  expect(await f.service.recover(f.paseo)).toEqual({ resumed: 0 });
  expect(f.store.read("a").archiveRequest?.jobId).toBe(job.id);
  await f.archive();
  await f.service.settled("a");
  expect(f.archive).toHaveBeenCalledOnce();
  expect(f.complete).toHaveBeenCalledOnce();
  expect(f.rename).toHaveBeenCalledOnce();
});
it.each(["error", "closed"])("无活动轮次的 %s 会话可改名和归档", async (status) => {
  const f = fixture();
  f.round();
  f.agent.status = status;
  await f.service.rename(f.paseo, "a", "w", null, "用户标题");
  expect(f.rename).toHaveBeenCalledOnce();
  await f.service.archive(f.paseo, "a");
  await f.service.settled("a");
  expect(f.archive).toHaveBeenCalledOnce();
  expect(f.rename).toHaveBeenCalledOnce();
});

it.each([false, true])("等待原生归档超时会核实实际结果，已归档 %s", async (archived) => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    f.round();
    await f.service.queueClear(f.paseo, "a");
    if (archived) {
      f.agent.archivedAt = "已归档";
      f.agent.status = "closed";
    }
    await vi.advanceTimersByTimeAsync(120000);
    await f.service.settled("a");
    expect(f.service.read("a").job?.phase).toBe(archived ? "done" : "error");
    expect(f.store.read("a").archiveRequest).toBeNull();
    expect(f.archive).not.toHaveBeenCalled();
    expect(f.rename).toHaveBeenCalledTimes(archived ? 1 : 0);
  } finally {
    vi.useRealTimers();
  }
});
it("恢复检查进行时取消任务，迟到快照不会重新启动命名", async () => {
  const f = fixture();
  f.round();
  const job = await f.service.queueClear(f.paseo, "a");
  await f.reopen();
  f.agent.archivedAt = "已归档";
  const pending = f.service.recover(f.paseo);
  expect(f.service.cancel("a", job.id)).toBe(true);
  expect(await pending).toEqual({ resumed: 0 });
  expect(f.service.read("a").job?.phase).toBe("canceled");
  expect(f.complete).not.toHaveBeenCalled();
});
it("已归档但仍有活动轮次时拒绝改名和归档", async () => {
  const f = fixture();
  f.agent.archivedAt = "已归档";
  f.agent.status = "running";
  await expect(f.service.rename(f.paseo, "a", "w", null, "人工标题")).rejects.toThrow("等待");
  await expect(f.service.archive(f.paseo, "a")).rejects.toThrow("等待");
  expect(f.rename).not.toHaveBeenCalled();
  expect(f.archive).not.toHaveBeenCalled();
});
it("新轮次作废未提交的归档意图，后续接入不能重新触发", async () => {
  const f = fixture();
  f.round();
  await f.service.queueClear(f.paseo, "a");
  f.service.invalidate("a");
  expect(f.store.read("a").archiveRequest).toBeNull();
  await f.archive();
  await f.service.recover(f.paseo);
  await f.service.settled("a");
  expect(f.complete).not.toHaveBeenCalled();
});
it("标题分片两种更新方式均保留修订检查和摘要失效，删除后可冷读重建", () => {
  const f = fixture();
  const { read, update, remove, summaries } = f.store;
  const current = read("a");
  update("a", current.revision, (x) => ({ ...x, title: "已保存" }));
  expect(summaries()[0]?.title).toBe("已保存");
  expect(() => update("a", current.revision, (x) => x)).toThrow("已变化");
  remove("a");
  expect(summaries()).toEqual([]);
  const saved = update("a", (x) => ({ ...x, agentId: "a", title: "新建" }));
  expect(saved.revision).toBe(1);
  expect(summaries()[0]?.title).toBe("新建");
  expect(createTitleStore(f.home).read("a")).toEqual(saved);
});

it("归档任务失败后收到 archived 事件重试时会清除旧的 job.failure", async () => {
  const f = fixture();
  f.round();
  f.archive.mockImplementationOnce(async () => {
    f.refresh.mockRejectedValueOnce(new Error("offline"));
    throw new Error("ack lost");
  });
  await expect(f.service.archive(f.paseo, "a")).rejects.toThrow("归档未完成");
  expect(f.service.read("a").job?.failure).toBeDefined();
  f.agent.archivedAt = "2026-10-26T10:00:00Z";
  f.agent.status = "closed";
  let capturedFailure: unknown = "unset";
  f.complete.mockImplementationOnce(async () => {
    capturedFailure = f.service.read("a").job?.failure;
    return {
      content: JSON.stringify({
        summary: "摘要",
        title: "重试后标题",
        changed: true,
        reason: "重试",
      }),
    };
  });
  f.service.archived("a", f.agent.archivedAt, f.paseo);
  await f.service.settled("a");
  expect(capturedFailure).toBeUndefined();
  expect(f.service.read("a").job?.phase).toBe("done");
  expect(f.service.read("a").job?.failure).toBeUndefined();
});

it("archive 失败且 refresh 异常留下 archiveRequest 后，未归档会话的 automatic 不会永久阻塞", async () => {
  const f = fixture();
  f.service.created("a", null, "w");
  f.round();
  f.archive.mockImplementationOnce(async () => {
    f.refresh.mockRejectedValueOnce(new Error("offline"));
    throw new Error("ack lost");
  });
  await expect(f.service.archive(f.paseo, "a")).rejects.toThrow("归档未完成");
  expect(f.store.read("a").archiveRequest).not.toBeNull();
  // 会话实际并未归档，完成新轮次触发 automatic 时应释放陈旧意图并继续命名。
  await f.service.automatic(f.paseo, "a");
  expect(f.store.read("a").archiveRequest).toBeNull();
  expect(f.rename).toHaveBeenCalledOnce();
});

it("archive 失败且 refresh 异常后若会话实际已归档，automatic 保留 archiveRequest 且不报错", async () => {
  const f = fixture();
  f.service.created("a", null, "w");
  f.round();
  f.archive.mockImplementationOnce(async () => {
    f.refresh.mockRejectedValueOnce(new Error("offline"));
    throw new Error("ack lost");
  });
  await expect(f.service.archive(f.paseo, "a")).rejects.toThrow("归档未完成");
  f.agent.archivedAt = "2026-10-26T10:00:00Z";
  f.agent.status = "closed";
  const beforeFailures = f.failures.length;
  await f.service.automatic(f.paseo, "a");
  expect(f.store.read("a").archiveRequest).not.toBeNull();
  expect(f.failures.length).toBe(beforeFailures);
  expect(f.rename).not.toHaveBeenCalled();
});
