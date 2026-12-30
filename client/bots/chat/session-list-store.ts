import { useSyncExternalStore } from "react";

/** 「撤销归档」入口的显示时长。 */
export const ARCHIVE_UNDO_MS = 8000;
const MIN_WIDTH = 260;
const MAX_WIDTH = 560;

export interface ArchiveUndo {
  hostKey: string;
  botId: string;
  chatId: string;
  title: string | null;
  /** 取消归档并恢复归档前的置顶等状态；失败时抛错。 */
  undo(): Promise<void>;
}

export interface SessionListState {
  open: boolean;
  width: number;
  undo: (ArchiveUndo & { pending: boolean; error: string | null }) | null;
}

/**
 * 机器人对话页右侧「会话列表」的界面状态。切换会话时聊天窗格会重新挂载，
 * 放在模块级保存：打开某个会话后列表保持展开，归档后的撤销入口也不会丢失。
 */
let state: SessionListState = { open: false, width: 380, undo: null };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

function update(next: Partial<SessionListState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => state;

function clearTimer() {
  if (timer !== null) clearTimeout(timer);
  timer = null;
}
function scheduleDismiss(entry: ArchiveUndo) {
  clearTimer();
  timer = setTimeout(() => {
    timer = null;
    if (state.undo?.chatId === entry.chatId && !state.undo.pending) update({ undo: null });
  }, ARCHIVE_UNDO_MS);
}

export function readSessionList(): SessionListState {
  return state;
}

export function setSessionListOpen(open: boolean) {
  update({ open });
}

export function setSessionListWidth(width: number) {
  update({ width: Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width))) });
}

/** 归档完成后调用：展开会话列表，并在顶部显示几秒「撤销归档」。 */
export function showArchiveUndo(entry: ArchiveUndo) {
  update({ open: true, undo: { ...entry, pending: false, error: null } });
  scheduleDismiss(entry);
}

export function dismissArchiveUndo() {
  clearTimer();
  update({ undo: null });
}

/** 停用或卸载 Bots 时清理撤销归档定时器并复位列表状态。 */
export function resetSessionListStore() {
  clearTimer();
  update({ open: false, undo: null });
}

/** 执行撤销：进行中不会自动消失；成功后移除入口，失败时保留入口并显示原因。 */
export async function runArchiveUndo(errorText: (error: unknown) => string) {
  const entry = state.undo;
  if (!entry || entry.pending) return;
  clearTimer();
  update({ undo: { ...entry, pending: true, error: null } });
  try {
    await entry.undo();
    if (state.undo?.chatId === entry.chatId) update({ undo: null });
  } catch (error) {
    if (state.undo?.chatId !== entry.chatId) return;
    update({ undo: { ...entry, pending: false, error: errorText(error) } });
    scheduleDismiss(entry);
  }
}

export function useSessionList(): SessionListState {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
