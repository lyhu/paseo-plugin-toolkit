import { Platform, TurboModuleRegistry, type TurboModule } from "react-native";
import { readWebStorage, writeWebStorage } from "../platform/web/dom";

interface NativeStorage extends TurboModule {
  multiGet(
    keys: string[],
    callback: (errors?: unknown[] | null, result?: Array<[string, string | null]>) => void,
  ): void;
  multiSet(values: Array<[string, string]>, callback: (errors?: unknown[] | null) => void): void;
}
/** Web 端设备级项目树偏好在 localStorage 中的键前缀。 */
const WEB_KEY_PREFIX = "toolkit.project-tree.";
/** 读取 Web 端设备偏好；存储不可用（隐私模式等）时返回 null。 */
const readWeb = (key: string) => readWebStorage(`${WEB_KEY_PREFIX}${key}`);
/** 写入 Web 端设备偏好；存储不可用时忽略。 */
const writeWeb = (key: string, value: string) => writeWebStorage(`${WEB_KEY_PREFIX}${key}`, value);
const values = new Map<string, string>();
// 本次运行中已写入的键：内存值即最新值，晚到的原生加载结果不得覆盖。
const written = new Set<string>();
// Paseo 0.12 links AsyncStorage 2.2. Use its native bridge through the host-owned RN runtime;
// the neutral plugin bundle must not resolve AsyncStorage's browser entry on a phone.
function nativeStorage() {
  return (
    TurboModuleRegistry.get<NativeStorage>("RNC_AsyncSQLiteDBStorage") ??
    TurboModuleRegistry.get<NativeStorage>("RNCAsyncStorage")
  );
}
const storageKey = (key: string) => `toolkit.project-tree.${key}`;
export function readDevicePreference(key: string) {
  if (Platform.OS === "web") return readWeb(key);
  const value = values.get(key) ?? null;
  // Catalog already owns the parsed data; do not also retain its serialized copy.
  if (key.endsWith(".cache")) values.delete(key);
  return value;
}
export async function loadDevicePreferences(keys: string[]) {
  if (Platform.OS === "web") return;
  const storage = nativeStorage();
  if (!storage)
    throw new Error(
      "Device storage is unavailable. Update Paseo before enabling the project tree.",
    );
  await new Promise<void>((resolve, reject) =>
    storage.multiGet(keys.map(storageKey), (errors, result) => {
      if (errors?.length) {
        reject(new Error("Could not load project tree device preferences."));
        return;
      }
      for (const [storedKey, value] of result ?? []) {
        const key = storedKey.slice("toolkit.project-tree.".length);
        if (value !== null && !written.has(key)) values.set(key, value);
      }
      resolve();
    }),
  );
}
export function writeDevicePreference(key: string, value: string) {
  if (Platform.OS === "web") {
    writeWeb(key, value);
    return;
  }
  if (key.endsWith(".cache")) values.delete(key);
  else {
    values.set(key, value);
    written.add(key);
  }
  nativeStorage()?.multiSet([[storageKey(key), value]], (errors) => {
    if (errors?.length) console.warn("[Toolkit project tree] Could not save device preferences.");
  });
}
