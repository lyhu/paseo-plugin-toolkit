// Web 端 DOM 辅助统一导出入口，按职责拆分为 web/{dom,sidebar-scroll,files,tooltip}.ts。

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
} from "./web/dom";

export { trackSidebarPosition } from "./web/sidebar-scroll";

export {
  canPickFiles,
  decodeUtf8,
  listenForFileDrop,
  listenForImagePaste,
  pickFileHandles,
  squareImage,
  type FileHandle,
  type PickedFile,
} from "./web/files";

export {
  installWebTooltips,
  webTooltipsShown,
  type WebTooltipAppearance,
} from "./web/tooltip";
