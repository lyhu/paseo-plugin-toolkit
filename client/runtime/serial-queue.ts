export type LifecycleTask = () => void | Promise<void>;

function isPromiseLike(value: unknown): value is PromiseLike<void> {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as PromiseLike<void>).then === "function"
  );
}

/**
 * 串行生命周期队列：空闲时同步启动任务前缀，若返回 Promise 则严格等待其 settle 后再执行下一项。
 * 这样既能保证异步清理与重新注册绝不交错，又不会给纯同步切换引入额外的微任务延迟。
 */
export function createSerialQueue() {
  let busy = false;
  const pending: LifecycleTask[] = [];
  let idleWaiters: Array<() => void> = [];

  const finishIdle = () => {
    busy = false;
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  };

  const drain = () => {
    while (pending.length > 0) {
      const next = pending.shift()!;
      busy = true;
      let result: void | Promise<void>;
      try {
        result = next();
      } catch (error) {
        console.error("[Toolkit] Serialized lifecycle task failed", error);
        continue;
      }
      if (isPromiseLike(result)) {
        result.then(
          () => drain(),
          (error) => {
            console.error("[Toolkit] Serialized lifecycle task failed", error);
            drain();
          },
        );
        return;
      }
    }
    finishIdle();
  };

  return {
    enqueue(task: LifecycleTask): void {
      pending.push(task);
      if (!busy) drain();
    },
    flush(): Promise<void> {
      if (!busy && pending.length === 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        idleWaiters.push(resolve);
      });
    },
  };
}
