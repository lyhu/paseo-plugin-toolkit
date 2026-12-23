import type { PluginTheme } from "@getpaseo/plugin";
import { AgentChat } from "@getpaseo/plugin/client/ui";
import { useRef } from "react";
import { View } from "react-native";
import { useStickyMessage } from "../../chat-view/sticky/StickyBar";
import { useStickyEnabled } from "../../chat-view/sticky/pill";
import type { Element } from "../../chat-view/dom";
import { findComposerRootWithin } from "../../running-border/dom";
import { useHostComposerRunningBorder } from "../../running-border/use-host-composer";
import type { BotHost } from "../data";
import { domNode } from "../web";
import { NativeBotChatScope } from "./native-chat-context";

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
