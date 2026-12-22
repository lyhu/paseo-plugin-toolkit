import { useRef, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { PaseoAgent } from "@getpaseo/client";
import type {
  PluginButtonIconProps,
  PluginButtonRegistration,
  PluginClientContext,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { tr } from "../../i18n";
import { useStickyMessage } from "./StickyBar";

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

export function createStickyPill(
  client: PluginClientContext,
  agent: PaseoAgent,
): PluginButtonRegistration {
  const pillTitle = tr("sticky.pill");
  return client.addComposerPill({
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
