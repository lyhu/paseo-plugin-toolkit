import { useSyncExternalStore } from "react";
import { AppState, NativeModules, Platform, TurboModuleRegistry } from "react-native";
import { isPageHidden, scheduleVisiblePoll } from "../web/visibility";
import { readWebStorage } from "../web";

// 统一读取并订阅 Paseo 的 `@paseo:app-settings` 宿主偏好：
// web/desktop 读 localStorage（监听 storage 事件 + 隐藏挂起的低频轮询兜底），
// 移动端读 AsyncStorage（带超时保护），通过引用计数 + useSyncExternalStore 共享一份快照。

const APP_SETTINGS_KEY = "@paseo:app-settings";
const POLL_MS = 10_000;
const NATIVE_READ_TIMEOUT_MS = 1_000;
const native = Platform.OS !== "web";

type AsyncStorageModule = {
  multiGet(
    keys: string[],
    callback: (errors: unknown, result: [string, string | null][] | null) => void,
  ): void;
};

function readNativeSettings(): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(null);
    }, NATIVE_READ_TIMEOUT_MS);
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(value);
    };
    try {
      const storage =
        (TurboModuleRegistry.get("RNCAsyncStorage") as AsyncStorageModule | null) ??
        (NativeModules.RNCAsyncStorage as AsyncStorageModule | undefined);
      if (!storage?.multiGet) finish(null);
      else
        storage.multiGet([APP_SETTINGS_KEY], (_errors, result) => finish(result?.[0]?.[1] ?? null));
    } catch {
      finish(null);
    }
  });
}

function readRawHostSettings(): Promise<string | null> {
  if (!native) return Promise.resolve(readWebStorage(APP_SETTINGS_KEY));
  return readNativeSettings();
}

let snapshot: string | null = native ? null : readWebStorage(APP_SETTINGS_KEY);
const listeners = new Set<() => void>();
let cancelPoll: (() => void) | null = null;
let watching = false;
let appStateSub: { remove(): void } | null = null;
let stopStorageListener: (() => void) | null = null;
let inFlight = false;

function emit() {
  for (const listener of listeners) listener();
}

function refresh() {
  if (inFlight) return;
  inFlight = true;
  void readRawHostSettings()
    .then((next) => {
      if (next === snapshot) return;
      snapshot = next;
      emit();
    })
    .finally(() => {
      inFlight = false;
    });
}

function startWatching() {
  if (watching) return;
  watching = true;
  refresh();
  if (!native) {
    const tick = () => {
      if (!watching) return;
      if (!isPageHidden()) refresh();
      cancelPoll = scheduleVisiblePoll(tick, POLL_MS);
    };
    cancelPoll = scheduleVisiblePoll(tick, POLL_MS);
    const win = (
      globalThis as {
        window?: {
          addEventListener?(
            type: "storage",
            listener: (event: { key?: string | null }) => void,
          ): void;
          removeEventListener?(
            type: "storage",
            listener: (event: { key?: string | null }) => void,
          ): void;
        };
      }
    ).window;
    if (typeof win?.addEventListener === "function") {
      const onStorage = (event: { key?: string | null }) => {
        if (event.key === null || event.key === APP_SETTINGS_KEY) refresh();
      };
      win.addEventListener("storage", onStorage);
      stopStorageListener = () => win.removeEventListener?.("storage", onStorage);
    }
  }
  appStateSub = AppState.addEventListener("change", (state) => {
    if (state === "active") refresh();
  });
}

function stopWatching() {
  watching = false;
  cancelPoll?.();
  cancelPoll = null;
  stopStorageListener?.();
  stopStorageListener = null;
  if (appStateSub) {
    appStateSub.remove();
    appStateSub = null;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1) startWatching();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopWatching();
  };
}

export function getHostSettingsSnapshot(): string | null {
  return snapshot;
}

/** 订阅宿主 `@paseo:app-settings` 原始 JSON 字符串，多实例共享单一轮询。 */
export function useHostSettingsRaw(): string | null {
  return useSyncExternalStore(subscribe, getHostSettingsSnapshot, getHostSettingsSnapshot);
}

/** 读取 Paseo 的正文宽度预设，兼容早期保留的自定义数值。 */
export function readHostContentWidth(raw: string | null, defaultWidth: number): number | undefined {
  if (!raw) return defaultWidth;
  try {
    const settings = JSON.parse(raw);
    const width = settings?.contentWidth ?? settings?.contentMaxWidth;
    if (width === "full") return undefined;
    if (width === "wide") return 1200;
    const numeric = typeof width === "string" && width.trim() ? Number(width) : width;
    if (typeof numeric === "number" && Number.isFinite(numeric))
      return Math.min(4000, Math.max(600, Math.floor(numeric)));
  } catch {
    // 宿主偏好不可读时使用默认宽度。
  }
  return defaultWidth;
}
