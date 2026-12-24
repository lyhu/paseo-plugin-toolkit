import { expect, it, vi } from "vitest";
const storage = vi.hoisted(() => new Map<string, string>());
// 为 true 时按调用时刻取值、延迟回调，模拟 AsyncStorage 读取晚于内存写入到达。
const deferred = vi.hoisted(() => ({ enabled: false, callbacks: [] as Array<() => void> }));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  TurboModuleRegistry: {
    get: () => ({
      multiGet: (
        keys: string[],
        callback: (errors: null, result: Array<[string, string | null]>) => void,
      ) => {
        const result = keys.map((key): [string, string | null] => [key, storage.get(key) ?? null]);
        if (deferred.enabled) deferred.callbacks.push(() => callback(null, result));
        else callback(null, result);
      },
      multiSet: (entries: Array<[string, string]>, callback: (errors: null) => void) => {
        for (const [key, value] of entries) storage.set(key, value);
        callback(null);
      },
    }),
  },
}));
it("restores native preferences after a plugin remount and isolates configuration hosts", async () => {
  let device = await import("./device");
  await device.loadDevicePreferences(["pro.cache", "mini.cache"]);
  device.writeDevicePreference("pro.cache", "cached projects");
  vi.resetModules();
  device = await import("./device");
  await device.loadDevicePreferences(["pro.cache", "mini.cache"]);
  expect(device.readDevicePreference("pro.cache")).toBe("cached projects");
  expect(device.readDevicePreference("mini.cache")).toBeNull();
});

it("原生客户端重启后恢复新版侧栏、排序、折叠和悬停偏好", async () => {
  let nav = await import("./navigation-device");
  nav.writeSidebarTrial("native", true);
  nav.writeHoverCardEnabled("native", false);
  nav.writeNavigationOptions("native", { ...nav.readNavigationOptions("native"), mode: "group" });
  nav.writeNavigationCollapsed("native", "group", new Set(["g"]));
  vi.resetModules();
  nav = await import("./navigation-device");
  await nav.loadNavigationDevice("native");
  expect(nav.readSidebarTrial("native")).toBe(true);
  expect(nav.readHoverCardEnabled("native")).toBe(false);
  expect(nav.readNavigationOptions("native").mode).toBe("group");
  expect(nav.readNavigationCollapsed("native", "group")).toEqual(new Set(["g"]));
});

it("加载期间写入的偏好不会被晚到的原生读取结果覆盖", async () => {
  vi.resetModules();
  const device = await import("./device");
  storage.set("toolkit.project-tree.race.mode", "old");
  deferred.enabled = true;
  const loading = device.loadDevicePreferences(["race.mode"]);
  device.writeDevicePreference("race.mode", "new");
  deferred.enabled = false;
  for (const run of deferred.callbacks.splice(0)) run();
  await loading;
  expect(device.readDevicePreference("race.mode")).toBe("new");
});
