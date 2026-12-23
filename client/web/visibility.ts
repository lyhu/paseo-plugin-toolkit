interface VisibilityDocument {
  hidden?: boolean;
  visibilityState?: string;
  addEventListener?(type: "visibilitychange", listener: () => void): void;
  removeEventListener?(type: "visibilitychange", listener: () => void): void;
}

function getDocument(): VisibilityDocument | undefined {
  return (globalThis as { document?: VisibilityDocument }).document;
}

/** 判断当前 Web 页面是否处于隐藏状态；Native 端无 document，始终返回 false。 */
export function isPageHidden(): boolean {
  const doc = getDocument();
  if (!doc) return false;
  if (typeof doc.visibilityState === "string") return doc.visibilityState === "hidden";
  return doc.hidden === true;
}

/**
 * 按页面可见性调度下一次轮询：
 * - 页面可见（或无 document 的 Native 端）时，在 `delayMs` 后执行 `task`；
 * - 页面隐藏时挂起，等待 `visibilitychange` 恢复可见后立即执行一次 `task`。
 * 返回取消函数，清理定时器与事件监听。
 */
export function scheduleVisiblePoll(task: () => void, delayMs: number): () => void {
  const doc = getDocument();
  if (isPageHidden() && typeof doc?.addEventListener === "function") {
    let active = true;
    const onVisible = () => {
      if (!active || isPageHidden()) return;
      active = false;
      doc.removeEventListener?.("visibilitychange", onVisible);
      task();
    };
    doc.addEventListener("visibilitychange", onVisible);
    return () => {
      if (!active) return;
      active = false;
      doc.removeEventListener?.("visibilitychange", onVisible);
    };
  }
  const timer = setTimeout(task, delayMs);
  return () => clearTimeout(timer);
}
