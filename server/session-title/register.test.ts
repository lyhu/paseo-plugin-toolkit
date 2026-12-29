import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { readTitleFailure, type TitleJob } from "../../shared/session-title/contracts";
import { TITLE_MESSAGES } from "./errors";
import { registerSessionTitle } from "./register";
import { createTitleStore } from "./storage";

const cleanups: (() => void)[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function makeJob(phase: TitleJob["phase"], id: string): TitleJob {
  return {
    id,
    source: "command",
    at: "2026-12-29T10:00:00.000Z",
    phase,
    completed: 0,
    total: 0,
    error: phase === "error" ? TITLE_MESSAGES.modelFailed : null,
    result: null,
  };
}

it("readTitleFailure 拒绝不存在或非 error 阶段的任务，仅允许读取失败任务详情", async () => {
  const home = mkdtempSync(join(tmpdir(), "toolkit-title-register-"));
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  vi.stubEnv("PASEO_HOME", home);

  const store = createTitleStore(home);
  store.update("a", (state) => ({
    ...state,
    agentId: "a",
    jobs: [
      makeJob("done", "job-done"),
      makeJob("queued", "job-queued"),
      makeJob("error", "job-err"),
    ],
  }));

  const handlers = new Map<string, (input: unknown, context: unknown) => unknown>();
  const dispose = registerSessionTitle(
    {
      registerSettings: () => ({ read: async () => ({ status: "ready", values: {} }) }),
      handle: (contract: { name: string }, handler: never) => handlers.set(contract.name, handler),
      addHook: () => () => {},
    } as never,
    { resolve: () => ({ baseUrl: "", model: "", apiKey: "" }) } as never,
  );
  cleanups.push(() => void dispose());

  const handler = handlers.get(readTitleFailure.name)!;
  expect(() => handler({ agentId: "a", jobId: "job-missing" }, {})).toThrow(
    TITLE_MESSAGES.failureMissing,
  );
  expect(() => handler({ agentId: "a", jobId: "job-done" }, {})).toThrow(
    TITLE_MESSAGES.failureMissing,
  );
  expect(() => handler({ agentId: "a", jobId: "job-queued" }, {})).toThrow(
    TITLE_MESSAGES.failureMissing,
  );
  expect(handler({ agentId: "a", jobId: "job-err" }, {})).toMatchObject({
    agentId: "a",
    jobId: "job-err",
    message: TITLE_MESSAGES.modelFailed,
  });
});
