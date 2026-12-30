import { Platform } from "react-native";
import type { Element } from "../platform/web/dom-types";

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
