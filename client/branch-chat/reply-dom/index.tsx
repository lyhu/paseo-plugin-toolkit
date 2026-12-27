import type { PluginClientContext, PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import { createBranchChat } from "../../../shared/branch-chat/contracts";
import { tr, useLocale } from "../../i18n";
import {
  findAgentViewport,
  installReplyBranchButtons,
  removeAllReplyBranchButtons,
  type ReplyAnchor,
} from "./dom";

const ANCHOR_ITEM_ID = "branch-chat-reply-anchor";
const AGENT_PANEL_ID = "paseo/agent";
/** 会话视口异步挂载、重连时会被替换，按此间隔重新确认。 */
const VIEWPORT_POLL_MS = 1_000;

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return message ? tr(message) : tr("创建分支对话失败，请重试");
}

/**
 * 每个可见会话输入框旁挂一个不可见锚点（composer pill item 不渲染任何可见内容），
 * 借它确定会话 id 与所在面板的时间线视口，再在该视口内注入按钮。
 */
function ReplyBranchAnchor({
  client,
  agentId,
  theme,
}: PluginComposerPillItemProps & { client: PluginClientContext }) {
  const anchor = useRef<View>(null);
  const locale = useLocale();
  const errorColor = theme.colors.statusDanger;
  useEffect(() => {
    let viewport: unknown;
    let cleanup: (() => void) | undefined;
    const onBranch = async (reply: ReplyAnchor) => {
      const result = await client.rpc(createBranchChat, {
        sourceAgentId: agentId,
        domReplyAnchor: reply,
      });
      try {
        client
          .workspaceLayout(result.workspaceId)
          .open({ panelId: AGENT_PANEL_ID, params: { agentId: result.agentId } });
      } catch (error) {
        console.error("[Toolkit] Could not open the branched conversation", error);
        throw new Error(tr("分支对话已创建，但无法自动打开，请在会话列表中查看"), { cause: error });
      }
    };
    const sync = () => {
      const next = findAgentViewport(anchor.current);
      if (next === viewport) return;
      cleanup?.();
      cleanup = undefined;
      viewport = next;
      if (next)
        cleanup = installReplyBranchButtons(next, {
          label: tr("Fork对话"),
          unresolved: tr("无法定位这条回复，请改用原生分叉"),
          errorColor,
          onBranch,
          describeError,
        });
    };
    sync();
    const timer = setInterval(sync, VIEWPORT_POLL_MS);
    return () => {
      clearInterval(timer);
      cleanup?.();
    };
  }, [agentId, client, errorColor, locale]);
  return (
    <View ref={anchor} testID={`branch-chat-reply-anchor-${agentId}`} style={{ display: "none" }} />
  );
}

/**
 * 过渡方案 A2：「Fork对话」。仅桌面与浏览器（网页 DOM）生效，由独立开关
 * `branchFromReplyEnabled` 控制；关闭或卸载时移除锚点与全部注入按钮，界面回到未启用状态。
 * 与分支对话的时间线渲染器互不依赖。上游提供回复操作接口后整体删除本目录。
 */
export function createReplyBranch(client: PluginClientContext) {
  const supported = Platform.OS === "web" && typeof client.addComposerPillItem === "function";
  const Component = (props: PluginComposerPillItemProps) => (
    <ReplyBranchAnchor {...props} client={client} />
  );
  let remove: (() => void | Promise<void>) | undefined;

  const detach = async () => {
    const current = remove;
    remove = undefined;
    try {
      await current?.();
    } finally {
      // 锚点卸载时会各自清理；这里兜底，保证关闭后不残留注入节点。
      removeAllReplyBranchButtons();
    }
  };

  return {
    setEnabled(next: boolean) {
      if (!supported) return;
      if (next && !remove) {
        remove = client.addComposerPillItem({
          id: ANCHOR_ITEM_ID,
          title: tr("Fork对话（过渡）"),
          Component,
        });
      } else if (!next && remove) {
        void detach().catch((error: unknown) =>
          console.error("[Toolkit] Could not remove reply branching", error),
        );
      }
    },
    dispose: detach,
  };
}
