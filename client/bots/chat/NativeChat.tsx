import type { PluginTheme } from "@getpaseo/plugin";
import { AgentChat, ComposerPill } from "@getpaseo/plugin/client/ui";
import { useRef } from "react";
import { View } from "react-native";
import { useStickyMessage } from "../../chat-view/sticky/StickyBar";
import { toggleSticky, useStickyEnabled } from "../../chat-view/sticky/pill";
import { tr as translateToolkit, useLocale } from "../../i18n";
import type { BotHost } from "../data";
import { NativeBotChatScope } from "./native-chat-context";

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
  const enabled = useStickyEnabled(agentId);
  useLocale();
  useStickyMessage(root, agentId, theme, sticky && enabled, host.api);
  return (
    <View ref={root} collapsable={false} style={{ flex: 1 }} testID="bot-native-chat">
      {sticky && (
        <View style={{ flexDirection: "row", paddingHorizontal: 16, paddingVertical: 4 }}>
          <ComposerPill
            icon={enabled ? "Pin" : "PinOff"}
            label={translateToolkit("sticky.pill")}
            onPress={() => toggleSticky(agentId)}
          />
        </View>
      )}
      <NativeBotChatScope.Provider value={{ agentId, hostId: host.key, workspaceId }}>
        <AgentChat agentId={agentId} hostId={host.key} composer={{ controls: "all" }} />
      </NativeBotChatScope.Provider>
    </View>
  );
}
