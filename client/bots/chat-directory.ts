import { listBotAgents } from "../../shared/bots/sdk";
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
  const agents = await listBotAgents(api, botId, { signal });
  return orderChats(
    agents.map((agent) => ({ ...agent, activityAt: observeChatActivity(host, agent) })),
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
  const agents = await listBotAgents(api, botId, { signal, includeArchived: true });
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
