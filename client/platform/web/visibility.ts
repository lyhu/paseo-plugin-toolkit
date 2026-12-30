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
 * - 页面可见（或无 document 的 Native 端）时，在 `delayMs` 后检查可见性并执行 `task`；
 * - 若调度时或定时器到期时页面已隐藏，则挂起并等待 `visibilitychange` 恢复可见后立即执行一次 `task`。
 * 返回取消函数，清理定时器与事件监听。
 */
export function scheduleVisiblePoll(task: () => void, delayMs: number): () => void {
  const doc = getDocument();
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onVisible: (() => void) | undefined;

  const waitUntilVisible = () => {
    if (cancelled || typeof doc?.addEventListener !== "function") return;
    onVisible = () => {
      if (cancelled || isPageHidden()) return;
      doc.removeEventListener?.("visibilitychange", onVisible!);
      onVisible = undefined;
      task();
    };
    doc.addEventListener("visibilitychange", onVisible);
  };

  if (isPageHidden() && typeof doc?.addEventListener === "function") {
    waitUntilVisible();
  } else {
    timer = setTimeout(() => {
      timer = undefined;
      if (cancelled) return;
      if (isPageHidden() && typeof doc?.addEventListener === "function") {
        waitUntilVisible();
        return;
      }
      task();
    }, delayMs);
  }

  return () => {
    if (cancelled) return;
    cancelled = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (onVisible) {
      doc?.removeEventListener?.("visibilitychange", onVisible);
      onVisible = undefined;
    }
  };
}

/**
 * 可见性感知的周期调度器：替代在页面隐藏时仍持续唤醒主线程的 `setInterval`。
 * 页面可见时按 `intervalMs` 周期触发；页面隐藏时挂起，恢复可见时立即补跑一次再恢复周期。
 */
export function startVisibleInterval(task: () => void, intervalMs: number): () => void {
  let stopped = false;
  let cancelCurrent: (() => void) | null = null;

  const schedule = () => {
    if (stopped) return;
    cancelCurrent = scheduleVisiblePoll(() => {
      cancelCurrent = null;
      if (stopped) return;
      task();
      schedule();
    }, intervalMs);
  };

  schedule();
  return () => {
    stopped = true;
    cancelCurrent?.();
    cancelCurrent = null;
  };
}
