import { useEffect, useState } from "react";
import { useSettings } from "@getpaseo/plugin/client";
import { MAX_PINNED_SESSIONS, sessionPinSettings } from "../../shared/session-title/contracts";

const NONE: readonly string[] = [];

/** 设置会话的置顶状态：新置顶的会话放在最前，取消置顶时移除；超出上限时丢弃最早置顶的会话。 */
export function setPinnedSession(
  pins: readonly string[],
  agentId: string,
  pinned: boolean,
): string[] {
  const rest = pins.filter((id) => id !== agentId);
  return pinned ? [agentId, ...rest].slice(0, MAX_PINNED_SESSIONS) : rest;
}

/** 置顶会话排在最前（最近置顶的在最上），其余会话保持原有顺序。 */
export function sortPinnedFirst<T extends { id: string }>(
  sessions: readonly T[],
  pins: readonly string[],
): T[] {
  if (!pins.length) return [...sessions];
  const rank = new Map(pins.map((id, index) => [id, index]));
  const pinned = sessions
    .filter((session) => rank.has(session.id))
    .sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return [...pinned, ...sessions.filter((session) => !rank.has(session.id))];
}

/**
 * 读写「会话列表」的置顶会话。点击后立即按新状态显示，保存完成前禁止再次切换，
 * 避免并发写入同一修订号导致冲突；保存失败（含意外抛错）时回到已保存的状态并标记 failed。
 */
export function useSessionPins() {
  const settings = useSettings(sessionPinSettings);
  const [optimistic, setOptimistic] = useState<readonly string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const ready = settings.status === "ready";
  const revision = ready ? settings.revision : null;
  // 其他面板或设备写入后修订号变化，以已保存的值为准。
  useEffect(() => setOptimistic(null), [revision]);
  const pins = optimistic ?? (ready ? settings.values.agentIds : NONE);
  const busy = settings.saving || optimistic !== null;
  const setPinned = async (agentId: string, pinned: boolean) => {
    if (settings.status !== "ready" || busy) return;
    const next = setPinnedSession(pins, agentId, pinned);
    setFailed(false);
    setOptimistic(next);
    // save 约定不抛错，这里仍做防御：任何异常都按保存失败处理，并确保解除乐观状态，
    // 否则 busy 会一直为 true，置顶开关被永久锁住。
    let saved = false;
    try {
      saved = await settings.save({ agentIds: next }, settings.revision);
    } catch {
      saved = false;
    } finally {
      setOptimistic(null);
    }
    if (saved) return;
    setFailed(true);
    void settings.reload().catch(() => undefined);
  };
  return { pins, ready, busy, failed, setPinned };
}
