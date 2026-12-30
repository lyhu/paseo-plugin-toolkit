import { ensureStyle } from "../platform/web/dom";
import { isPageHidden } from "../platform/web/visibility";

/**
 * 「运行中彩色流动边框」的共享视觉：机器人聊天输入框与宿主 Agent 输入框共用。
 * Web 端给输入卡片加上 `data-pbot-running-border` 属性即可显示，移除属性即恢复原边框。
 */
export const RUNNING_BORDER_ATTR = "data-pbot-running-border";

/** react-native-web 的 dataSet 写法，输出为 {@link RUNNING_BORDER_ATTR}。 */
export const RUNNING_BORDER_DATASET = { pbotRunningBorder: "" } as const;

/** 页面隐藏时挂在 documentElement 上的属性，用于暂停高能耗连续动画。 */
export const PAGE_HIDDEN_ANIMATION_ATTR = "data-toolkit-animations-paused";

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

// 卡片自带 1px 边框；伪元素以内边距盒为基准向外扩 1px，沿用卡片圆角，不给宿主卡片加 overflow: hidden 以免裁切弹窗。
// 使用 steps(80, end) 将 4s 周期色相流转节流至 20fps（每步 4.5°），肉眼保持平滑流动同时将 ProMotion/60Hz GPU 合成唤醒降低 3~6 倍；
// 页面隐藏时通过 animation-play-state: paused 彻底停止 GPU 提交。
const RUNNING_BORDER_CSS = `
@keyframes pbot-running-flow {
  to { filter: hue-rotate(360deg); }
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
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  animation: pbot-running-flow ${RUNNING_BORDER_PERIOD_MS}ms steps(80, end) infinite;
  pointer-events: none;
}
[${PAGE_HIDDEN_ANIMATION_ATTR}] [${RUNNING_BORDER_ATTR}]::after {
  animation-play-state: paused;
}
@media (prefers-reduced-motion: reduce) {
  [${RUNNING_BORDER_ATTR}]::after {
    animation: none;
    filter: none;
  }
}`;

let visibilitySyncBound = false;

/** 同步页面可见性到根节点属性，避免隐藏页面/后台窗口继续驱动 CSS 动画消耗 GPU 能耗。 */
export function ensureAnimationVisibilitySync(): void {
  if (visibilitySyncBound) return;
  const doc = (
    globalThis as {
      document?: {
        documentElement?: {
          setAttribute(name: string, value: string): void;
          removeAttribute(name: string): void;
        };
        addEventListener?(type: "visibilitychange", listener: () => void): void;
      };
    }
  ).document;
  if (!doc?.documentElement || typeof doc.addEventListener !== "function") return;
  visibilitySyncBound = true;
  const apply = () => {
    if (isPageHidden()) doc.documentElement?.setAttribute(PAGE_HIDDEN_ANIMATION_ATTR, "");
    else doc.documentElement?.removeAttribute(PAGE_HIDDEN_ANIMATION_ATTR);
  };
  apply();
  doc.addEventListener("visibilitychange", apply);
}

/** 注入一次运行中边框样式；原生端为空操作。 */
export function ensureRunningBorderStyle(): void {
  ensureAnimationVisibilitySync();
  ensureStyle("pbot-running-border", RUNNING_BORDER_CSS);
}
