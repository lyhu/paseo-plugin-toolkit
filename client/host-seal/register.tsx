import type { PluginClientContext, PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { useRef } from "react";
import { Platform, View } from "react-native";
import type { Element } from "../platform/web/dom-types";
import { domNode } from "../platform/web";
import { tr } from "../platform/i18n";
import { findChatViewport } from "./dom";
import { useHostSeal } from "./use-host-seal";

const ANCHOR_STYLE = { position: "absolute", width: 0, height: 0 } as const;

/**
 * 宿主会话区没有公开的装饰扩展点，因此借「输入框药丸项」拿到所在面板与主机名：
 * 渲染一个不占位的空锚点，沿 DOM 找到同一面板的会话视口，在其左上角挂上主机印章。
 */
function HostSealAnchor({ host, theme }: PluginComposerPillItemProps) {
  const anchor = useRef<View>(null);
  useHostSeal(() => findChatViewport(domNode(anchor.current) as Element | null), {
    label: host.label,
    color: theme.colors.foregroundMuted,
    background: theme.colors.surface0,
  });
  // 绝对定位、零尺寸：不进入药丸行的 flex 排布，不产生间距也不可交互。
  return <View ref={anchor} pointerEvents="none" style={ANCHOR_STYLE} />;
}

/** 会话区左上角浮动显示当前主机名的印章（仅 Web / 桌面端）。 */
export function registerHostSeal(client: PluginClientContext): () => void | Promise<void> {
  if (Platform.OS !== "web" || typeof client.addComposerPillItem !== "function") return () => {};
  return client.addComposerPillItem({
    id: "host-seal",
    title: tr("主机印章"),
    Component: HostSealAnchor,
  });
}
