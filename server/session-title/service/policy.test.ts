import { describe, expect, it } from "vitest";
import { ProviderFailure } from "../../../shared/models/failure";
import type { TitleJob, TitleResult } from "../../../shared/session-title/contracts";
import { InvalidTitleError, TITLE_MESSAGES, TitleFailureError } from "../errors";
import { type TitleState } from "../storage";
import {
  errorFeedback,
  establishedTitle,
  extractProvisionalTitle,
  preserveArchiveTitle,
  safeError,
  titleDecision,
  titleStage,
} from "./policy";

function makeResult(overrides: Partial<TitleResult> = {}): TitleResult {
  return {
    id: "res-1",
    agentId: "agent-1",
    workspaceId: "ws-1",
    previousTitle: "旧标题",
    epoch: "epoch-1",
    archivedAt: null,
    fingerprint: "fp-1",
    messages: 2,
    through: 2,
    at: "2026-01-01T00:00:00.000Z",
    applied: false,
    analysis: {
      title: "新标题",
      summary: "摘要",
      changed: true,
      reason: "主题变化",
    },
    ...overrides,
  };
}

function makeJob(overrides: Partial<TitleJob> = {}): TitleJob {
  return {
    id: "job-1",
    source: "automatic",
    at: "2026-01-01T00:00:00.000Z",
    phase: "done",
    completed: 1,
    total: 1,
    error: null,
    result: null,
    ...overrides,
  };
}

function makeState(overrides: Partial<TitleState> = {}): TitleState {
  return {
    revision: 0,
    agentId: "agent-1",
    workspaceId: "ws-1",
    archivedAt: null,
    jobs: [],
    archiveRequest: null,
    observedCreation: true,
    rounds: 0,
    epoch: "epoch-1",
    lastRequest: null,
    title: null,
    protected: false,
    result: null,
    error: null,
    deleting: false,
    deletedProvider: null,
    deletedProviderPending: null,
    ...overrides,
  };
}

describe("session-title/service/policy", () => {
  it("establishedTitle 按显式记录 -> 最近已应用任务 -> 当前已应用结果的优先级返回", () => {
    const appliedFromJob = makeResult({
      analysis: { title: "任务标题", summary: "", changed: true, reason: "r" },
      applied: true,
    });
    const appliedFromState = makeResult({
      analysis: { title: "结果标题", summary: "", changed: true, reason: "r" },
      applied: true,
    });

    expect(
      establishedTitle(
        makeState({
          establishedTitle: "显式标题",
          jobs: [makeJob({ result: appliedFromJob })],
          result: appliedFromState,
        }),
      ),
    ).toBe("显式标题");

    expect(
      establishedTitle(
        makeState({
          jobs: [
            makeJob({ result: makeResult({ applied: false }) }),
            makeJob({ result: appliedFromJob }),
          ],
          result: appliedFromState,
        }),
      ),
    ).toBe("任务标题");

    expect(establishedTitle(makeState({ result: appliedFromState }))).toBe("结果标题");
    expect(establishedTitle(makeState())).toBeNull();
  });

  it("preserveArchiveTitle 在受保护、待定手动改名或外部改名时仅保留摘要", () => {
    expect(preserveArchiveTitle(makeState({ protected: true }), "任意")).toBe(true);
    expect(
      preserveArchiveTitle(
        makeState({
          pendingManual: { previousTitle: "a", title: "b", workspaceId: "ws-1" },
        }),
        null,
      ),
    ).toBe(true);
    expect(preserveArchiveTitle(makeState({ establishedTitle: "已确立" }), "外部改名")).toBe(true);
    expect(preserveArchiveTitle(makeState({ establishedTitle: "已确立" }), "已确立")).toBe(false);
    expect(preserveArchiveTitle(makeState(), null)).toBe(false);
  });

  it("titleDecision 正确区分 summary、unchanged 与 write", () => {
    const changed = makeResult({ previousTitle: "旧标题" });
    const same = makeResult({
      previousTitle: "旧标题",
      analysis: { title: " 旧标题 ", summary: "摘要", changed: true, reason: "r" },
    });
    const notChanged = makeResult({
      previousTitle: "已确立",
      analysis: { title: "新标题", summary: "摘要", changed: false, reason: "r" },
    });

    expect(titleDecision(makeState({ protected: true }), "automatic", changed)).toBe("summary");
    expect(titleDecision(makeState({ protected: true }), "command", changed)).toBe("write");
    expect(titleDecision(makeState({ establishedTitle: "已确立" }), "archive", changed)).toBe(
      "summary",
    );
    expect(titleDecision(makeState({ establishedTitle: "已确立" }), "automatic", notChanged)).toBe(
      "summary",
    );
    expect(titleDecision(makeState(), "automatic", same)).toBe("unchanged");
    expect(titleDecision(makeState(), "automatic", changed)).toBe("write");
  });

  it("safeError 将截断、领域错误与中文错误规范化", () => {
    expect(safeError(new ProviderFailure("truncatedOutput", "cut"))).toBe(TITLE_MESSAGES.truncated);
    expect(safeError(new TitleFailureError("session.busy", TITLE_MESSAGES.busy))).toBe(
      TITLE_MESSAGES.busy,
    );
    expect(safeError(new Error("上游连接已断开"))).toBe("上游连接已断开");
    expect(safeError(new Error("network reset"))).toBe(TITLE_MESSAGES.modelFailed);
    expect(safeError("unknown")).toBe(TITLE_MESSAGES.modelFailed);
  });

  it("titleStage 正确映射已知阶段与回退阶段", () => {
    expect(titleStage("queued", "start")).toBe("archive");
    expect(titleStage("reading", "start")).toBe("reading");
    expect(titleStage("summarizing", "start")).toBe("summarizing");
    expect(titleStage("applying", "start")).toBe("applying");
    expect(titleStage("done", "automatic")).toBe("automatic");
  });

  it("errorFeedback 正确映射超时与领域错误反馈标识", () => {
    expect(errorFeedback(new ProviderFailure("timeout", "t"))).toBe("timeout");
    expect(errorFeedback(new TitleFailureError("session.titleChanged", "x"))).toBe("changed");
    expect(errorFeedback(new TitleFailureError("session.contentChanged", "x"))).toBe("changed");
    expect(errorFeedback(new TitleFailureError("archive.changed", "x"))).toBe("changed");
    expect(errorFeedback(new TitleFailureError("config.model", "x"))).toBe("config");
    expect(errorFeedback(new TitleFailureError("history.empty", "x"))).toBe("empty");
    expect(errorFeedback(new TitleFailureError("paseo.writeFailed", "x"))).toBe("write");
    expect(errorFeedback(new InvalidTitleError("bad", 20))).toBe("invalid");
    expect(errorFeedback(new TitleFailureError("canceled", "x"))).toBeUndefined();
    expect(errorFeedback(new Error("other"))).toBeUndefined();
  });

  it("extractProvisionalTitle 提取首行非空文本并折叠空白截断 60 字符", () => {
    expect(extractProvisionalTitle("\n  \n  你好   世界\t测试  \n第二行")).toBe("你好 世界 测试");
    expect(extractProvisionalTitle("a".repeat(80))?.length).toBe(60);
    expect(extractProvisionalTitle("   \n\t  ")).toBeUndefined();
  });
});
