import type { PaseoAgent } from "@getpaseo/client";
import { isAgentRunning } from "@getpaseo/protocol/agent-state-bucket";

export type LiveState = "permission" | "error" | "running" | "starting" | "finished" | "idle";

export interface LiveAgent {
  hostId: string;
  workspaceId: string;
  id: string;
  title?: string;
  state: LiveState;
  busy: boolean;
  /** Provider 标识，用于在会话行首绘制官方图标；缺失时回退为通用 Agent 图标。 */
  provider?: string;
  /** 最近一次用户输入时间（缺失时回退创建时间），用于稳定排序，不随 Agent 输出跳动。 */
  activityAt?: string;
  /** 最后交互时间（会话最近一次更新，即最近一轮对话结束），用于行尾相对时间展示。 */
  lastActiveAt?: string;
  /** 以下字段仅用于会话悬停摘要卡片。 */
  detail?: LiveAgentDetail;
}

export interface LiveAgentDetail {
  model?: string;
  /** 思考强度选项 ID（如 high）。 */
  thinking?: string;
  /** 当前模式名称，优先取可用模式中的显示名。 */
  mode?: string;
  createdAt?: string;
  lastUserMessageAt?: string;
  pendingPermissions?: number;
  lastError?: string;
  backgroundCount?: number;
  context?: { used: number; max: number };
}

/** 提取会话悬停卡片需要的明细；缺失字段保持 undefined。 */
export function agentDetail(agent: AgentLike): LiveAgentDetail {
  const modeId = agent.currentModeId ?? undefined;
  const usage = agent.lastUsage;
  const used = usage?.contextWindowUsedTokens;
  const max = usage?.contextWindowMaxTokens;
  return {
    model: agent.model ?? undefined,
    thinking: agent.effectiveThinkingOptionId ?? agent.thinkingOptionId ?? undefined,
    mode: modeId
      ? (agent.availableModes?.find((mode) => mode.id === modeId)?.label ?? modeId)
      : undefined,
    createdAt: agent.createdAt ?? undefined,
    lastUserMessageAt: agent.lastUserMessageAt ?? undefined,
    pendingPermissions: agent.pendingPermissions?.length || undefined,
    lastError: agent.lastError?.trim() || undefined,
    backgroundCount: agent.backgroundWork?.count || undefined,
    context: used !== undefined && max ? { used, max } : undefined,
  };
}

/** 会话的排序时间：优先最近一次用户输入，其次创建时间。 */
export function agentActivityAt(agent: AgentLike): string | undefined {
  const loose = agent as AgentLike & { lastUserMessageAt?: string | null };
  return loose.lastUserMessageAt ?? agent.createdAt ?? undefined;
}

/** 会话的最后交互时间：优先最近一次更新，其次最近一次用户输入与创建时间。 */
export function agentLastActiveAt(agent: AgentLike): string | undefined {
  const loose = agent as AgentLike & { updatedAt?: string | null };
  return loose.updatedAt ?? agentActivityAt(agent);
}

export type AgentLike = Pick<PaseoAgent, "status"> &
  Partial<PaseoAgent> & {
    background?: boolean;
    backgroundWork?: { count?: number; activeCount?: number } | null;
  };

export const LIVE_STATE_ORDER: readonly LiveState[] = [
  "permission",
  "error",
  "running",
  "starting",
  "finished",
  "idle",
];

export function liveAgentKey(hostId: string, id: string): string {
  return JSON.stringify([hostId, id]);
}

export function workspaceKey(hostId: string, workspaceId: string): string {
  return JSON.stringify([hostId, workspaceId]);
}

export function bucket(agent: AgentLike): LiveState {
  const running = isAgentRunning(agent);
  if (agent.pendingPermissions?.length || agent.attentionReason === "permission") {
    return "permission";
  }
  if (
    (agent.requiresAttention && agent.attentionReason === "error") ||
    (agent.status === "error" && !running)
  ) {
    return "error";
  }
  if (running) return "running";
  if (agent.status === "initializing") return "starting";
  if (agent.requiresAttention && agent.attentionReason === "finished") return "finished";
  return "idle";
}

/** 仅执行中或初始化中的会话禁止重命名、归档与删除；出错、已结束的会话仍可操作。 */
export function isAgentBusy(agent: AgentLike): boolean {
  return Boolean(agent.activeTurn) || agent.status === "running" || agent.status === "initializing";
}

export function isVisibleSidebarAgent(
  agent: AgentLike,
  visibleWorkspaces?: ReadonlySet<string>,
  hostId?: string,
): boolean {
  if (!agent.id || !agent.workspaceId) return false;
  if (agent.internal || agent.background) return false;
  if (agent.archivedAt) return false;
  if (agent.status === "closed") return false;
  if (visibleWorkspaces && hostId) {
    return visibleWorkspaces.has(workspaceKey(hostId, agent.workspaceId));
  }
  return true;
}

export function createLiveAgentTracker() {
  const agents = new Map<string, LiveAgent>();
  const byWorkspace = new Map<string, Set<string>>();

  const removeFromWorkspace = (existing: LiveAgent, key: string) => {
    const wsKey = workspaceKey(existing.hostId, existing.workspaceId);
    const set = byWorkspace.get(wsKey);
    if (!set) return;
    set.delete(key);
    if (set.size === 0) byWorkspace.delete(wsKey);
  };

  const upsert = (
    hostId: string,
    agent: AgentLike,
    visibleWorkspaces?: ReadonlySet<string>,
  ): void => {
    if (!agent.id) return;
    const key = liveAgentKey(hostId, agent.id);
    const prev = agents.get(key);
    if (prev) removeFromWorkspace(prev, key);

    if (!isVisibleSidebarAgent(agent, visibleWorkspaces, hostId)) {
      agents.delete(key);
      return;
    }

    const next: LiveAgent = {
      hostId,
      workspaceId: agent.workspaceId!,
      id: agent.id,
      title: agent.title ?? undefined,
      state: bucket(agent),
      busy: isAgentBusy(agent),
      provider: agent.provider ?? undefined,
      activityAt: agentActivityAt(agent),
      lastActiveAt: agentLastActiveAt(agent),
      detail: agentDetail(agent),
    };
    agents.set(key, next);
    const wsKey = workspaceKey(hostId, next.workspaceId);
    let set = byWorkspace.get(wsKey);
    if (!set) {
      set = new Set();
      byWorkspace.set(wsKey, set);
    }
    set.add(key);
  };

  const remove = (hostId: string, id: string): void => {
    const key = liveAgentKey(hostId, id);
    const prev = agents.get(key);
    if (!prev) return;
    removeFromWorkspace(prev, key);
    agents.delete(key);
  };

  const clearHost = (hostId: string): void => {
    for (const [key, agent] of agents.entries()) {
      if (agent.hostId !== hostId) continue;
      removeFromWorkspace(agent, key);
      agents.delete(key);
    }
  };

  const forWorkspace = (hostId: string, workspaceId: string): LiveAgent[] => {
    const set = byWorkspace.get(workspaceKey(hostId, workspaceId));
    if (!set) return [];
    const result: LiveAgent[] = [];
    for (const key of set) {
      const agent = agents.get(key);
      if (agent) result.push(agent);
    }
    return result;
  };

  return {
    agents: agents as ReadonlyMap<string, LiveAgent>,
    upsert,
    remove,
    clearHost,
    forWorkspace,
  };
}

export function countLiveStates(agents: Iterable<LiveAgent>): Record<LiveState, number> {
  const counts: Record<LiveState, number> = {
    permission: 0,
    error: 0,
    running: 0,
    starting: 0,
    finished: 0,
    idle: 0,
  };
  for (const agent of agents) {
    counts[agent.state] += 1;
  }
  return counts;
}
