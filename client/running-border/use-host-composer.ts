import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import type { Element } from "../platform/web/dom-types";
import { mountRunningBorderStyle, RUNNING_BORDER_ATTR } from "../ui/running-border";
import { isPageHidden, scheduleVisiblePoll } from "../platform/web/visibility";
import { computedBorderProbe, findComposerCard, type BorderProbe } from "./dom";

declare const window: {
  getComputedStyle(node: Element): { borderTopWidth: string; borderTopStyle: string };
};

/** 尚未找到输入卡片时的重试间隔；找到并保持连接后降低为低频校验。 */
const SEARCH_RESYNC_MS = 3000;
const CONNECTED_RESYNC_MS = 10_000;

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
    const unmountStyle = mountRunningBorderStyle();
    const probe: BorderProbe = computedBorderProbe((node) => window.getComputedStyle(node));
    let card: Element | null = null;
    let stopped = false;
    let cancelPoll: (() => void) | undefined;
    const sync = () => {
      if (card && card.isConnected) {
        if (card.getAttribute(RUNNING_BORDER_ATTR) === null) {
          card.setAttribute(RUNNING_BORDER_ATTR, "");
        }
        return;
      }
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
    const nextDelay = () => (card && card.isConnected ? CONNECTED_RESYNC_MS : SEARCH_RESYNC_MS);
    const tick = () => {
      if (stopped) return;
      if (!isPageHidden()) sync();
      cancelPoll = scheduleVisiblePoll(tick, nextDelay());
    };
    sync();
    cancelPoll = scheduleVisiblePoll(tick, nextDelay());
    return () => {
      stopped = true;
      cancelPoll?.();
      card?.removeAttribute(RUNNING_BORDER_ATTR);
      card = null;
      unmountStyle();
    };
  }, [running]);
}
