import type { PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import type { PaseoAgent, PaseoApi } from "../platform/paseo/types";

/** Paseo 内置会话标签的面板 ID。 */
const AGENT_PANEL_ID = "paseo/agent";

/**
 * 读取工作区当前选中的会话标签对应的会话 ID；选中的不是会话标签（文件、终端等）时返回 null。
 * Explorer 不会抢占焦点，点击会话列表本身不会改变结果。
 */
export function focusedAgentId(state: PluginWorkspaceLayoutState): string | null {
  const tab = state.focusedTabId
    ? state.tabs.find((entry) => entry.id === state.focusedTabId)
    : undefined;
  if (tab?.panelId !== AGENT_PANEL_ID) return null;
  const agentId = tab.params.agentId;
  return typeof agentId === "string" && agentId ? agentId : null;
}

/**
 * 当前设备能否悬停：桌面浏览器返回 true；原生端与触屏浏览器没有悬停，
 * 会话行的操作图标需要常驻显示，否则无法打开会话或快捷菜单。浏览器无法判断时按可悬停处理。
 */
export function canHover(platform: string): boolean {
  if (platform !== "web") return false;
  try {
    const host = globalThis as { matchMedia?: (query: string) => { matches: boolean } };
    return typeof host.matchMedia === "function" ? host.matchMedia("(hover: hover)").matches : true;
  } catch {
    return true;
  }
}

export function sessionActionError(message: string) {
  return message
    .replace(/^Request failed:\s*/, "")
    .replace(/\s+requestType=plugin\.rpc\.invoke\.request(?:\s+code=[\w-]+)?$/, "");
}

export function sessionTime(agent: PaseoAgent) {
  return agent.lastUserMessageAt ?? agent.createdAt;
}
export function formatSessionTime(at: string, now: number, locale: string) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return "—";
  const label = new Intl.DateTimeFormat(locale, {
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  const age = now - date.getTime();
  if (age < 0 || age > 30 * 86400000) return label;
  const minutes = Math.floor(age / 60000);
  if (!minutes) return `${label} (${locale === "zh-CN" ? "刚刚" : "just now"})`;
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const elapsed = days
    ? `${days}d${hours % 24 ? `${hours % 24}h` : ""}`
    : hours
      ? `${hours}h${minutes % 60 ? `${minutes % 60}m` : ""}`
      : `${minutes}m`;
  return `${label} (${elapsed}${locale === "zh-CN" ? "前" : " ago"})`;
}
export async function readWorkspaceSessions(
  paseo: PaseoApi,
  workspaceId: string,
  signal: AbortSignal,
) {
  const sessions = new Map<string, PaseoAgent>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await paseo.agents.list({
      // 由 daemon 按工作区过滤，避免每次轮询分页拉取 Host 上的全部会话；
      // 下面仍保留客户端过滤，兼容不认该字段的旧 daemon。
      filter: { workspaceId, includeArchived: true, includeInternal: false },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
      signal,
    });
    signal.throwIfAborted();
    for (const { agent } of page.entries)
      if (agent.workspaceId === workspaceId && !agent.internal) sessions.set(agent.id, agent);
    const next = page.pageInfo.nextCursor;
    if (next && next === cursor) throw new Error("会话列表分页未前进，请重试。");
    cursor = next ?? undefined;
  } while (cursor);
  return [...sessions.values()].sort(
    (a, b) => Date.parse(sessionTime(b)) - Date.parse(sessionTime(a)) || a.id.localeCompare(b.id),
  );
}
