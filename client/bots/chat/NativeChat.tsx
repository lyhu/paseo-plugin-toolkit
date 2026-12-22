import type { PluginTheme } from "@getpaseo/plugin";
import { AgentChat } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { useStickyMessage } from "../../chat-view/sticky/StickyBar";
import { toggleSticky, useStickyEnabled } from "../../chat-view/sticky/pill";
import { tr as translateToolkit, useLocale } from "../../i18n";
import type { BotHost } from "../data";
import { NativeBotChatScope } from "./native-chat-context";
import { mountStickyPill } from "./sticky-pill";

export function NativeChat({
  agentId,
  workspaceId,
  host,
  theme,
  sticky,
}: {
  agentId: string;
  workspaceId?: string | null;
  host: BotHost;
  theme: PluginTheme;
  sticky: boolean;
}) {
  const root = useRef<View>(null);
  const pill = useRef<ReturnType<typeof mountStickyPill> | null>(null);
  const enabled = useStickyEnabled(agentId);
  useLocale();
  const label = translateToolkit("sticky.pill");
  const { border, surface1, foregroundMuted } = theme.colors;
  const fontSize = theme.fontSize?.sm ?? 12;
  useStickyMessage(root, agentId, theme, sticky && enabled, host.api);
  useEffect(() => {
    if (!sticky || !root.current) return;
    const control = mountStickyPill(root.current, () => toggleSticky(agentId));
    pill.current = control;
    return () => {
      control.dispose();
      pill.current = null;
    };
  }, [agentId, sticky]);
  useEffect(() => {
    pill.current?.update({
      label,
      enabled,
      border,
      background: surface1,
      color: foregroundMuted,
      fontSize,
    });
  }, [agentId, sticky, label, enabled, border, surface1, foregroundMuted, fontSize]);

  return (
    <View ref={root} collapsable={false} style={{ flex: 1 }} testID="bot-native-chat">
      <NativeBotChatScope.Provider value={{ agentId, hostId: host.key, workspaceId }}>
        <AgentChat agentId={agentId} hostId={host.key} composer={{ controls: "all" }} />
      </NativeBotChatScope.Provider>
    </View>
  );
}
