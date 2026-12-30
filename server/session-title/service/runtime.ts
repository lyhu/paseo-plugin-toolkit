import type { TitleJob } from "../../../shared/session-title/contracts";
import { checkCanceled, TITLE_MESSAGES, TitleFailureError } from "../errors";
import type { TitleStore } from "../storage";

const MAX_TRACKED_ENTRIES = 512;
// 跨会话 LLM 命名全局并发信号量上限，避免多会话同时触发命名打爆上游 429 限流。
const MAX_CONCURRENT_LLM = 3;
const CLEAR_WAIT_TIMEOUT_MS = 120_000;

type ActiveTask = {
  controllers: Set<AbortController>;
  done: Promise<void>;
};

/** 维护命名服务的进程内运行态：任务队列、AbortController、版本、删除封禁缓存与 LLM 并发槽位。 */
export function createTitleRuntime(store: TitleStore) {
  const tasks = new Map<string, ActiveTask>();
  const jobs = new Map<string, TitleJob>();
  const versions = new Map<string, number>();
  const recovering = new Set<string>();
  // 仅当前实例知道哪些 /clear 尚在等待原生归档；重启后仍从持久化记录核实。
  const pendingClears = new Map<string, ReturnType<typeof setTimeout>>();
  const blocked = new Set<string>();
  const unblocked = new Set<string>();
  let activeLlmCalls = 0;
  const llmWaiters: Array<() => void> = [];
  let disposed = false;

  function pruneMap<V>(map: Map<string, V>) {
    if (map.size <= MAX_TRACKED_ENTRIES) return;
    for (const key of map.keys()) {
      if (map.size <= MAX_TRACKED_ENTRIES) break;
      if (!tasks.has(key) && !recovering.has(key)) map.delete(key);
    }
  }

  function setTrackedJob(id: string, job: TitleJob) {
    jobs.delete(id);
    jobs.set(id, job);
    pruneMap(jobs);
  }

  function bumpVersion(id: string) {
    const next = (versions.get(id) ?? 0) + 1;
    versions.delete(id);
    versions.set(id, next);
    pruneMap(versions);
    return next;
  }

  function stopWaiting(id: string) {
    clearTimeout(pendingClears.get(id));
    pendingClears.delete(id);
  }

  function scheduleClearWait(id: string, onTimeout: () => void) {
    stopWaiting(id);
    const timer = setTimeout(() => {
      pendingClears.delete(id);
      onTimeout();
    }, CLEAR_WAIT_TIMEOUT_MS);
    timer.unref?.();
    pendingClears.set(id, timer);
  }

  function isBlocked(id: string): boolean {
    if (blocked.has(id)) return true;
    if (unblocked.has(id)) return false;
    const deleting = Boolean(store.read(id).deleting);
    if (deleting) {
      blocked.add(id);
    } else {
      unblocked.add(id);
      if (unblocked.size > MAX_TRACKED_ENTRIES) {
        const oldest = unblocked.values().next().value;
        if (oldest !== undefined) unblocked.delete(oldest);
      }
    }
    return deleting;
  }

  function markBlocked(id: string) {
    unblocked.delete(id);
    blocked.delete(id);
    blocked.add(id);
    if (blocked.size > MAX_TRACKED_ENTRIES) {
      const oldest = blocked.values().next().value;
      if (oldest !== undefined) blocked.delete(oldest);
    }
  }

  async function withLlmSlot<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    checkCanceled(signal);
    if (activeLlmCalls >= MAX_CONCURRENT_LLM) {
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        };
        const onAbort = () => {
          const index = llmWaiters.indexOf(wake);
          if (index >= 0) llmWaiters.splice(index, 1);
          try {
            checkCanceled(signal);
          } catch (error) {
            reject(error);
          }
        };
        signal.addEventListener("abort", onAbort, { once: true });
        llmWaiters.push(wake);
      });
    }
    checkCanceled(signal);
    activeLlmCalls += 1;
    try {
      return await work();
    } finally {
      activeLlmCalls -= 1;
      const next = llmWaiters.shift();
      if (next) next();
    }
  }

  function enqueue(
    id: string,
    work: (signal: AbortSignal, version: number) => Promise<void>,
    opts?: { rejectOnCancel?: boolean },
  ) {
    if (isBlocked(id)) throw new TitleFailureError("session.deleting", TITLE_MESSAGES.deleting);
    const current = tasks.get(id);
    const prior = current?.done;
    const controllers = current?.controllers ?? new Set<AbortController>();
    const controller = new AbortController();
    controllers.add(controller);
    const version = versions.get(id) ?? 0;
    const done = Promise.resolve(prior)
      .catch(() => {})
      .then(async () => {
        if (disposed || controller.signal.aborted) {
          if (opts?.rejectOnCancel) {
            throw new TitleFailureError(
              disposed ? "session.stopped" : "canceled",
              disposed ? TITLE_MESSAGES.stopped : TITLE_MESSAGES.canceled,
            );
          }
          return;
        }
        await work(controller.signal, version);
      })
      .finally(() => {
        controllers.delete(controller);
        const latest = tasks.get(id);
        if (latest && latest.controllers.size === 0 && latest.done === done) tasks.delete(id);
      });
    tasks.set(id, { controllers, done });
    return done;
  }

  function abortTask(id: string) {
    const active = tasks.get(id);
    if (active) for (const controller of active.controllers) controller.abort();
  }

  function forget(id: string) {
    jobs.delete(id);
    versions.delete(id);
  }

  async function dispose() {
    disposed = true;
    for (const id of pendingClears.keys()) stopWaiting(id);
    for (const task of tasks.values()) {
      for (const controller of task.controllers) controller.abort();
    }
    await Promise.allSettled([...tasks.values()].map((task) => task.done));
  }

  return {
    tasks,
    jobs,
    versions,
    recovering,
    pendingClears,
    blocked,
    isDisposed: () => disposed,
    setTrackedJob,
    bumpVersion,
    stopWaiting,
    scheduleClearWait,
    isBlocked,
    markBlocked,
    withLlmSlot,
    enqueue,
    abortTask,
    forget,
    dispose,
  };
}

export type TitleRuntime = ReturnType<typeof createTitleRuntime>;
