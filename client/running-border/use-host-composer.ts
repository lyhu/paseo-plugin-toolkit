import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import type { Element } from "../chat-view/dom";
import { ensureRunningBorderStyle, RUNNING_BORDER_ATTR } from "../ui/running-border";
import { computedBorderProbe, findComposerCard, type BorderProbe } from "./dom";

declare const window: {
  getComputedStyle(node: Element): { borderTopWidth: string; borderTopStyle: string };
};

/** 宿主可能重建输入卡片（切换标签、全屏往返、首帧未挂载），运行期间定期校正属性所在节点。 */
const RESYNC_MS = 1000;

/**
 * 运行中时给宿主输入卡片打上 {@link RUNNING_BORDER_ATTR}，由共享样式画出彩色流动边框；
 * 结束或卸载时移除属性，恢复原边框。`locateRoot` 返回宿主 `message-input-root`，
 * 找不到或无法确定归属时返回 null。仅 Web / 桌面端生效。
 */
export function useHostComposerRunningBorder(
  running: boolean,
  locateRoot: () => Element | null,
): void {
  const locate = useRef(locateRoot);
  locate.current = locateRoot;

  useEffect(() => {
    if (!running || Platform.OS !== "web") return;
    ensureRunningBorderStyle();
    const probe: BorderProbe = computedBorderProbe((node) => window.getComputedStyle(node));
    let card: Element | null = null;
    const sync = () => {
      const root = locate.current();
      const next = root ? findComposerCard(root, probe) : null;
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
}
