// 门面模块：保持外部导入路径不变，具体实现已按职责拆分至 ./web-sidebar/*。
export {
  openNativeProjectCreate,
  openNativeWorkspaceMenu,
  openWorkbenchWorkspaceMenu,
  sidebarListSlots,
} from "./web-sidebar/native-bridge";
export { openWorkbenchProjectMenu } from "./web-sidebar/native-menus";
export { mirrorNativeWorkspace } from "./web-sidebar/native-mirror";
export { mountProjectSidebar } from "./web-sidebar/mount";
export { renderProjectSidebar } from "./web-sidebar/render";
export type { RenderProjectSidebarOptions, WorkspaceMenuExtra } from "./web-sidebar/types";
