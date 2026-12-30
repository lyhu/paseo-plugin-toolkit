// Web 端 DOM 辅助统一导出入口，按职责拆分为 {dom,sidebar-scroll,tooltip}.ts；文件选择与读取属于机器人功能，见 client/bots/files.ts。

export {
  confirmOnWeb,
  createTextMeasurer,
  domNode,
  ensureStyle,
  focusWithRetries,
  hasTouchScreen,
  hoverCapable,
  listenForFind,
  observeSurfaceVisibility,
  observeWidth,
  readWebStorage,
  scrollIntoView,
  scrollWebListToEnd,
  surfaceIsVisible,
  watchWebListSize,
  writeWebStorage,
  type DomElement,
  type TextMeasurer,
  type WebConfirmInput,
} from "./dom";

export { trackSidebarPosition } from "./sidebar-scroll";

export { installWebTooltips, webTooltipsShown, type WebTooltipAppearance } from "./tooltip";
