import { settingsRpc } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  applyEntryMarkColor,
  entryMarkColorSchema,
  entryMarkSettings,
  findEntryMarkColor,
  type EntryMarkColor,
  type EntryMarks,
} from "../../shared/entry-marks/contracts";

/**
 * 条目颜色标记的共享客户端存储。
 *
 * 项目树、机器人侧栏与右侧会话列表可能同时显示同一个会话，因此所有视图共用一份状态：
 * 选择颜色后先乐观更新，再通过设置文档 RPC 按修订号串行写入；冲突时读取最新值重放本次修改，
 * 失败则回退到已保存值。初始值在插件启动时由 {@link configureEntryMarks} 读取。
 */
export interface EntryMarksSnapshot {
  marks: EntryMarks;
  ready: boolean;
  saving: boolean;
  /** 写入失败：本次修改已回退到已保存值，可重新选择颜色重试。 */
  saveFailed: boolean;
  /** 读取失败：未能读取已保存的标记，可调用 {@link refreshEntryMarks} 重试。 */
  loadFailed: boolean;
}

type EntryMarkTransport = Pick<PluginClientContext, "rpc">;
type EntryMarkClient = Partial<EntryMarkTransport>;

interface PendingOp {
  id: number;
  keys: readonly string[];
  color: EntryMarkColor | null;
}

const marksRpc = settingsRpc(entryMarkSettings.id);
const EMPTY: EntryMarks = {};
const listeners = new Set<() => void>();

let transport: EntryMarkTransport | null = null;
let generation = 0;
let saved: { marks: EntryMarks; revision: string | null } = { marks: EMPTY, revision: null };
let pending: PendingOp[] = [];
let ready = false;
let saveFailed = false;
let loadFailed = false;
let sequence = 0;
let chain: Promise<unknown> = Promise.resolve();
let refreshInFlight: Promise<void> | null = null;
let snapshot: EntryMarksSnapshot = {
  marks: EMPTY,
  ready: false,
  saving: false,
  saveFailed: false,
  loadFailed: false,
};

function currentMarks(): EntryMarks {
  let marks = saved.marks;
  for (const op of pending) marks = applyEntryMarkColor(marks, op.keys, op.color);
  return marks;
}

function refreshSnapshot(): void {
  snapshot = {
    marks: currentMarks(),
    ready,
    saving: pending.length > 0,
    saveFailed,
    loadFailed,
  };
  for (const listener of listeners) listener();
}

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

function isCurrent(token: number): boolean {
  return token === generation;
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = chain.then(task, task);
  chain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function parseMarks(values: unknown): EntryMarks {
  return entryMarkSettings.schema.parse(values).marks;
}

async function readLatest(token: number): Promise<void> {
  if (!transport) throw new Error("entry marks transport unavailable");
  const result = await transport.rpc(marksRpc.read, {});
  if (!isCurrent(token)) return;
  if (result.status !== "ready") throw new Error(result.error);
  saved = { marks: parseMarks(result.values), revision: result.revision };
  ready = true;
  loadFailed = false;
}

async function executeOp(op: PendingOp, token: number): Promise<boolean> {
  let success = false;
  try {
    let attempt = 0;
    for (;;) {
      if (!isCurrent(token)) return false;
      if (saved.revision === null) await readLatest(token);
      if (!isCurrent(token)) return false;
      if (saved.revision === null) throw new Error("entry marks unavailable");
      const nextMarks = applyEntryMarkColor(saved.marks, op.keys, op.color);
      const values = entryMarkSettings.schema.parse({ marks: nextMarks });
      const result = await transport!.rpc(marksRpc.write, {
        revision: saved.revision,
        values,
      });
      if (!isCurrent(token)) return false;
      if (result.status === "saved") {
        saved = { marks: parseMarks(result.values), revision: result.revision };
        ready = true;
        saveFailed = false;
        success = true;
        return true;
      }
      if (result.status === "conflict" && attempt === 0) {
        attempt += 1;
        await readLatest(token);
        continue;
      }
      throw new Error(result.error);
    }
  } catch (error) {
    if (isCurrent(token)) console.warn("[entry-color] 保存颜色标记失败", error);
    return false;
  } finally {
    if (isCurrent(token)) {
      pending = pending.filter((entry) => entry.id !== op.id);
      if (!success) saveFailed = true;
      refreshSnapshot();
    }
  }
}

/**
 * 绑定当前客户端的设置 RPC 并读取初始标记；未提供可用的 `rpc` 时退化为仅内存状态。
 * 返回清理函数：插件卸载后丢弃在途结果并清空状态。
 */
export function configureEntryMarks(client: EntryMarkClient | null | undefined): () => void {
  generation += 1;
  const token = generation;
  transport = client && typeof client.rpc === "function" ? (client as EntryMarkTransport) : null;
  saved = { marks: EMPTY, revision: null };
  pending = [];
  ready = transport === null;
  saveFailed = false;
  loadFailed = false;
  sequence = 0;
  chain = Promise.resolve();
  refreshInFlight = null;
  snapshot = {
    marks: EMPTY,
    ready,
    saving: false,
    saveFailed: false,
    loadFailed: false,
  };
  notifyListeners();
  if (transport) {
    void enqueue(async () => {
      try {
        await readLatest(token);
      } catch (error) {
        if (isCurrent(token)) {
          loadFailed = true;
          console.warn("[entry-color] 读取颜色标记失败", error);
        }
      }
      if (!isCurrent(token)) return;
      ready = true;
      refreshSnapshot();
    });
  }
  return () => {
    if (token !== generation) return;
    generation += 1;
    transport = null;
    saved = { marks: EMPTY, revision: null };
    pending = [];
    ready = false;
    saveFailed = false;
    loadFailed = false;
    chain = Promise.resolve();
    refreshInFlight = null;
    refreshSnapshot();
  };
}

/** 重置内存状态（测试用）：清空标记与订阅快照，不触发任何 RPC。 */
export function resetEntryMarks(): void {
  generation += 1;
  transport = null;
  saved = { marks: EMPTY, revision: null };
  pending = [];
  ready = false;
  saveFailed = false;
  loadFailed = false;
  sequence = 0;
  chain = Promise.resolve();
  refreshInFlight = null;
  snapshot = {
    marks: EMPTY,
    ready: false,
    saving: false,
    saveFailed: false,
    loadFailed: false,
  };
  notifyListeners();
}

/** 重新读取已保存的标记（打开菜单时调用，以合并其他设备或窗口的改动）。 */
export function refreshEntryMarks(): Promise<void> {
  if (!transport) return Promise.resolve();
  if (refreshInFlight) return refreshInFlight;
  const token = generation;
  const task = enqueue(async () => {
    if (!isCurrent(token) || pending.length > 0) return;
    try {
      await readLatest(token);
      if (isCurrent(token)) saveFailed = false;
    } catch (error) {
      if (isCurrent(token)) {
        loadFailed = true;
        console.warn("[entry-color] 刷新颜色标记失败", error);
      }
    }
    if (!isCurrent(token)) return;
    ready = true;
    refreshSnapshot();
  }).finally(() => {
    if (refreshInFlight === task) refreshInFlight = null;
  });
  refreshInFlight = task;
  return task;
}

/** 当前共享状态快照（测试与调试用）：区分读取失败与写入失败。 */
export function getEntryMarksSnapshot(): EntryMarksSnapshot {
  return snapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): EntryMarksSnapshot {
  return snapshot;
}

export function useEntryMarks(): EntryMarksSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function getEntryMarkColor(keys: readonly string[]): EntryMarkColor | undefined {
  return findEntryMarkColor(currentMarks(), keys);
}

/**
 * 订阅单个条目的颜色：直接以「该条目的颜色值」为快照，其他条目变化时返回值不变，
 * `useSyncExternalStore` 不会触发本组件重渲染。
 * `keys` 通常是每次渲染新建的数组，通过序列化后的键签名在 `useMemo` / `useCallback` 中稳定引用，
 * 避免在 render 体内修改 ref 导致并发渲染中断时键列表被污染；
 * 快照返回原始值（字符串或 undefined），按值比较稳定，不会引起无限重渲染。
 */
export function useEntryMarkColor(keys: readonly string[]): EntryMarkColor | undefined {
  const keySignature = JSON.stringify(keys);
  const stableKeys = useMemo(() => JSON.parse(keySignature) as string[], [keySignature]);
  const getColor = useCallback(() => findEntryMarkColor(currentMarks(), stableKeys), [stableKeys]);
  return useSyncExternalStore(subscribe, getColor, getColor);
}

/** 设置或清除条目颜色标记；返回本次写入是否已保存（失败时已回退）。 */
export function setEntryMark(
  keys: readonly string[],
  color: EntryMarkColor | null,
): Promise<boolean> {
  const normalized: string[] = [];
  for (const key of keys) {
    if (key && !normalized.includes(key)) normalized.push(key);
  }
  if (normalized.length === 0) return Promise.resolve(false);
  if (color !== null && !entryMarkColorSchema.safeParse(color).success) {
    return Promise.resolve(false);
  }
  saveFailed = false;
  if (!transport) {
    saved = {
      marks: applyEntryMarkColor(saved.marks, normalized, color),
      revision: saved.revision,
    };
    ready = true;
    refreshSnapshot();
    return Promise.resolve(true);
  }
  const token = generation;
  const op: PendingOp = { id: ++sequence, keys: normalized, color };
  pending = [...pending, op];
  refreshSnapshot();
  return enqueue(() => executeOp(op, token));
}
