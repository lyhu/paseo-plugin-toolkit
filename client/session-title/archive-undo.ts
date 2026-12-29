import { useSyncExternalStore } from "react";

/** 「撤销归档」入口的显示时长。 */
export const SESSION_ARCHIVE_UNDO_MS = 8000;

export interface SessionArchiveUndo {
  hostId: string;
  workspaceId: string;
  agentId: string;
  title: string | null;
  /** 取消归档并刷新目录；失败时抛错。 */
  undo(): Promise<void>;
}

export interface SessionArchiveUndoState {
  undo: (SessionArchiveUndo & { pending: boolean; error: string | null }) | null;
}

let state: SessionArchiveUndoState = { undo: null };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function update(next: SessionArchiveUndoState) {
  state = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => state;

function sameEntry(left: SessionArchiveUndo | null, right: SessionArchiveUndo): boolean {
  return (
    left !== null &&
    left.hostId === right.hostId &&
    left.workspaceId === right.workspaceId &&
    left.agentId === right.agentId
  );
}

function clearTimer() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

function scheduleDismiss(entry: SessionArchiveUndo) {
  clearTimer();
  timer = setTimeout(() => {
    timer = null;
    if (sameEntry(state.undo, entry) && !state.undo?.pending) update({ undo: null });
  }, SESSION_ARCHIVE_UNDO_MS);
}

export function readSessionArchiveUndo(): SessionArchiveUndoState {
  return state;
}

/** 归档完成后调用：在会话列表顶部显示几秒「撤销归档」。 */
export function showSessionArchiveUndo(entry: SessionArchiveUndo) {
  update({ undo: { ...entry, pending: false, error: null } });
  scheduleDismiss(entry);
}

export function dismissSessionArchiveUndo() {
  clearTimer();
  update({ undo: null });
}

/**
 * 执行撤销：进行中不会自动消失；成功后移除入口，失败时保留入口并显示原因。
 * 返回是否撤销成功，便于调用方决定是否刷新列表。
 */
export async function runSessionArchiveUndo(
  errorText: (error: unknown) => string,
): Promise<boolean> {
  const entry = state.undo;
  if (!entry || entry.pending) return false;
  clearTimer();
  update({ undo: { ...entry, pending: true, error: null } });
  try {
    await entry.undo();
    if (sameEntry(state.undo, entry)) update({ undo: null });
    return true;
  } catch (error) {
    if (!sameEntry(state.undo, entry)) return false;
    update({ undo: { ...entry, pending: false, error: errorText(error) } });
    scheduleDismiss(entry);
    return false;
  }
}

export function useSessionArchiveUndo(): SessionArchiveUndoState {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
