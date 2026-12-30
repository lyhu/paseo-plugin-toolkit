import { BOT_LABEL } from "../../shared/bots/bot";
import type { PaseoApi } from "../platform/paseo/types";
import type { WorkspaceQuestion } from "./model";

/** 最多参考的会话数：按最近提问时间取前几个，每个只读一页尾部时间线。 */
const MAX_AGENTS = 8;
const MAX_LIST_PAGES = 5;
const LIST_PAGE_SIZE = 200;
/** 每个会话尾页读取的条目数（含助手消息与工具调用）。 */
const TAIL_LIMIT = 60;
const MAX_QUESTIONS = 40;
/** 单条提问保留的开头长度；判断意图只需开头，长粘贴内容不必全部外发。 */
const MAX_QUESTION_CHARS = 600;
const MAX_TOTAL_CHARS = 12_000;

const normalize = (text: string) => text.replace(/\s+/g, "").toLowerCase();

function parseTime(value: string | null | undefined): number {
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : 0;
}

/**
 * 读取工作区最近的用户提问（新到旧），作为草稿输入框预判的上下文。
 * 只读用户本人在普通会话中发送的文本：跳过机器人会话与后台 Agent（其「用户消息」
 * 多为程序生成），不读取助手回复、工具输出与附件。单个会话读取失败时跳过，不影响整体。
 */
export async function readWorkspaceQuestions(
  paseo: PaseoApi,
  workspaceId: string,
  signal: AbortSignal,
): Promise<WorkspaceQuestion[]> {
  const agents: Array<{ id: string; lastUserMessageAt: number }> = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
    if (signal.aborted) return [];
    const result = await paseo.agents.list({
      // workspaceId 让 daemon 过滤；客户端过滤兼容不认该字段的旧 daemon。
      filter: { workspaceId, includeArchived: true },
      page: { limit: LIST_PAGE_SIZE, cursor },
      signal,
    });
    for (const { agent } of result.entries) {
      if (agent.workspaceId !== workspaceId) continue;
      if (agent.labels?.[BOT_LABEL] || agent.background) continue;
      const lastUserMessageAt = parseTime(agent.lastUserMessageAt);
      if (lastUserMessageAt) agents.push({ id: agent.id, lastUserMessageAt });
    }
    const next = result.pageInfo.nextCursor ?? undefined;
    if (!next || next === cursor) break;
    cursor = next;
  }
  const recent = agents
    .sort((a, b) => b.lastUserMessageAt - a.lastUserMessageAt)
    .slice(0, MAX_AGENTS);
  const pages = await Promise.allSettled(
    recent.map((agent) =>
      paseo.agents.ref(agent.id).timeline.refetch({
        direction: "tail",
        projection: "canonical",
        limit: TAIL_LIMIT,
      }),
    ),
  );
  if (signal.aborted) return [];
  const collected: WorkspaceQuestion[] = [];
  for (const page of pages) {
    if (page.status !== "fulfilled") continue;
    for (const entry of page.value.entries) {
      if (entry.item.type !== "user_message") continue;
      const text = entry.item.text.trim();
      if (!text) continue;
      collected.push({ text: text.slice(0, MAX_QUESTION_CHARS), at: entry.timestamp, count: 1 });
    }
  }
  collected.sort((a, b) => parseTime(b.at) - parseTime(a.at));
  // 相同提问合并为一条（保留最新时间）并计数：重复出现的意图是最有用的预测依据。
  const byText = new Map<string, WorkspaceQuestion>();
  const questions: WorkspaceQuestion[] = [];
  let chars = 0;
  for (const question of collected) {
    const key = normalize(question.text);
    const existing = byText.get(key);
    if (existing) {
      existing.count += 1;
      continue;
    }
    if (questions.length >= MAX_QUESTIONS || chars + question.text.length > MAX_TOTAL_CHARS)
      continue;
    byText.set(key, question);
    chars += question.text.length;
    questions.push(question);
  }
  return questions;
}
