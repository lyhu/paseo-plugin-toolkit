import type { PluginComposer } from "@getpaseo/plugin/client";
import type {
  EnhanceReason,
  EnhanceRequest,
  EnhanceResult,
} from "../../../shared/chat-view/enhance";

/** Agent 输入框的解析范围；草稿与新建工作区不带任何范围。 */
export interface EnhanceScope {
  agentId?: string;
  workspaceId?: string;
}

export type EnhanceStatus = "idle" | "loading" | "error" | "applied";

/**
 * 一个输入框的增强状态。快照（expected/after）留在状态里，`view(prompt)` 据此
 * 判断此刻该显示什么；文本一旦不同就退回 idle，迟到的响应也因此无法落地。
 */
export type EnhanceState =
  | { status: "idle" }
  | { status: "loading"; token: number; expected: string }
  | { status: "error"; token: number; expected: string; reason: EnhanceReason }
  | { status: "applied"; token: number; after: string; before: string };

export type EnhanceOutcome =
  | { kind: "applied" }
  | { kind: "stale" }
  | { kind: "notApplied"; reason: EnhanceReason };

export type EnhanceUndoOutcome =
  | { kind: "restored" }
  | { kind: "unavailable" }
  | { kind: "failed"; reason: EnhanceReason };

export interface EnhanceRunOptions {
  preview?: EnhanceRequest["preview"];
  /** 发给模型的文本；默认取发起时的输入框文本。 */
  request?: string;
  /** 还原时要写回的文本；默认取发起时的输入框文本。 */
  before?: string;
  /** 模型解析与项目上下文用。 */
  scope?: EnhanceScope;
}

export interface EnhanceSessionOptions {
  /** 发起一次增强请求（通常是 `client.rpc(enhancePromptRpc, …)`）。 */
  rpc(input: EnhanceRequest): Promise<EnhanceResult>;
  /** 读实时输入框；响应回来后用它确认原文没变，并把结果写到它上面。 */
  getComposer(): PluginComposer | undefined;
}

export interface EnhanceSession {
  subscribe(listener: () => void): () => void;
  getState(): EnhanceState;
  /** 这个 prompt 此刻应显示的按钮状态；与快照不符就退回 idle。 */
  view(prompt: string): EnhanceStatus;
  /** 发起一次增强。只有原文仍是发起时的样子，结果才会写回输入框。 */
  run(options?: EnhanceRunOptions): Promise<EnhanceOutcome>;
  /** 还原最近一次成功的增强；只在文本仍是增强版本时可用。 */
  undo(): EnhanceUndoOutcome;
  /** 输入框文本变了：作废挂起的加载/失败态与还原态。 */
  sync(prompt: string): void;
  /** 禁用或卸载：任何未完成的响应都不能落地。 */
  reset(): void;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return String(error);
}

/**
 * 一个输入框的增强会话：加载/失败/还原状态、token 竞态保护与输入框写回都收在这里。
 * 调用方（按钮、`/enhance`）只需要 `run`、`undo` 和一个 `view(prompt)` 投影。
 */
export function createEnhanceSession(options: EnhanceSessionOptions): EnhanceSession {
  const { rpc, getComposer } = options;
  let state: EnhanceState = { status: "idle" };
  let nextToken = 0;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const set = (next: EnhanceState) => {
    state = next;
    emit();
  };
  const isCurrent = (token: number) => state.status === "loading" && state.token === token;

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getState: () => state,
    view(prompt) {
      switch (state.status) {
        case "loading":
        case "error":
          return prompt === state.expected ? state.status : "idle";
        case "applied":
          return prompt === state.after ? "applied" : "idle";
        default:
          return "idle";
      }
    },
    async run(runOptions = {}) {
      const start = getComposer();
      if (!start) return { kind: "stale" };
      const expected = start.prompt;
      const request = runOptions.request ?? expected;
      const token = ++nextToken;
      set({ status: "loading", token, expected });

      const input: EnhanceRequest = {
        ...(runOptions.preview ? { preview: runOptions.preview } : {}),
        raw: request,
        ...(runOptions.scope?.agentId ? { agentId: runOptions.scope.agentId } : {}),
        ...(runOptions.scope?.workspaceId ? { workspaceId: runOptions.scope.workspaceId } : {}),
      };
      let result: EnhanceResult;
      try {
        result = await rpc(input);
      } catch (error) {
        if (!isCurrent(token)) return { kind: "stale" };
        const reason: EnhanceReason = { code: "requestFailed", detail: messageOf(error) };
        set({ status: "error", token, expected, reason });
        return { kind: "notApplied", reason };
      }
      if (!isCurrent(token)) return { kind: "stale" };
      if (!result.applied) {
        if (result.reason.code === "equivalent") set({ status: "idle" });
        else set({ status: "error", token, expected, reason: result.reason });
        return { kind: "notApplied", reason: result.reason };
      }

      // await 期间用户可能继续输入。以此刻的输入框快照为准；原文不同就丢弃结果。
      const composer = getComposer();
      if (!composer || composer.prompt !== expected) {
        set({ status: "idle" });
        return { kind: "stale" };
      }
      try {
        composer.setPrompt(result.enhanced);
      } catch (error) {
        const reason: EnhanceReason = { code: "requestFailed", detail: messageOf(error) };
        set({ status: "error", token, expected, reason });
        return { kind: "notApplied", reason };
      }
      set({
        status: "applied",
        token,
        after: result.enhanced,
        before: runOptions.before ?? expected,
      });
      return { kind: "applied" };
    },
    undo() {
      if (state.status !== "applied") return { kind: "unavailable" };
      const composer = getComposer();
      if (!composer || composer.prompt !== state.after) return { kind: "unavailable" };
      try {
        composer.setPrompt(state.before);
      } catch (error) {
        // 写回失败时保留还原态，用户还能再点一次；不要先把状态清掉。
        const reason: EnhanceReason = { code: "requestFailed", detail: messageOf(error) };
        return { kind: "failed", reason };
      }
      set({ status: "idle" });
      return { kind: "restored" };
    },
    sync(prompt) {
      if (state.status === "idle") return;
      const stale = state.status === "applied" ? prompt !== state.after : prompt !== state.expected;
      if (!stale) return;
      set({ status: "idle" });
    },
    reset() {
      if (state.status === "idle") return;
      nextToken++;
      set({ status: "idle" });
    },
  };
}
