import { useContext, useRef, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { PaseoAgent } from "../../platform/paseo/types";
import type {
  PluginButtonIconProps,
  PluginButtonRegistration,
  PluginClientContext,
  PluginComposerItemProps,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { Toggle } from "@getpaseo/plugin/client/ui";
import { NativeBotChatScope } from "../native-chat-context";
import { tr, useLocale } from "../../platform/i18n";
import { useStickyMessage } from "./StickyBar";
import { addOrderedComposerPill } from "../../platform/feature/composer-pill-order";

const disabled = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function toggleSticky(agentId: string) {
  if (disabled.has(agentId)) disabled.delete(agentId);
  else disabled.add(agentId);
  for (const listener of listeners) listener();
}

export function useStickyEnabled(agentId: string) {
  return useSyncExternalStore(subscribe, () => !disabled.has(agentId));
}

export function BotStickyControl({ host }: PluginComposerItemProps) {
  const scope = useContext(NativeBotChatScope);
  const agentId = scope?.agentId ?? "";
  const enabled = useStickyEnabled(agentId);
  useLocale();
  if (!scope?.sticky || scope.hostId !== host.id) return null;
  return (
    <Toggle
      title={tr("sticky.pill")}
      icon={enabled ? "Pin" : "PinOff"}
      value={enabled}
      onValueChange={() => toggleSticky(agentId)}
    />
  );
}

export function createStickyPill(
  client: PluginClientContext,
  agent: PaseoAgent,
): PluginButtonRegistration {
  const pillTitle = tr("sticky.pill");
  return addOrderedComposerPill(client, "sticky", {
    id: `sticky-${agent.id}`,
    workspaceId: agent.workspaceId ?? "",
    agentId: agent.id,
    button: {
      title: pillTitle,
      label: pillTitle,
      icon: (props) => <StickyIcon {...props} />,
      behavior: { kind: "action", onPress: () => toggleSticky(agent.id) },
    },
  });
}

// 吸顶全局开关由 feature-controller 与 createStickyDomain 控制（关闭时卸载 pill 并清理视口），
// 此图标只维护单会话本地开关状态，不再订阅或反向回推全局宿主设置。
export function StickyIcon(props: PluginButtonIconProps) {
  const agentId = props.context === "agent" ? props.agentId : "";
  const enabled = useStickyEnabled(agentId);
  const anchor = useRef<View>(null);
  useStickyMessage(anchor, agentId, props.theme, enabled);
  return (
    <View ref={anchor}>
      <Icon
        name={enabled ? "Pin" : "PinOff"}
        size={props.size}
        color={enabled ? props.theme.colors.accent : props.color}
      />
    </View>
  );
}
