import {
  useAgent,
  type PluginClientContext,
  type PluginComposerPillItemProps,
} from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { Platform, View } from "react-native";
import type { Element } from "../chat-view/dom";
import { domNode } from "../bots/web";
import { tr } from "../i18n";
import {
  ensureRunningBorderStyle,
  isRunningStatus,
  RUNNING_BORDER_ATTR,
} from "../ui/running-border";
import { computedBorderProbe, findRunningBorderCard } from "./dom";

declare const window: {
  getComputedStyle(node: Element): { borderTopWidth: string; borderTopStyle: string };
};

/** 宿主可能重建输入卡片（切换标签、全屏往返），运行期间定期校正属性所在节点。 */
const RESYNC_MS = 1000;
const ANCHOR_STYLE = { position: "absolute", width: 0, height: 0 } as const;

/**
 * 宿主 Agent 输入框没有公开的样式扩展点，因此借「输入框药丸项」拿到 agentId：
 * 运行中时渲染一个不占位的空锚点，沿 DOM 找到同一面板的输入卡片并打上
 * {@link RUNNING_BORDER_ATTR}，由共享样式画出彩色流动边框；结束或卸载时移除属性，恢复原边框。
 */
function RunningBorderAnchor({ agentId }: PluginComposerPillItemProps) {
  const running = useAgent(agentId, (agent) => isRunningStatus(agent.status)) ?? false;
  const anchor = useRef<View>(null);

  useEffect(() => {
    if (!running) return;
    ensureRunningBorderStyle();
    const probe = computedBorderProbe((node) => window.getComputedStyle(node));
    let card: Element | null = null;
    const sync = () => {
      const next = findRunningBorderCard(domNode(anchor.current) as Element | null, probe);
      if (next !== card) {
        card?.removeAttribute(RUNNING_BORDER_ATTR);
        card = next;
      }
      // 仅在缺失时补写，避免反复增删属性导致动画从头播放。
      if (card && card.getAttribute(RUNNING_BORDER_ATTR) === null) {
        card.setAttribute(RUNNING_BORDER_ATTR, "");
      }
    };
    sync();
    const timer = setInterval(sync, RESYNC_MS);
    return () => {
      clearInterval(timer);
      card?.removeAttribute(RUNNING_BORDER_ATTR);
      card = null;
    };
  }, [running]);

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
