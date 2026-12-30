import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  BRANCH_MARKER_KIND,
  BRANCH_MARKER_VERSION,
  BRANCH_MESSAGE_KIND,
  BRANCH_MESSAGE_VERSION,
  branchMarkerDataSchema,
  branchMessageDataSchema,
  type BranchMarkerData,
} from "../../shared/branch-chat/timeline";
import { cleanupAll } from "../../shared/core/cleanup";
import { BranchMarkerItem, BranchMessageItem } from "./items";

const AGENT_PANEL_ID = "paseo/agent";

/**
 * 分支对话的时间线渲染器：把分支会话中继承的消息按原生样式平铺显示，并在末尾放置
 * 「从聊天中继续」分隔线。渲染器始终注册、不受任何开关影响，保证已有分支始终可读；
 * 分支入口由各自的模块提供（如过渡方案 A2 的「Fork对话」）。
 */
export function registerBranchChat(client: PluginClientContext) {
  const openSource = (data: BranchMarkerData) => {
    if (!data.sourceWorkspaceId) return;
    try {
      client
        .workspaceLayout(data.sourceWorkspaceId)
        .open({ panelId: AGENT_PANEL_ID, params: { agentId: data.sourceAgentId } });
    } catch (error) {
      console.error("[Toolkit] Could not open the source conversation", error);
    }
  };
  const removeRenderers = [
    client.addTimelineRenderer({
      kind: BRANCH_MESSAGE_KIND,
      version: BRANCH_MESSAGE_VERSION,
      schema: branchMessageDataSchema,
      Component: BranchMessageItem,
    }),
    client.addTimelineRenderer({
      kind: BRANCH_MARKER_KIND,
      version: BRANCH_MARKER_VERSION,
      schema: branchMarkerDataSchema,
      Component: (props) => <BranchMarkerItem {...props} onOpenSource={openSource} />,
    }),
  ];

  return {
    async dispose() {
      await cleanupAll(...removeRenderers);
    },
  };
}
