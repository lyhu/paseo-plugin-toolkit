import type { ToastApi } from "@getpaseo/plugin/client/ui";

/**
 * `useToast` 只在 React 组件里可用，斜杠命令的 `onSubmit` 拿不到它。
 * 输入框操作组件挂载时把句柄登记在这里，命令入口就能沿用同一个 toast 渠道。
 */
const mounted = new Set<ToastApi>();

export function attachToast(toast: ToastApi): () => void {
  mounted.add(toast);
  return () => {
    mounted.delete(toast);
  };
}

/** 没有已挂载的句柄时返回 false，由调用方决定是否退回到抛出错误。 */
export function showToast(level: "info" | "error", message: string): boolean {
  let current: ToastApi | undefined;
  for (const toast of mounted) current = toast;
  if (!current) return false;
  if (level === "info") current.show(message, { variant: "info" });
  else current.error(message);
  return true;
}
