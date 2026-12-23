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

// 卡片自带 1px 边框；伪元素以内边距盒为基准向外扩 1px，沿用卡片圆角。
// 静态圆锥渐变光环配合纯 opacity 呼吸动效（仅走 GPU 合成线程），避免每帧重绘 box-shadow 与 @property 渐变。
const RUNNING_BORDER_CSS = `
@keyframes pbot-running-breathe {
  0%, 100% { opacity: 0.6; }
  50% { opacity: 1; }
}
[${RUNNING_BORDER_ATTR}] {
  box-shadow: ${glow("99, 102, 241")};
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
  background: conic-gradient(${RUNNING_BORDER_COLORS.join(", ")});
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
  will-change: opacity;
  animation: pbot-running-breathe ${RUNNING_BORDER_PERIOD_MS}ms ease-in-out infinite;
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  [${RUNNING_BORDER_ATTR}]::after {
    animation: none;
    opacity: 0.9;
  }
}`;

/** 注入一次运行中边框样式；原生端为空操作。 */
export function ensureRunningBorderStyle(): void {
  ensureStyle("pbot-running-border", RUNNING_BORDER_CSS);
}
