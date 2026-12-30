import { loadDevicePreferences, readDevicePreference, writeDevicePreference } from "./device";
import type { Mode } from "./navigation";
import type { Filters } from "./navigation-search";
import {
  defaultNavigationOptions,
  SORT_KEYS,
  type NavigationOptions,
  type SortKey,
} from "./navigation-sort";

/** 折叠偏好的存储范围：各浏览方式独立保存，项目行与工作区折叠状态与浏览方式无关。 */
export type CollapsedScope = Mode | "collapsed-workspaces" | "collapsed-projects";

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

export function navigationOptionsKey(configurationHost: string): string {
  return JSON.stringify([configurationHost, "sidebar-v2", "options"]);
}

const MODES = new Set<Mode>(["project", "host", "name", "group"]);

/** 读取本设备的排序与视图选项；字段缺失或无效时回退默认值。 */
export function readNavigationOptions(configurationHost: string): NavigationOptions {
  const fallback = defaultNavigationOptions();
  try {
    const raw = readDevicePreference(navigationOptionsKey(configurationHost));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Record<keyof NavigationOptions, unknown>>;
    const sort = (value: unknown, base: SortKey) =>
      SORT_KEYS.includes(value as SortKey) ? (value as SortKey) : base;
    return {
      mode: MODES.has(parsed.mode as Mode) ? (parsed.mode as Mode) : fallback.mode,
      workspaceSort: sort(parsed.workspaceSort, fallback.workspaceSort),
      sessionSort: sort(parsed.sessionSort, fallback.sessionSort),
      includeArchived:
        typeof parsed.includeArchived === "boolean"
          ? parsed.includeArchived
          : fallback.includeArchived,
    };
  } catch {
    return fallback;
  }
}

function persistOptions(configurationHost: string, options: NavigationOptions): void {
  try {
    writeDevicePreference(navigationOptionsKey(configurationHost), JSON.stringify(options));
  } catch {
    /* 设备存储不可用时保留内存状态 */
  }
}

export function writeNavigationOptions(host: string, options: NavigationOptions) {
  persistOptions(host, options);
  notifyDevice(host, "options");
}

export interface NavigationMemoryContext {
  mode: Mode;
  filters: Filters;
  scrollAnchorByMode: Partial<Record<Mode, string>>;
}

const MAX_SESSION_CONTEXTS = 64;
const sessionContexts = new Map<string, NavigationMemoryContext>();

export function getNavigationMemoryContext(
  configurationHost: string,
): NavigationMemoryContext | undefined {
  const hit = sessionContexts.get(configurationHost);
  if (hit) {
    sessionContexts.delete(configurationHost);
    sessionContexts.set(configurationHost, hit);
  }
  return hit;
}

export function setNavigationMemoryContext(
  configurationHost: string,
  context: NavigationMemoryContext,
): void {
  sessionContexts.delete(configurationHost);
  sessionContexts.set(configurationHost, context);
  while (sessionContexts.size > MAX_SESSION_CONTEXTS) {
    const oldest = sessionContexts.keys().next().value;
    if (oldest === undefined) break;
    sessionContexts.delete(oldest);
  }
}

export function clearNavigationMemoryContext(configurationHost?: string): void {
  if (configurationHost) sessionContexts.delete(configurationHost);
  else sessionContexts.clear();
}

// ---------------------------------------------------------------- 本设备侧栏偏好（设置页）

type DeviceListener = (
  change: "options" | "hover" | "live-strip" | "activity-sync" | "reset" | "loaded",
) => void;
const deviceListeners = new Map<string, Set<DeviceListener>>();

function notifyDevice(configurationHost: string, change: Parameters<DeviceListener>[0]): void {
  const listeners = deviceListeners.get(configurationHost);
  if (!listeners) return;
  for (const listener of listeners) listener(change);
}

/** 订阅本设备侧栏偏好（悬停摘要卡片、导航偏好重置）的变化。 */
export function subscribeNavigationDevice(
  configurationHost: string,
  listener: DeviceListener,
): () => void {
  let set = deviceListeners.get(configurationHost);
  if (!set) {
    set = new Set();
    deviceListeners.set(configurationHost, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) deviceListeners.delete(configurationHost);
  };
}

export function hoverCardKey(configurationHost: string): string {
  return JSON.stringify([configurationHost, "sidebar-v2", "hover-card"]);
}

/** 侧栏悬停摘要卡片是否开启；默认开启，只有显式保存为关闭时才停用。 */
export function readHoverCardEnabled(configurationHost: string): boolean {
  try {
    return readDevicePreference(hoverCardKey(configurationHost)) !== "false";
  } catch {
    return true;
  }
}

export function writeHoverCardEnabled(configurationHost: string, enabled: boolean): void {
  try {
    writeDevicePreference(hoverCardKey(configurationHost), enabled ? "true" : "false");
  } catch {
    /* 设备存储不可用时保持内存通知 */
  }
  notifyDevice(configurationHost, "hover");
}

export function liveStripKey(configurationHost: string): string {
  return JSON.stringify([configurationHost, "sidebar-v2", "live-strip"]);
}

export function activitySyncKey(configurationHost: string): string {
  return JSON.stringify([configurationHost, "sidebar-v2", "activity-sync"]);
}

/** 切换活动页签时是否同步右侧工作区；默认开启，只有显式保存为关闭时才停用。 */
export function readActivitySyncEnabled(configurationHost: string): boolean {
  try {
    return readDevicePreference(activitySyncKey(configurationHost)) !== "false";
  } catch {
    return true;
  }
}

export function writeActivitySyncEnabled(configurationHost: string, enabled: boolean): void {
  try {
    writeDevicePreference(activitySyncKey(configurationHost), enabled ? "true" : "false");
  } catch {
    /* 设备存储不可用时保持内存通知 */
  }
  notifyDevice(configurationHost, "activity-sync");
}

export function activitySyncHintKey(configurationHost: string): string {
  return JSON.stringify([configurationHost, "sidebar-v2", "activity-sync-hint"]);
}

/** 首次联动提示只显示一次；返回本次是否应显示。 */
export function takeActivitySyncHint(configurationHost: string): boolean {
  try {
    if (readDevicePreference(activitySyncHintKey(configurationHost)) === "shown") return false;
    writeDevicePreference(activitySyncHintKey(configurationHost), "shown");
    return true;
  } catch {
    return false;
  }
}

/** 实时状态条默认隐藏，只有显式开启时才显示，避免已读后树区域反复跳动。 */
export function readLiveStripEnabled(configurationHost: string): boolean {
  try {
    return readDevicePreference(liveStripKey(configurationHost)) === "true";
  } catch {
    return false;
  }
}

export function writeLiveStripEnabled(configurationHost: string, enabled: boolean): void {
  try {
    writeDevicePreference(liveStripKey(configurationHost), enabled ? "true" : "false");
  } catch {
    /* 设备存储不可用时保持内存状态 */
  }
  notifyDevice(configurationHost, "live-strip");
}

const COLLAPSED_SCOPES: readonly CollapsedScope[] = [
  "project",
  "host",
  "name",
  "group",
  "collapsed-workspaces",
  "collapsed-projects",
];

/** 把本设备的浏览方式、排序、含归档选项与全部折叠状态恢复为默认值。 */
export function resetNavigationDevicePreferences(configurationHost: string): void {
  persistOptions(configurationHost, defaultNavigationOptions());
  for (const scope of COLLAPSED_SCOPES) {
    writeNavigationCollapsed(configurationHost, scope, new Set());
  }
  try {
    writeDevicePreference(liveStripKey(configurationHost), "false");
  } catch {
    /* 设备存储不可用时保持内存状态 */
  }
  clearNavigationMemoryContext(configurationHost);
  notifyDevice(configurationHost, "reset");
}

// 原生设备的同步读取依赖内存缓存；设置页和侧栏共享同一次初始化。
const loading = new Map<string, Promise<void>>();
export function loadNavigationDevice(host: string) {
  const existing = loading.get(host);
  if (existing) return existing;
  const task = loadDevicePreferences([
    sidebarTrialKey(host),
    hoverCardKey(host),
    liveStripKey(host),
    activitySyncKey(host),
    activitySyncHintKey(host),
    navigationOptionsKey(host),
    ...COLLAPSED_SCOPES.map((scope) => navigationCollapsedKey(host, scope)),
  ])
    .then(() => {
      for (const listener of trialListeners.get(host) ?? []) listener();
      notifyDevice(host, "loaded");
    })
    .catch(() => {
      loading.delete(host);
    });
  loading.set(host, task);
  return task;
}
