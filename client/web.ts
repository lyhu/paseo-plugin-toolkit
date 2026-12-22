import { Platform } from "react-native";
import type { Element } from "./chat-view/dom";

declare const localStorage: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/** 读取设备级项目树本地偏好；原生端或存储不可用时返回 null。 */
export function readDevicePreference(key: string): string | null {
  if (Platform.OS !== "web") return null;
  try {
    return localStorage.getItem(`toolkit.project-tree.${key}`);
  } catch {
    return null;
  }
}

/** 写入设备级项目树本地偏好；隐私模式下忽略存储异常。 */
export function writeDevicePreference(key: string, value: string) {
  if (Platform.OS !== "web") return;
  try {
    localStorage.setItem(`toolkit.project-tree.${key}`, value);
  } catch {
    /* 隐私浏览模式可能禁用 localStorage。 */
  }
}

/** SDK 仅暴露弹窗内容区样式，桌面端最大宽度需作用在宿主 dialog 容器上。 */
export function mountWideWorkbenchModal(value: unknown, maxWidth = 960): () => void {
  if (!value || Platform.OS !== "web") return () => {};
  const dialog = (value as Element).closest('[role="dialog"]');
  if (!dialog) return () => {};
  const previous = dialog.style.maxWidth;
  dialog.style.maxWidth = `${maxWidth}px`;
  return () => {
    dialog.style.maxWidth = previous;
  };
}

export {
  createComposerAccess,
  getComposerAccess,
  getFocusedComposer,
  getTitleComposer,
  pickComposerInput,
  type ComposerAccess,
  type ComposerCandidate,
  type TitleComposer,
} from "./web/composer-bridge";
export {
  activeWorkspaceFromLocation,
  openWorkbenchFile,
  watchWorkspaceRoute,
} from "./web/route-watch";
export {
  mirrorNativeWorkspace,
  mountProjectSidebar,
  openNativeProjectCreate,
  openNativeWorkspaceMenu,
  openWorkbenchProjectMenu,
  openWorkbenchWorkspaceMenu,
  renderProjectSidebar,
  sidebarListSlots,
  type WorkspaceMenuExtra,
} from "./project-tree/web-sidebar";
