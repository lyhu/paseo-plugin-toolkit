import type { PluginTheme } from "@getpaseo/plugin";
import { AgentChat } from "@getpaseo/plugin/client/ui";
import { useRef } from "react";
import { View } from "react-native";
import { useStickyMessage } from "../../chat-view/sticky/StickyBar";
import { useStickyEnabled } from "../../chat-view/sticky/pill";
import type { Element } from "../../platform/web/dom-types";
import { findComposerRootWithin } from "../../running-border/dom";
import { useHostComposerRunningBorder } from "../../running-border/use-host-composer";
import type { BotHost } from "../data";
import { domNode, ensureStyle } from "../../platform/web";
import { NativeBotChatScope } from "../../chat-view/native-chat-context";

const IN_FLIGHT_FORK_STYLE_ID = "pbot-native-chat-in-flight-fork";
const IN_FLIGHT_FORK_SCOPE =
  '[data-testid="bot-native-chat"] [data-testid="turn-working-indicator"]';
const FORK_TRIGGER = '[data-testid="assistant-fork-menu-trigger"]';
/**
 * 部分 Paseo 版本（如 0.22.4）在运行中轮次底栏的计时旁就放了原生「分叉消息」按钮，回答还没
 * 结束就能分叉。机器人会话页始终把它藏起来，等回答结束、完成底栏挂载后再随复制按钮一起出现。
 * 两条独立规则：不支持 `:has()` 的环境只丢弃第一条，仍会隐藏按钮本身。
 */
const IN_FLIGHT_FORK_CSS = [
  `${IN_FLIGHT_FORK_SCOPE} :has(> ${FORK_TRIGGER}) { display: none !important; }`,
  `${IN_FLIGHT_FORK_SCOPE} ${FORK_TRIGGER} { display: none !important; }`,
].join("\n");

export function NativeChat({
  agentId,
  workspaceId,
  host,
  theme,
  sticky,
  running,
}: {
  agentId: string;
  workspaceId?: string | null;
  host: BotHost;
  theme: PluginTheme;
  sticky: boolean;
  /** 任务运行中：给内嵌的宿主输入框加彩色流动边框。 */
  running: boolean;
}) {
  const root = useRef<View>(null);
  ensureStyle(IN_FLIGHT_FORK_STYLE_ID, IN_FLIGHT_FORK_CSS);
  const enabled = useStickyEnabled(agentId);
  useStickyMessage(root, agentId, theme, sticky && enabled, host.api);
  // 内嵌 AgentChat 没有药丸行，直接在本容器内查找宿主输入框。
  useHostComposerRunningBorder(running, () =>
    findComposerRootWithin(domNode(root.current) as Element | null),
  );

  return (
    <View ref={root} collapsable={false} style={{ flex: 1 }} testID="bot-native-chat">
      <NativeBotChatScope.Provider value={{ agentId, hostId: host.key, workspaceId, sticky }}>
        <AgentChat agentId={agentId} hostId={host.key} composer={{ controls: "all" }} />
      </NativeBotChatScope.Provider>
    </View>
  );
}
