interface ChatEntry {
  id: string;
  updatedAt: string;
  archivedAt?: string | null;
}

export interface BotDirectory<T extends ChatEntry> {
  agents: {
    list(input: {
      filter: { labels: Record<string, string>; includeBackground: true; includeArchived?: true };
      sort: [{ key: "updated_at"; direction: "desc" }];
      page: { limit: number; cursor?: string };
      signal?: AbortSignal;
    }): Promise<{
      entries: readonly { agent: T }[];
      pageInfo?: { hasMore: boolean; nextCursor: string | null };
    }>;
  };
}

export interface BotTransport {
  agents: {
    ref(id: string): {
      refresh(): Promise<{
        agent: {
          title?: string | null;
          labels?: Record<string, string> | null;
          archivedAt?: string | null;
          status: string;
          activeTurn?: unknown;
          pendingPermissions?: readonly { id: string }[];
          lastError?: string | null;
          metadata?: Record<string, unknown> | null;
        };
      } | null>;
      send(
        text: string,
        options: {
          sourceAgentId?: string;
          messageId: string;
          activeTurnBehavior: "steer";
        },
      ): Promise<unknown>;
    };
  };
}

/** Toolkit Bot 会话的归属标签。 */
export const BOT_LABEL = "paseo-bots.bot";

/** 读取所有分页并按会话 ID 去重，保留最新快照。 */
export async function listBotAgents<T extends ChatEntry>(
  api: BotDirectory<T>,
  botId: string,
  { signal, includeArchived = false }: { signal?: AbortSignal; includeArchived?: boolean } = {},
): Promise<T[]> {
  const agents = new Map<string, T>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    if (signal?.aborted)
      throw Object.assign(new Error("Loading chats was canceled."), { name: "AbortError" });
    const result: Awaited<ReturnType<BotDirectory<T>["agents"]["list"]>> = await api.agents.list({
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
  return [...agents.values()].filter((agent) => includeArchived || !agent.archivedAt);
}

export type BotChatState = "running" | "permission" | "error" | "idle";

export interface BotChatSnapshot {
  agentId: string;
  title: string | null;
  labels: Record<string, string>;
  archived: boolean;
  busy: boolean;
  state: BotChatState;
  pendingPermission: boolean;
  pendingPermissionId: string | null;
  error: string | null;
  metadata: Record<string, unknown> | null;
}

/** 读取状态，不授予读取消息或执行操作的权限。 */
export async function getBotChat(
  paseo: BotTransport,
  agentId: string,
  options: { throwOnError?: boolean } = {},
): Promise<BotChatSnapshot | null> {
  const read = paseo.agents.ref(agentId).refresh();
  const snapshot = options.throwOnError ? await read : await read.catch(() => null);
  const agent = snapshot?.agent;
  if (!agent) return null;
  const labels = agent.labels ?? {};
  const status = agent.status ?? "idle";
  const pendingPermission = (agent.pendingPermissions?.length ?? 0) > 0;
  const busy = status === "running" || status === "initializing" || Boolean(agent.activeTurn);
  const chat: BotChatSnapshot = {
    agentId,
    title: agent.title ?? null,
    labels,
    archived: Boolean(agent.archivedAt),
    busy,
    state: pendingPermission
      ? "permission"
      : busy
        ? "running"
        : status === "error"
          ? "error"
          : "idle",
    pendingPermission,
    pendingPermissionId: agent.pendingPermissions?.[0]?.id ?? null,
    error: agent.lastError ?? null,
    metadata: agent.metadata ?? null,
  };
  return chat;
}

export function isOutcomeUnknownError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return (
    code === "agent_request_outcome_unknown" || message.includes("agent_request_outcome_unknown")
  );
}

export interface IdleDeliveryInput {
  agentId: string;
  botId: string;
  text: string;
  messageId: string;
  sourceAgentId?: string;
  stopped?: () => boolean;
}

export type IdleDeliveryResult =
  | { kind: "sent" }
  | { kind: "waiting" }
  | { kind: "stopped" }
  | { kind: "unavailable" }
  | { kind: "archived" }
  | { kind: "error"; outcomeUnknown: boolean; message: string };

/**
 * 仅在目标 chat 属于指定 bot 且当前空闲（无活跃 turn、无待审批权限）时，
 * 使用幂等 messageId 投递一条消息。
 */
export async function deliverToIdleBotChat(
  paseo: BotTransport,
  input: IdleDeliveryInput,
): Promise<IdleDeliveryResult> {
  if (input.stopped?.()) return { kind: "stopped" };
  try {
    const chat = await getBotChat(paseo, input.agentId, { throwOnError: true });
    if (input.stopped?.()) return { kind: "stopped" };
    if (!chat || chat.labels[BOT_LABEL] !== input.botId) return { kind: "unavailable" };
    if (chat.archived) return { kind: "archived" };
    if (chat.busy || chat.pendingPermission) return { kind: "waiting" };
    // 检查与发送不是原子操作，调用方需处理并发状态变化。
    await paseo.agents.ref(input.agentId).send(input.text, {
      ...(input.sourceAgentId ? { sourceAgentId: input.sourceAgentId } : {}),
      messageId: input.messageId,
      activeTurnBehavior: "steer",
    });
    return { kind: "sent" };
  } catch (error) {
    return {
      kind: "error",
      outcomeUnknown: isOutcomeUnknownError(error),
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
