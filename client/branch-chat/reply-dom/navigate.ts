import { Platform } from "react-native";
import type { WebWindow } from "../../platform/web/dom-types";

declare const window: WebWindow;
declare const PopStateEvent: new (type: string, options: { state: unknown }) => unknown;

/** 与 Paseo 路由一致：URL 安全的 workspaceId 原样使用，否则编码为 `b64_` + base64url。 */
export function encodeWorkspaceSegment(workspaceId: string): string {
  const id = workspaceId.trim();
  if (/^[A-Za-z0-9._~-]+$/.test(id)) return id;
  const bytes = new TextEncoder().encode(id);
  const base64 = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `b64_${base64}`;
}

/** Paseo 原生深链：`/h/:server/workspace/:id?open=agent:<agentId>`，进入工作区并打开该会话。 */
export function workspaceAgentRoute(input: {
  serverId: string;
  workspaceId: string;
  agentId: string;
}): string {
  const server = encodeURIComponent(input.serverId);
  const workspace = encodeURIComponent(encodeWorkspaceSegment(input.workspaceId));
  return `/h/${server}/workspace/${workspace}?open=${encodeURIComponent(`agent:${input.agentId}`)}`;
}

/**
 * 跳转到另一个工作区中的会话（仅网页端）。合成弹出态事件交给宿主路由处理，与
 * `openWorkbenchFile` 复用原生打开意图的方式一致；成功返回 true。
 */
export function navigateToWorkspaceAgent(input: {
  serverId: string;
  workspaceId: string;
  agentId: string;
}): boolean {
  if (Platform.OS !== "web" || typeof window === "undefined") return false;
  if (!input.serverId.trim() || !input.workspaceId.trim() || !input.agentId.trim()) return false;
  window.history.pushState(window.history.state, "", workspaceAgentRoute(input));
  window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
  return true;
}
