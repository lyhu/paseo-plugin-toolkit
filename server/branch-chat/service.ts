import { randomUUID } from "node:crypto";
import {
  buildBranchContext,
  collectBranchMessages,
  fitDisplayText,
  selectDisplayMessages,
} from "../../shared/branch-chat/history";
import {
  BRANCH_MARKER_KIND,
  BRANCH_MARKER_VERSION,
  BRANCH_MESSAGE_KIND,
  BRANCH_MESSAGE_VERSION,
  BRANCH_METADATA_KEY,
  BRANCH_PLUGIN_ID,
  type BranchMarkerData,
  type BranchMessageData,
  type BranchMetadata,
} from "../../shared/branch-chat/timeline";
import { isAgentBusy } from "../../shared/core/paseo-helpers";
import { encodeBranchError, isTransientAgentStartError } from "../../shared/branch-chat/errors";
import type { BranchTarget, DomReplyAnchor } from "../../shared/branch-chat/contracts";
import type { PaseoApi } from "../platform/paseo/types";
import { TimelineWalkError, walkTimelineBackwards } from "../platform/paseo/timeline";
import { REPLY_ANCHOR_ERRORS, resolveDomReplyAnchor, type ReplyAnchorEntry } from "./dom-anchor";
import { newWorkspaceSource, type SourceWorkspaceDescriptor } from "./new-workspace";

/** 分支失败时返回给客户端的提示，客户端经 `tr()` 本地化。 */
export const BRANCH_ERRORS = {
  missing: "原对话不存在或已被删除",
  archived: "原对话已归档，无法分支",
  noWorkspace: "原对话不属于任何工作区，无法分支",
  internal: "内部会话不支持分支",
  busy: "对话仍在运行，请等待本轮结束后再分支",
  noModel: "无法确定当前模型，暂不能分支",
  empty: "当前对话还没有可分支的内容",
  history: "读取对话历史失败，请重试",
  workspace: "原工作区不存在，无法分支",
  newWorkspace: "创建新工作区失败，请重试",
  create: "创建分支对话失败，请重试",
} as const;

export class BranchChatError extends Error {
  /**
   * @param message `BRANCH_ERRORS` 中的提示。
   * @param options.detail 为 true 时把 `cause` 的原始错误附在提示后（见 {@link encodeBranchError}），
   *   让用户看到宿主或 Provider 返回的具体原因，而不只是「请重试」。
   */
  constructor(message: string, options?: { cause?: unknown; detail?: boolean }) {
    super(
      options?.detail ? encodeBranchError(message, errorMessage(options.cause)) : message,
      options?.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "BranchChatError";
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return error === undefined || error === null ? "" : String(error);
}

export interface BranchChatResult {
  agentId: string;
  workspaceId: string;
  messageCount: number;
}

/** 单次分支读取来源时间线的最大分页数，防止异常时间线无限拉取耗尽内存。 */
const MAX_SOURCE_TIMELINE_PAGES = 500;
/**
 * 创建分支会话的最多尝试次数。Provider 启动阶段偶发瞬时失败（如 Agent 进程没能拿到模型列表），
 * 换一个新会话重试一次通常即可成功；每次启动都要数秒到十几秒，因此只重试一次。
 */
const MAX_CREATE_ATTEMPTS = 2;
/** 重试前的等待，给 Provider 的账号 / 网络抖动留出恢复时间。 */
const CREATE_RETRY_DELAY_MS = 1_500;
/**
 * 重试的时间预算：Paseo 客户端等待插件 RPC 的默认上限是 60 秒，超时后即使服务端稍后创建成功，
 * 客户端也已报错、不会打开新会话。按上一次尝试的耗时估算，预计会超出预算时不再重试。
 */
const CREATE_RETRY_BUDGET_MS = 50_000;

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

function projectSourceEntry(raw: {
  seqStart: number;
  item: {
    type: string;
    text?: unknown;
    messageId?: unknown;
    pluginId?: unknown;
    kind?: unknown;
    data?: unknown;
  };
}): ReplyAnchorEntry | null {
  const { item } = raw;
  if (item.type === "user_message") {
    if (typeof item.text !== "string" || !item.text.trim()) return null;
    return { seqStart: raw.seqStart, item: { type: "user_message", text: item.text } };
  }
  if (item.type === "assistant_message") {
    if (typeof item.text !== "string" || !item.text.trim()) return null;
    return {
      seqStart: raw.seqStart,
      item: {
        type: "assistant_message",
        text: item.text,
        ...(typeof item.messageId === "string" ? { messageId: item.messageId } : {}),
      },
    };
  }
  if (
    item.type === "plugin" &&
    item.pluginId === BRANCH_PLUGIN_ID &&
    item.kind === BRANCH_MESSAGE_KIND
  ) {
    return {
      seqStart: raw.seqStart,
      item: {
        type: "plugin",
        pluginId: item.pluginId,
        kind: item.kind,
        data: item.data,
      },
    };
  }
  return null;
}

async function readSourceEntries(
  timeline: Parameters<typeof walkTimelineBackwards>[0],
  signal: AbortSignal,
): Promise<ReplyAnchorEntry[]> {
  const entries: ReplyAnchorEntry[] = [];
  try {
    // projected 投影合并助手流式分块；冻结 tail 上界，避免读取期间混入新轮次。
    // 每页即时投影裁剪，仅保留文本消息与嵌套分支条目，立即丢弃巨型 tool_call / tool_result 载荷。
    await walkTimelineBackwards(
      timeline,
      {
        signal,
        limit: 100,
        projection: "projected",
        freezeTail: true,
        maxPages: MAX_SOURCE_TIMELINE_PAGES,
      },
      (page) => {
        for (const entry of page.entries) {
          const projected = projectSourceEntry(entry as ReplyAnchorEntry);
          if (projected) entries.push(projected);
        }
      },
    );
  } catch (error) {
    if (error instanceof TimelineWalkError)
      throw new BranchChatError(BRANCH_ERRORS.history, { cause: error, detail: true });
    throw error;
  }
  return entries;
}

/**
 * 从来源会话的当前进度创建分支会话：
 * 1. 同一 Provider / 模型 / 模式 / 思考档位 / Provider 选项；默认放在同一工作区，
 *    `target: "workspace"` 时先按 {@link newWorkspaceSource} 新建工作区；
 * 2. 继承的历史写入新会话的系统提示，让模型据此继续；
 * 3. 继承的消息逐条写成 Toolkit 时间线条目，由客户端渲染器平铺显示，末尾放「从聊天中继续」分隔线。
 * 不发送任何附件，也不自动发起一轮对话。
 *
 * 耗时几乎全在第 2 步新会话的 Provider 启动上（与原生分叉相同）。启动阶段的瞬时失败自动重试一次，
 * 最终失败时把宿主或 Provider 的原始错误附在提示后（见 {@link encodeBranchError}）。
 */
export async function createBranchChat(
  paseo: PaseoApi,
  input: { sourceAgentId: string; domReplyAnchor?: DomReplyAnchor; target?: BranchTarget },
  options: { signal?: AbortSignal; now?: () => Date; retryDelayMs?: number } = {},
): Promise<BranchChatResult> {
  const signal = options.signal ?? new AbortController().signal;
  const startedAt = Date.now();
  const source = paseo.agents.ref(input.sourceAgentId);
  const refreshed = await source.refresh().catch((error: unknown) => {
    throw new BranchChatError(BRANCH_ERRORS.missing, { cause: error });
  });
  const snapshot = refreshed?.agent;
  if (!snapshot) throw new BranchChatError(BRANCH_ERRORS.missing);
  if (snapshot.archivedAt) throw new BranchChatError(BRANCH_ERRORS.archived);
  if (snapshot.internal) throw new BranchChatError(BRANCH_ERRORS.internal);
  const workspaceId = snapshot.workspaceId;
  if (!workspaceId) throw new BranchChatError(BRANCH_ERRORS.noWorkspace);
  // 从最新进度分支需要等待本轮结束；过渡方案 A2 指向的是已完成的回复，与原生分叉一样允许运行中分支。
  if (isAgentBusy(snapshot) && !input.domReplyAnchor) throw new BranchChatError(BRANCH_ERRORS.busy);
  const model = snapshot.model ?? snapshot.runtimeInfo?.model ?? null;
  // Paseo 要求 `provider/model` 形式，缺少模型时宿主会拒绝创建。
  if (!model) throw new BranchChatError(BRANCH_ERRORS.noModel);

  let entries = await readSourceEntries(source.timeline, signal);
  if (input.domReplyAnchor) {
    const anchor = resolveDomReplyAnchor(entries, input.domReplyAnchor);
    if (!anchor.ok) throw new BranchChatError(REPLY_ANCHOR_ERRORS[anchor.reason]);
    entries = entries.filter((entry) => entry.seqStart <= anchor.throughSeq);
  }
  const messages = collectBranchMessages(entries);
  if (messages.length === 0) throw new BranchChatError(BRANCH_ERRORS.empty);

  const sourceWorkspace = paseo.workspaces.ref(workspaceId);
  const descriptor = await sourceWorkspace.refresh().catch(() => null);
  if (!descriptor) throw new BranchChatError(BRANCH_ERRORS.workspace);

  const branchId = randomUUID();
  const sourceTitle = snapshot.title?.trim() || null;
  const modeId = snapshot.currentModeId ?? snapshot.runtimeInfo?.modeId ?? undefined;
  const thinkingOptionId =
    snapshot.thinkingOptionId ?? snapshot.runtimeInfo?.thinkingOptionId ?? undefined;
  const metadata: BranchMetadata = {
    version: 1,
    branchId,
    sourceAgentId: snapshot.id,
    sourceTitle,
    messageCount: messages.length,
    createdAt: (options.now?.() ?? new Date()).toISOString(),
  };

  let workspace = sourceWorkspace;
  let createdWorkspace = false;
  if (input.target === "workspace") {
    const source = newWorkspaceSource(descriptor as SourceWorkspaceDescriptor, snapshot.cwd);
    if (!source) throw new BranchChatError(BRANCH_ERRORS.newWorkspace);
    try {
      workspace = await paseo.workspaces.create({
        idempotencyKey: `${branchId}:workspace`,
        source,
      });
    } catch (error) {
      throw new BranchChatError(BRANCH_ERRORS.newWorkspace, { cause: error, detail: true });
    }
    createdWorkspace = true;
  }
  // 半成品分支会误导用户：专为本次分支新建的工作区整个归档（连同 worktree），否则只归档新会话。
  const discardWorkspace = async () => {
    if (createdWorkspace)
      await paseo.workspaces.archive(workspace, { force: true }).catch(() => {});
  };

  const config = {
    provider: `${snapshot.provider}/${model}`,
    ...(modeId ? { modeId } : {}),
    ...(thinkingOptionId ? { thinkingOptionId } : {}),
    ...(snapshot.options ? { options: { ...snapshot.options } } : {}),
    systemPrompt: buildBranchContext({ messages, sourceTitle, cwd: snapshot.cwd }),
  };
  let agent;
  const retryDelayMs = options.retryDelayMs ?? CREATE_RETRY_DELAY_MS;
  for (let attempt = 1; ; attempt++) {
    const attemptStartedAt = Date.now();
    try {
      // 宿主按幂等键记住失败结果，重试必须换新的会话 id 与幂等键；失败的创建不会留下会话记录。
      agent = await workspace.agents.create({
        agentId: randomUUID(),
        idempotencyKey: attempt === 1 ? branchId : `${branchId}:retry-${attempt - 1}`,
        config,
        metadata: { [BRANCH_METADATA_KEY]: metadata },
      });
      break;
    } catch (error) {
      const now = Date.now();
      const retry =
        attempt < MAX_CREATE_ATTEMPTS &&
        !signal.aborted &&
        isTransientAgentStartError(errorMessage(error)) &&
        now - startedAt + (now - attemptStartedAt) + retryDelayMs <= CREATE_RETRY_BUDGET_MS;
      console.warn(
        `[Toolkit] Branch chat: creating the agent failed (attempt ${attempt}/${MAX_CREATE_ATTEMPTS}${retry ? ", retrying" : ""})`,
        error,
      );
      if (retry) {
        await delay(retryDelayMs, signal);
        if (!signal.aborted) continue;
      }
      await discardWorkspace();
      throw new BranchChatError(BRANCH_ERRORS.create, { cause: error, detail: true });
    }
  }

  try {
    const { shown, omitted } = selectDisplayMessages(messages);
    const marker = (variant: BranchMarkerData["variant"]): BranchMarkerData => ({
      branchId,
      variant,
      sourceAgentId: snapshot.id,
      sourceWorkspaceId: workspaceId,
      sourceTitle,
      shown: shown.length,
      omitted,
    });
    if (omitted > 0) {
      await agent.timeline.append({
        type: "plugin",
        id: `${branchId}:omitted`,
        kind: BRANCH_MARKER_KIND,
        version: BRANCH_MARKER_VERSION,
        data: marker("omitted"),
      });
    }
    // 逐条顺序写入，保证时间线顺序与原对话一致。
    for (const [index, message] of shown.entries()) {
      const fitted = fitDisplayText(message.text);
      const data: BranchMessageData = {
        branchId,
        role: message.role,
        text: fitted.text,
        ...(fitted.truncated ? { truncated: true } : {}),
      };
      await agent.timeline.append({
        type: "plugin",
        id: `${branchId}:${index}`,
        kind: BRANCH_MESSAGE_KIND,
        version: BRANCH_MESSAGE_VERSION,
        data,
      });
    }
    await agent.timeline.append({
      type: "plugin",
      id: `${branchId}:continue`,
      kind: BRANCH_MARKER_KIND,
      version: BRANCH_MARKER_VERSION,
      data: marker("continue"),
    });
  } catch (error) {
    console.warn("[Toolkit] Branch chat: writing the inherited messages failed", error);
    // 半成品分支会误导用户，尽力归档后再报告失败。
    await agent.archive().catch(() => {});
    await discardWorkspace();
    throw new BranchChatError(BRANCH_ERRORS.create, { cause: error, detail: true });
  }

  return {
    agentId: agent.id,
    workspaceId: createdWorkspace ? workspace.id : workspaceId,
    messageCount: messages.length,
  };
}
