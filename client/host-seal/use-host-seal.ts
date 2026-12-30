import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import type { Element } from "../platform/web/dom-types";
import { isPageHidden, scheduleVisiblePoll } from "../platform/web/visibility";
import { mountHostSeal, type HostSealAppearance, type HostSealHandle } from "./dom";

/** 会话视口常在药丸之后才挂载：先快速重试几次，之后降为低频。 */
const SEARCH_DELAYS_MS = [100, 300, 800, 1500];
const SEARCH_RESYNC_MS = 3000;
/** 已挂载后低频校验视口是否被宿主替换（重连、切换会话）。 */
const CONNECTED_RESYNC_MS = 5000;

/**
 * 在锚点所属 Agent 面板的会话视口左上角维持一枚主机印章；视口被替换时自动重挂，
 * 卸载时移除。`locateViewport` 找不到或无法确定归属时返回 null。仅 Web / 桌面端生效。
 */
export function useHostSeal(
  locateViewport: () => Element | null,
  appearance: HostSealAppearance,
): void {
  const locate = useRef(locateViewport);
  locate.current = locateViewport;
  const latest = useRef(appearance);
  latest.current = appearance;
  const handle = useRef<HostSealHandle | null>(null);
  const enabled = Platform.OS === "web" && appearance.label.trim() !== "";

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let attempts = 0;
    let cancelPoll: (() => void) | undefined;
    const sync = () => {
      const current = handle.current;
      if (current?.isAttached()) {
        current.reposition();
        return;
      }
      current?.dispose();
      handle.current = null;
      const viewport = locate.current();
      if (viewport) handle.current = mountHostSeal(viewport, latest.current);
    };
    const nextDelay = () => {
      if (handle.current?.isAttached()) {
        attempts = 0;
        return CONNECTED_RESYNC_MS;
      }
      return SEARCH_DELAYS_MS[attempts++] ?? SEARCH_RESYNC_MS;
    };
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
      handle.current?.dispose();
      handle.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    handle.current?.update(appearance);
  }, [appearance.label, appearance.color, appearance.background]);
}
