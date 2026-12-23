import { ensureStyle } from "../bots/web";

/**
 * 「运行中彩色流动边框」的共享视觉：机器人聊天输入框与宿主 Agent 输入框共用。
 * Web 端给输入卡片加上 `data-pbot-running-border` 属性即可显示，移除属性即恢复原边框。
 */
export const RUNNING_BORDER_ATTR = "data-pbot-running-border";

/** react-native-web 的 dataSet 写法，输出为 {@link RUNNING_BORDER_ATTR}。 */
export const RUNNING_BORDER_DATASET = { pbotRunningBorder: "" } as const;

/** 彩色色板：首尾同色，保证渐变旋转一圈时没有接缝。 */
export const RUNNING_BORDER_COLORS = [
  "#a855f7",
  "#6366f1",
  "#3b82f6",
  "#06b6d4",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#a855f7",
] as const;

/** 光环线宽（px）：比原 1px 边框更醒目，只覆盖边框和内边距外沿，不触及文字。 */
export const RUNNING_BORDER_WIDTH = 2;
/** 渐变流动一圈的时长。 */
export const RUNNING_BORDER_PERIOD_MS = 4000;

/** 与机器人聊天一致：初始化也算运行中。 */
export function isRunningStatus(status: string | null | undefined): boolean {
  return status === "running" || status === "initializing";
}

const glow = (rgb: string) => `0 0 14px -2px rgba(${rgb}, 0.55)`;

// 卡片自带 1px 边框；伪元素以内边距盒为基准向外扩 1px，正好对齐边框外沿并沿用卡片圆角。
// 光环用圆锥渐变 + 遮罩只保留边框环；外发光用 box-shadow 在色板间循环。两者都不拦截指针。
const RUNNING_BORDER_CSS = `
@property --pbot-running-angle { syntax: "<angle>"; inherits: false; initial-value: 0deg; }
@keyframes pbot-running-flow { to { --pbot-running-angle: 360deg; } }
@keyframes pbot-running-glow {
  0%, 100% { box-shadow: ${glow("168, 85, 247")}; }
  25% { box-shadow: ${glow("59, 130, 246")}; }
  50% { box-shadow: ${glow("6, 182, 212")}; }
  75% { box-shadow: ${glow("236, 72, 153")}; }
}
[${RUNNING_BORDER_ATTR}] {
  animation: pbot-running-glow ${RUNNING_BORDER_PERIOD_MS}ms linear infinite;
}
[${RUNNING_BORDER_ATTR}]::after {
  content: "";
  position: absolute;
  top: -1px;
  right: -1px;
  bottom: -1px;
  left: -1px;
  box-sizing: border-box;
  padding: ${RUNNING_BORDER_WIDTH}px;
  border-radius: inherit;
  background: conic-gradient(from var(--pbot-running-angle), ${RUNNING_BORDER_COLORS.join(", ")});
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
  animation: pbot-running-flow ${RUNNING_BORDER_PERIOD_MS}ms linear infinite;
  pointer-events: none;
}`;

/** 注入一次运行中边框样式；原生端为空操作。 */
export function ensureRunningBorderStyle(): void {
  ensureStyle("pbot-running-border", RUNNING_BORDER_CSS);
}
