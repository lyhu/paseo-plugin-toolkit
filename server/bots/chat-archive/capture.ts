import type { StoredChatMessage } from "../../../shared/bots/chat-records";
import type { PaseoApi } from "../../platform/paseo/types";

// 从 Paseo 读取会话：整段时间线、单个回合与按 id 探测。所有函数失败时返回 null / error，
// 不抛出，调用方据此保留已有存档。

export const MAX_MESSAGE_CHARS = 16_000;
const PAGE_SIZE = 200;
/** 最多向前翻 50 页（约 10,000 个时间线条目），超过时标记为部分抓取。 */
const MAX_PAGES = 50;

type TimelineItem = {
  type?: string;
  text?: unknown;
  messageId?: unknown;
  clientMessageId?: unknown;
};

type TimelineEntry = {
  item?: TimelineItem;
  timestamp?: unknown;
  seqStart?: unknown;
  turnId?: unknown;
};

type Cursor = { epoch: string; seq: number };

/** Paseo 在时间线响应或快照里带回的 Agent 字段（只取存档需要的部分）。 */
export type SnapshotAgent = {
  id?: string;
  provider?: string;
  cwd?: string | null;
  title?: string | null;
  archivedAt?: string | null;
  workspaceId?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  lastUserMessageAt?: string | null;
  lastActivityAt?: string | null;
  status?: string;
};

type TimelinePage = {
  entries?: readonly TimelineEntry[];
  hasOlder?: boolean;
  startCursor?: Cursor | null;
  agent?: SnapshotAgent | null;
  error?: string | null;
};

type TimelineHandle = {
  refresh(): Promise<{ agent?: SnapshotAgent | null } | null | undefined>;
  timeline: {
    refetch(options: {
      direction: "tail" | "before";
      projection: "projected";
      limit: number;
      cursor?: Cursor;
      wholeTurns?: boolean;
    }): Promise<TimelinePage | null | undefined>;
  };
};

function handleOf(paseo: PaseoApi, agentId: string): TimelineHandle {
  return paseo.agents.ref(agentId) as unknown as TimelineHandle;
}

/** 从 projected 时间线条目提取用户与助手正文，忽略推理、工具调用和空消息。 */
export function messagesFromEntries(entries: readonly TimelineEntry[]): StoredChatMessage[] {
  const messages: StoredChatMessage[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const item = entry.item;
    if (!item || (item.type !== "user_message" && item.type !== "assistant_message")) continue;
    if (typeof item.text !== "string" || !item.text.trim()) continue;
    const seq =
      typeof entry.seqStart === "number" && Number.isInteger(entry.seqStart) && entry.seqStart >= 0
        ? entry.seqStart
        : undefined;
    const rawId =
      typeof item.messageId === "string" && item.messageId
        ? item.messageId
        : typeof item.clientMessageId === "string" && item.clientMessageId
          ? item.clientMessageId
          : seq !== undefined
            ? `seq-${seq}`
            : `msg-${messages.length}`;
    const id = rawId.slice(0, 300);
    if (seen.has(id)) continue;
    seen.add(id);
    messages.push({
      id,
      role: item.type === "user_message" ? "user" : "assistant",
      text: item.text.slice(0, MAX_MESSAGE_CHARS),
      at: typeof entry.timestamp === "string" ? entry.timestamp : null,
      ...(seq !== undefined ? { seq } : {}),
      ...(typeof entry.turnId === "string" && entry.turnId
        ? { turnId: entry.turnId.slice(0, 300) }
        : {}),
    });
  }
  return messages;
}

export interface FullCapture {
  messages: StoredChatMessage[];
  /** 读到了时间线开头；否则只是最近的一段。 */
  complete: boolean;
  agent: SnapshotAgent | null;
}

/** 按页读取整段时间线（从尾部向前翻页）。 */
export async function fetchFullTranscript(
  paseo: PaseoApi,
  agentId: string,
): Promise<FullCapture | null> {
  try {
    const handle = handleOf(paseo, agentId);
    let page = await handle.timeline.refetch({
      direction: "tail",
      projection: "projected",
      limit: PAGE_SIZE,
    });
    if (!page || page.error) return null;
    const agent = page.agent ?? null;
    const pages: (readonly TimelineEntry[])[] = [page.entries ?? []];
    let pagesRead = 1;
    while (page.hasOlder && page.startCursor && pagesRead < MAX_PAGES) {
      page = await handle.timeline.refetch({
        direction: "before",
        cursor: page.startCursor,
        projection: "projected",
        limit: PAGE_SIZE,
      });
      if (!page || page.error) return null;
      if (!page.entries?.length) break;
      pages.unshift(page.entries);
      pagesRead += 1;
    }
    // 页之间可能重叠：按 seqStart 去重并保持时间顺序。
    const bySeq = new Map<string, TimelineEntry>();
    for (const entries of pages)
      for (const entry of entries) {
        const key = typeof entry.seqStart === "number" ? `s${entry.seqStart}` : `i${bySeq.size}`;
        bySeq.set(key, entry);
      }
    const ordered = [...bySeq.values()].sort(
      (a, b) =>
        (typeof a.seqStart === "number" ? a.seqStart : 0) -
        (typeof b.seqStart === "number" ? b.seqStart : 0),
    );
    return {
      messages: messagesFromEntries(ordered),
      complete: !page.hasOlder,
      agent,
    };
  } catch {
    return null;
  }
}

/**
 * 读取刚结束的一个回合（Paseo 文档推荐的做法：尾部 1 条 + 整回合，再按 turnId 过滤）。
 * 结果为空（更新的回合已开始，或没有 turnId）时返回 null，调用方应标记为待对账。
 */
export async function fetchTurn(
  paseo: PaseoApi,
  agentId: string,
  turnId: string | null,
): Promise<{ messages: StoredChatMessage[]; agent: SnapshotAgent | null } | null> {
  if (!turnId) return null;
  try {
    const page = await handleOf(paseo, agentId).timeline.refetch({
      direction: "tail",
      projection: "projected",
      limit: 1,
      wholeTurns: true,
    });
    if (!page || page.error) return null;
    const entries = (page.entries ?? []).filter((entry) => entry.turnId === turnId);
    if (!entries.length) return null;
    return { messages: messagesFromEntries(entries), agent: page.agent ?? null };
  } catch {
    return null;
  }
}

export type ProbeResult =
  | { kind: "found"; agent: SnapshotAgent }
  | { kind: "missing" }
  | { kind: "error" };

/** 按 id 读取 Agent 快照：Paseo 对未知 Agent 返回空快照而不是错误。 */
export async function probeAgent(paseo: PaseoApi, agentId: string): Promise<ProbeResult> {
  try {
    const result = await handleOf(paseo, agentId).refresh();
    const agent = result?.agent ?? null;
    return agent ? { kind: "found", agent } : { kind: "missing" };
  } catch {
    return { kind: "error" };
  }
}
