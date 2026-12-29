import { expect, it } from "vitest";
import type { TitleJob } from "../../shared/session-title/contracts";
import { TITLE_ADVICE, TITLE_MESSAGES, titleFailureAdvice } from "./errors";
import { buildFailureDetail } from "./failure-detail";

function failedJob(overrides: Partial<TitleJob> = {}): TitleJob {
  return {
    id: "job-a",
    source: "command",
    phase: "error",
    at: "2026-12-29T10:14:21.000Z",
    completed: 0,
    total: 0,
    error: TITLE_MESSAGES.unavailable,
    result: null,
    failure: {
      id: "failure-a",
      reason: "session.unavailable",
      stage: "reading",
      causes: [
        { name: "TitleFailureError", message: TITLE_MESSAGES.unavailable },
        {
          name: "DaemonConnectionError",
          message: "Caller-scoped context.paseo cannot be used after its handler returned",
        },
      ],
    },
    ...overrides,
  };
}

it("combines the job summary with the logged record and suggests a plugin reload", () => {
  const detail = buildFailureDetail({
    agentId: "a",
    job: failedJob(),
    record: {
      id: "failure-a",
      at: "2026-12-29T10:14:21.621Z",
      reason: "session.unavailable",
      durationMs: 3,
      plugin: "0.8.1",
      platform: "darwin",
      context: { model: "deepseek-chat", endpoint: "https://api.example.com" },
      error: { name: "TitleFailureError", message: "x" },
    },
    logFile: "/tmp/failures.jsonl",
  });
  expect(detail).toMatchObject({
    failureId: "failure-a",
    at: "2026-12-29T10:14:21.621Z",
    stage: "reading",
    reason: "session.unavailable",
    message: TITLE_MESSAGES.unavailable,
    advice: TITLE_ADVICE.scopedClient,
    durationMs: 3,
    model: "deepseek-chat",
    endpoint: "https://api.example.com",
    plugin: "0.8.1",
    logged: true,
  });
  expect(detail.causes).toHaveLength(2);
  expect(JSON.parse(detail.diagnostic)).toMatchObject({ id: "failure-a", durationMs: 3 });
});

it("falls back to the job summary when the log record has rotated away", () => {
  const detail = buildFailureDetail({
    agentId: "a",
    job: failedJob(),
    record: null,
    logFile: "/tmp/failures.jsonl",
  });
  expect(detail).toMatchObject({ logged: false, at: "2026-12-29T10:14:21.000Z", model: null });
  expect(JSON.parse(detail.diagnostic)).toMatchObject({ jobId: "job-a", failureId: "failure-a" });
});

it("handles legacy failed jobs without a stored failure summary", () => {
  const detail = buildFailureDetail({
    agentId: "a",
    job: failedJob({ failure: undefined, error: TITLE_MESSAGES.modelFailed }),
    record: null,
    logFile: "/tmp/failures.jsonl",
  });
  expect(detail).toMatchObject({
    failureId: null,
    reason: null,
    causes: [],
    message: TITLE_MESSAGES.modelFailed,
    advice: TITLE_ADVICE.unknown,
  });
});

it("maps reasons to actionable advice", () => {
  expect(titleFailureAdvice("provider.timeout")).toBe(TITLE_ADVICE.timeout);
  expect(titleFailureAdvice("provider.http")).toBe(TITLE_ADVICE.provider);
  expect(titleFailureAdvice("config.model")).toBe(TITLE_ADVICE.config);
  expect(
    titleFailureAdvice("session.unavailable", [{ name: "Error", message: "Daemon client closed" }]),
  ).toBe(TITLE_ADVICE.daemonClosed);
  expect(titleFailureAdvice("session.unavailable")).toBe(TITLE_ADVICE.unavailable);
});

it("redacts secrets in the top-level message field defensively", () => {
  const fromJob = buildFailureDetail({
    agentId: "a",
    job: failedJob({ error: "failed with Bearer abcdefghijkl api_key=secret123" }),
    record: null,
    logFile: "/tmp/failures.jsonl",
  });
  expect(fromJob.message).not.toMatch(/abcdefghijkl|secret123/);
  expect(JSON.parse(fromJob.diagnostic).message).not.toMatch(/abcdefghijkl|secret123/);

  const fromRecord = buildFailureDetail({
    agentId: "a",
    job: failedJob({ error: null }),
    record: { message: "upstream token=tok-secret-999" },
    logFile: "/tmp/failures.jsonl",
  });
  expect(fromRecord.message).not.toMatch(/tok-secret-999/);
});
