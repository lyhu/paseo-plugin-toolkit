import { useSyncExternalStore } from "react";
import { Text } from "react-native";
import { navMetrics } from "./navigation-controls";
import { shortAge } from "./relative-time";
import { startVisibleInterval } from "../web/visibility";

// 所有行尾相对时间共用一个分钟时钟：页面隐藏时暂停，回到前台立即补刷；
// 没有订阅者时停止调度。
let minuteTick = 0;
let stopMinuteClock: (() => void) | null = null;
const minuteListeners = new Set<() => void>();

function subscribeMinuteClock(listener: () => void): () => void {
  minuteListeners.add(listener);
  stopMinuteClock ??= startVisibleInterval(() => {
    minuteTick += 1;
    for (const notify of minuteListeners) notify();
  }, 60_000);
  return () => {
    minuteListeners.delete(listener);
    if (minuteListeners.size > 0) return;
    stopMinuteClock?.();
    stopMinuteClock = null;
  };
}

const readMinuteClock = () => minuteTick;

/** 每分钟让调用组件重渲染一次，用于刷新相对时间。 */
export function useMinuteClock(): number {
  return useSyncExternalStore(subscribeMinuteClock, readMinuteClock, readMinuteClock);
}

/**
 * 行尾最后交互时间（now / 3m / 3h / 3d），每分钟自动刷新；缺失或无法解析时不渲染。
 * `label` 生成无障碍标签，由调用方按各自的 i18n 体系翻译。
 */
export function RowAge({
  value,
  color,
  label,
}: {
  value?: string | null;
  color: string;
  label: (age: string) => string;
}) {
  useMinuteClock();
  const age = shortAge(value);
  if (!age) return null;
  return (
    <Text
      numberOfLines={1}
      accessibilityLabel={label(age)}
      style={{
        color,
        fontSize: navMetrics.font.meta,
        paddingHorizontal: navMetrics.space.xs,
        fontVariant: ["tabular-nums"],
      }}
    >
      {age}
    </Text>
  );
}
