import { BOT_LABEL } from "../../shared/bots/bot";
import type { PaseoAgent, PaseoApi } from "./paseo";
import { observeChatActivity } from "./chat-activity";
import { orderChats } from "../../shared/bots/sidebar";

export type BotChat = PaseoAgent & { activityAt: string };

/** Read every page: the host's default list window is not a bot's entire chat history. */
export async function listBotChats(
  api: PaseoApi,
  botId: string,
  signal?: AbortSignal,
  host = "local",
): Promise<BotChat[]> {
  const agents = await readBotAgents(api, botId, signal, false);
  return orderChats(
    agents
      .filter((agent) => !agent.archivedAt)
      .map((agent) => ({ ...agent, activityAt: observeChatActivity(host, agent) })),
    "activity",
  );
}

/**
 * 机器人的全部会话（含已归档），排序与「会话列表」一致：按最近一条用户消息（没有时按创建时间）倒序。
 */
export async function listAllBotChats(
  api: PaseoApi,
  botId: string,
  signal?: AbortSignal,
): Promise<PaseoAgent[]> {
  const agents = await readBotAgents(api, botId, signal, true);
  const at = (agent: PaseoAgent) => Date.parse(agent.lastUserMessageAt ?? agent.createdAt) || 0;
  return agents.sort((a, b) => at(b) - at(a) || a.id.localeCompare(b.id));
}

type UnarchivableHandle = ReturnType<PaseoApi["agents"]["ref"]> & {
  unarchive?: () => Promise<void>;
};

/**
 * 取消归档会话。较新的 Paseo 在会话句柄上提供 `unarchive()`；0.22.4 及更早版本没有，
 * 改用公开的 `reload()`（宿主重新载入会话前会先取消归档，与 Paseo「重新载入」一致）。
 * 完成后重新读取快照确认已取消归档，否则抛错。
 */
export async function unarchiveBotChat(api: PaseoApi, chatId: string): Promise<void> {
  const handle = api.agents.ref(chatId) as UnarchivableHandle;
  if (typeof handle.unarchive === "function") await handle.unarchive();
  else await handle.reload();
  const result = await handle.refresh();
  if (result?.agent?.archivedAt) throw new Error("Paseo could not unarchive this chat.");
}

async function readBotAgents(
  api: PaseoApi,
  botId: string,
  signal: AbortSignal | undefined,
  includeArchived: boolean,
): Promise<PaseoAgent[]> {
  const agents = new Map<string, PaseoAgent>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    if (signal?.aborted)
      throw Object.assign(new Error("Loading chats was canceled."), { name: "AbortError" });
    const result: Awaited<ReturnType<PaseoApi["agents"]["list"]>> = await api.agents.list({
      filter: {
        labels: { [BOT_LABEL]: botId },
        includeBackground: true,
        ...(includeArchived ? { includeArchived: true } : {}),
      },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
      ...(signal ? { signal } : {}),
    });
    for (const { agent } of result.entries) {
      const previous = agents.get(agent.id);
      if (!previous || (Date.parse(agent.updatedAt) || 0) >= (Date.parse(previous.updatedAt) || 0))
        agents.set(agent.id, agent);
    }
    cursor = result.pageInfo?.hasMore ? result.pageInfo.nextCursor : null;
    if (result.pageInfo?.hasMore && (!cursor || cursors.has(cursor)))
      throw new Error("Paseo could not load the next page of chats. Retry the chat list.");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return [...agents.values()];
}
