import { useSyncExternalStore } from "react";
import type { Selection } from "./BotSidebar";

const hosts = new Map<string, { count: number; selection: Selection | null }>();
const listeners = new Set<() => void>();
function notify() {
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function attachBotSidebar(host: string) {
  const state = hosts.get(host);
  hosts.set(host, { count: (state?.count ?? 0) + 1, selection: state?.selection ?? null });
  notify();
  return () => {
    const current = hosts.get(host);
    if (!current || current.count === 1) hosts.delete(host);
    else hosts.set(host, { ...current, count: current.count - 1 });
    notify();
  };
}

export function useBotSidebar(host: string) {
  return useSyncExternalStore(subscribe, () => hosts.get(host));
}

export function selectSidebarChat(host: string, selection: Selection) {
  const state = hosts.get(host);
  if (!state) return;
  hosts.set(host, { ...state, selection });
  notify();
}
