import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, View } from "react-native";
import { ensureStyle } from "../../platform/web/dom";
import { ensureAnimationVisibilitySync, PAGE_HIDDEN_ANIMATION_ATTR } from "../running-border";
import { LIVE_STATE_ORDER, type LiveAgent, type LiveState } from "./agent-state";

/** 状态点使用的颜色集合，由侧栏调色板与主题成功色组合而成。 */
export interface StatusColors {
  running: string;
  permission: string;
  error: string;
  finished: string;
  idle: string;
}

/** 多个会话中优先级最高的状态，用于折叠后的工作区与项目行。 */
export function topLiveState(agents: Iterable<Pick<LiveAgent, "state">>): LiveState | undefined {
  const states = new Set<LiveState>();
  for (const agent of agents) states.add(agent.state);
  return LIVE_STATE_ORDER.find((state) => states.has(state));
}

const SPINNER_SIZE = 12;

// 全页共享一份转圈样式，避免每个运行中的项目/工作区/会话行都插入重复的 <style> 节点触发 CSSOM 重算；
// 使用 steps(24, end) 节流到约 26fps 并在页面隐藏时暂停动画，降低 GPU 合成唤醒。
const RUNNING_DOT_CSS = `
@keyframes toolkit-running-spin { to { transform: rotate(360deg); } }
[data-toolkit-running-dot] .toolkit-running-arc {
  transform-origin: 6px 6px;
  animation: toolkit-running-spin 0.9s steps(24, end) infinite;
}
[${PAGE_HIDDEN_ANIMATION_ATTR}] [data-toolkit-running-dot] .toolkit-running-arc {
  animation-play-state: paused;
}
@media (prefers-reduced-motion: reduce) {
  [data-toolkit-running-dot] .toolkit-running-arc { animation-duration: 2.4s; }
}`;

/** 运行中的蓝色转圈动画：Web 用 SVG + 共享 CSS 动画（尊重减少动态效果偏好），原生用 Animated。 */
export function RunningDot({ color }: { color: string }) {
  useEffect(() => {
    if (Platform.OS !== "web") return;
    ensureAnimationVisibilitySync();
    ensureStyle("toolkit-running-dot", RUNNING_DOT_CSS);
  }, []);
  if (Platform.OS === "web") {
    return (
      <View style={{ width: SPINNER_SIZE, height: SPINNER_SIZE }}>
        <svg
          data-toolkit-running-dot=""
          aria-hidden="true"
          focusable="false"
          width={SPINNER_SIZE}
          height={SPINNER_SIZE}
          viewBox="0 0 12 12"
          style={{ display: "block", pointerEvents: "none" }}
        >
          <circle
            cx="6"
            cy="6"
            r="4.5"
            fill="none"
            stroke={color}
            strokeOpacity="0.25"
            strokeWidth="1.6"
          />
          <circle cx="6" cy="6" r="2" fill={color} />
          <circle
            className="toolkit-running-arc"
            cx="6"
            cy="6"
            r="4.5"
            fill="none"
            stroke={color}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeDasharray="9 20"
          />
        </svg>
      </View>
    );
  }
  return <NativeRunningDot color={color} />;
}

function NativeRunningDot({ color }: { color: string }) {
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [spin]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <View
      style={{
        width: SPINNER_SIZE,
        height: SPINNER_SIZE,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Animated.View
        style={{
          position: "absolute",
          width: SPINNER_SIZE,
          height: SPINNER_SIZE,
          borderRadius: SPINNER_SIZE / 2,
          borderWidth: 1.6,
          borderColor: color + "40",
          borderTopColor: color,
          transform: [{ rotate }],
        }}
      />
      <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: color }} />
    </View>
  );
}

/**
 * 会话行尾的纯状态点：运行中/启动中为蓝色转圈，未读完成为带光晕的绿点，
 * 待确认为黄点，异常为红点，空闲为灰色小点。文字状态由调用方放进无障碍标签。
 */
export function SessionStatusDot({ state, colors }: { state: LiveState; colors: StatusColors }) {
  if (state === "running" || state === "starting") return <RunningDot color={colors.running} />;
  const color =
    state === "finished"
      ? colors.finished
      : state === "permission"
        ? colors.permission
        : state === "error"
          ? colors.error
          : colors.idle;
  const size = state === "idle" ? 5 : 7;
  return (
    <View
      style={{
        width: SPINNER_SIZE,
        height: SPINNER_SIZE,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {state === "finished" ? (
        <View
          style={{
            position: "absolute",
            width: 11,
            height: 11,
            borderRadius: 6,
            backgroundColor: color + "40",
          }}
        />
      ) : null}
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size,
          backgroundColor: color,
          opacity: state === "idle" ? 0.55 : 1,
        }}
      />
    </View>
  );
}
