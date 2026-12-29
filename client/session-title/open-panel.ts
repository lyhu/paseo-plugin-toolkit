import type { PluginClientContext } from "@getpaseo/plugin/client";

/**
 * 归档会话后把右侧「会话列表」展示出来，确保列表顶部的 8 秒撤销提示可见。
 * 功能开关关闭、面板未注册或工作区不可用时静默忽略，不影响归档结果。
 */
export function openSessionListPanel(
  client: Partial<Pick<PluginClientContext, "workspaceLayout">> | null | undefined,
  workspaceId: string,
): void {
  const layout = client?.workspaceLayout;
  if (typeof layout !== "function") return;
  try {
    layout
      .call(client, workspaceId)
      .open({ panelId: "session-title" }, { placement: { type: "explorer" }, intent: "reveal" });
  } catch {
    /* 会话列表功能关闭或工作区不在当前客户端时保持原状。 */
  }
}
