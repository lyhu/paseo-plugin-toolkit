import { BOT_LABEL } from "../../shared/bots/bot";
import type { StoredBotChatMeta } from "../../shared/bots/chat-records";
import { listBotAgents } from "../../shared/bots/sdk";
import type { PaseoAgent, PaseoApi } from "../platform/paseo/types";
import { observeChatActivity } from "./chat-activity";
import { orderChats } from "../../shared/bots/sidebar";

export type BotChat = PaseoAgent & { activityAt: string };

/** 会话账本里、Paseo 列表已不再返回的会话：`detached` 仍能按 id 读取，`gone` 只剩本地副本。 */
export type ArchivePresence = "detached" | "gone";

/** 右侧「会话列表」的一行；来自账本的会话带有 `archivePresence`，只读展示。 */
export type SessionChat = PaseoAgent & { archivePresence?: ArchivePresence };

/** 把账本条目映射成界面使用的会话形状（只读，不伪装成在线会话）。 */
function storedChatAgent(meta: StoredBotChatMeta, botId: string): SessionChat {
  return {
    id: meta.id,
    provider: meta.provider ?? "claude",
    cwd: meta.cwd ?? "",
    model: null,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    lastActivityAt: meta.lastActivityAt ?? meta.updatedAt,
    lastUserMessageAt: meta.lastUserMessageAt ?? null,
    status: meta.status ?? "closed",
    title: meta.title,
    labels: { [BOT_LABEL]: botId },
    archivedAt: meta.archivedAt ?? null,
    pendingPermissions: [],
    ...(meta.workspaceId ? { workspaceId: meta.workspaceId } : {}),
    archivePresence: meta.presence === "gone" ? "gone" : "detached",
  } as unknown as SessionChat;
}

/**
 * 合并 Paseo 当前会话与会话账本：Paseo 返回的会话原样保留（同 id 以 Paseo 为准），
 * 补入 Paseo 列表不再返回的账本会话。账本仍标为 `listed` 但本次没出现的会话按已脱离处理。
 */
export function mergeStoredChats(
  agents: readonly PaseoAgent[],
  stored: readonly StoredBotChatMeta[],
  botId: string,
): SessionChat[] {
  const seen = new Set(agents.map((agent) => agent.id));
  const extras = stored
    .filter((meta) => !seen.has(meta.id))
    .map((meta) => storedChatAgent(meta, botId));
  return extras.length ? [...agents, ...extras] : [...agents];
}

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
 * 同时补入会话账本里、Paseo 列表已不再返回的会话（项目被移除等），只读展示。
 */
export async function listAllBotChats(
  api: PaseoApi,
  botId: string,
  signal?: AbortSignal,
  stored: readonly StoredBotChatMeta[] = [],
): Promise<SessionChat[]> {
  const agents = await listBotAgents(api, botId, { signal, includeArchived: true });
  const merged = mergeStoredChats(agents, stored, botId);
  const at = (agent: PaseoAgent) => Date.parse(agent.lastUserMessageAt ?? agent.createdAt) || 0;
  return merged.sort((a, b) => at(b) - at(a) || a.id.localeCompare(b.id));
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
