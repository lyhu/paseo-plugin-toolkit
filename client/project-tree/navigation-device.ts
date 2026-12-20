import { readDevicePreference, writeDevicePreference } from "./device";
import type { Mode } from "./navigation";
import type { Filters } from "./navigation-search";

/** 折叠偏好的存储范围：各浏览方式独立保存，工作区折叠状态与浏览方式无关。 */
export type CollapsedScope = Mode | "expanded-pins" | "collapsed-workspaces";

const trialListeners = new Map<string, Set<() => void>>();

export function sidebarTrialKey(configurationHost: string): string {
  return JSON.stringify([configurationHost, "sidebar-v2", "trial"]);
}

export function navigationCollapsedKey(configurationHost: string, mode: CollapsedScope): string {
  return JSON.stringify([configurationHost, "sidebar-v2", "collapsed", mode]);
}

export function readSidebarTrial(configurationHost: string): boolean {
  try {
    return readDevicePreference(sidebarTrialKey(configurationHost)) === "true";
  } catch {
    return false;
  }
}

export function writeSidebarTrial(configurationHost: string, enabled: boolean): void {
  try {
    writeDevicePreference(sidebarTrialKey(configurationHost), enabled ? "true" : "false");
  } catch {
    /* 设备存储不可用时保持内存通知 */
  }
  const listeners = trialListeners.get(configurationHost);
  if (listeners) {
    for (const listener of listeners) listener();
  }
}

export function subscribeSidebarTrial(configurationHost: string, listener: () => void): () => void {
  let set = trialListeners.get(configurationHost);
  if (!set) {
    set = new Set();
    trialListeners.set(configurationHost, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) trialListeners.delete(configurationHost);
  };
}

export function readNavigationCollapsed(
  configurationHost: string,
  mode: CollapsedScope,
): Set<string> {
  try {
    const raw = readDevicePreference(navigationCollapsedKey(configurationHost, mode));
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === "string"));
  } catch {
    return new Set();
  }
}

export function writeNavigationCollapsed(
  configurationHost: string,
  mode: CollapsedScope,
  collapsed: ReadonlySet<string>,
): void {
  try {
    const safeList = [...collapsed].filter((item) => typeof item === "string");
    writeDevicePreference(
      navigationCollapsedKey(configurationHost, mode),
      JSON.stringify(safeList),
    );
  } catch {
    /* 读取/写入失败时保留内存状态 */
  }
}

export interface NavigationMemoryContext {
  mode: Mode;
  filters: Filters;
  scrollAnchorByMode: Partial<Record<Mode, string>>;
}

const sessionContexts = new Map<string, NavigationMemoryContext>();

export function getNavigationMemoryContext(
  configurationHost: string,
): NavigationMemoryContext | undefined {
  return sessionContexts.get(configurationHost);
}

export function setNavigationMemoryContext(
  configurationHost: string,
  context: NavigationMemoryContext,
): void {
  sessionContexts.set(configurationHost, context);
}

export function clearNavigationMemoryContext(configurationHost?: string): void {
  if (configurationHost) sessionContexts.delete(configurationHost);
  else sessionContexts.clear();
}
