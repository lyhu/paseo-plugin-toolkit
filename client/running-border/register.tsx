import {
  useAgent,
  type PluginClientContext,
  type PluginComposerPillItemProps,
} from "@getpaseo/plugin/client";
import { useRef } from "react";
import { Platform, View } from "react-native";
import type { Element } from "../platform/web/dom-types";
import { domNode } from "../platform/web";
import { tr } from "../platform/i18n";
import { isRunningStatus } from "../ui/running-border";
import { findComposerRoot } from "./dom";
import { useHostComposerRunningBorder } from "./use-host-composer";

const ANCHOR_STYLE = { position: "absolute", width: 0, height: 0 } as const;

/**
 * 宿主 Agent 输入框没有公开的样式扩展点，因此借「输入框药丸项」拿到 agentId：
 * 运行中时渲染一个不占位的空锚点，沿 DOM 找到同一面板的输入框根节点，
 * 再由 {@link useHostComposerRunningBorder} 给输入卡片加上彩色流动边框。
 */
function RunningBorderAnchor({ agentId }: PluginComposerPillItemProps) {
  const running = useAgent(agentId, (agent) => isRunningStatus(agent.status)) ?? false;
  const anchor = useRef<View>(null);
  useHostComposerRunningBorder(running, () =>
    findComposerRoot(domNode(anchor.current) as Element | null),
  );
  // 绝对定位、零尺寸：不进入药丸行的 flex 排布，不产生间距也不可交互。
  return running ? <View ref={anchor} pointerEvents="none" style={ANCHOR_STYLE} /> : null;
}

/** 宿主 Agent 输入框在任务运行中显示彩色流动边框（仅 Web / 桌面端）。 */
export function registerRunningBorder(client: PluginClientContext): () => void | Promise<void> {
  if (Platform.OS !== "web" || typeof client.addComposerPillItem !== "function") return () => {};
  return client.addComposerPillItem({
    id: "running-border",
    title: tr("运行中边框"),
    Component: RunningBorderAnchor,
  });
}
