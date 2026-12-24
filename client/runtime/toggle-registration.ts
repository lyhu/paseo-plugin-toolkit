import { createSerialQueue } from "./serial-queue";

export type RegistrationCleanup = () => void | Promise<void>;

/**
 * 把「一次注册 + 一个清理函数」形式的贡献点包装成可按开关挂载 / 卸载的句柄。
 *
 * - 初始为未挂载，由设置下发 `setEnabled(true)` 后才注册；
 * - 挂载、卸载与 `refresh()`（语言切换后重建文案）通过串行队列执行，异步清理绝不与重新注册交错；
 * - 每个排队任务都按执行时的最新开关值对齐，因此快速来回切换只会落到最终状态。
 */
export function createToggleRegistration(register: () => RegistrationCleanup) {
  const queue = createSerialQueue();
  let enabled = false;
  let disposed = false;
  let cleanup: RegistrationCleanup | undefined;

  const detach = () => {
    const current = cleanup;
    cleanup = undefined;
    return current?.();
  };

  const reconcile = () => {
    if (disposed) return;
    if (enabled) {
      cleanup ??= register();
      return;
    }
    return detach();
  };

  return {
    setEnabled(next: boolean) {
      if (disposed || next === enabled) return;
      enabled = next;
      queue.enqueue(reconcile);
    },
    /** 已挂载时先卸载再重新注册，用于标题等注册期文案随语言变化。 */
    refresh() {
      if (disposed || !enabled) return;
      queue.enqueue(async () => {
        if (disposed || !enabled) return;
        await detach();
        if (!disposed && enabled) cleanup ??= register();
      });
    },
    get enabled() {
      return enabled;
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      await queue.flush();
      await detach();
    },
  };
}

export type ToggleRegistration = ReturnType<typeof createToggleRegistration>;
