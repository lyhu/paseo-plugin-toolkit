import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearNavigationMemoryContext,
  getNavigationMemoryContext,
  navigationOptionsKey,
  readNavigationCollapsed,
  readNavigationOptions,
  readHoverCardEnabled,
  readLiveStripEnabled,
  readSidebarTrial,
  resetNavigationDevicePreferences,
  setNavigationMemoryContext,
  subscribeNavigationDevice,
  subscribeSidebarTrial,
  writeLiveStripEnabled,
  writeNavigationCollapsed,
  writeNavigationOptions,
  writeHoverCardEnabled,
  writeSidebarTrial,
} from "./navigation-device";
import { clearFilters } from "./navigation-search";

const store = new Map<string, string>();

vi.mock("./device", () => ({
  readDevicePreference: (key: string) => store.get(key) ?? null,
  writeDevicePreference: (key: string, value: string) => {
    store.set(key, value);
  },
}));

describe("navigation device preferences", () => {
  beforeEach(() => {
    store.clear();
    clearNavigationMemoryContext();
  });

  it("defaults sidebar trial to false and scopes trial flag per configuration host", () => {
    expect(readSidebarTrial("host-a")).toBe(false);
    const spyA = vi.fn();
    const spyB = vi.fn();
    const offA = subscribeSidebarTrial("host-a", spyA);
    const offB = subscribeSidebarTrial("host-b", spyB);

    writeSidebarTrial("host-a", true);
    expect(readSidebarTrial("host-a")).toBe(true);
    expect(readSidebarTrial("host-b")).toBe(false);
    expect(spyA).toHaveBeenCalledTimes(1);
    expect(spyB).not.toHaveBeenCalled();

    offA();
    offB();
    writeSidebarTrial("host-a", false);
    expect(readSidebarTrial("host-a")).toBe(false);
    expect(spyA).toHaveBeenCalledTimes(1);
  });

  it("persists collapsed keys per host and mode without touching legacy keys", () => {
    store.set("host-a.navigationView", "workbench");
    store.set("host-a.collapsed", JSON.stringify(["legacy-key"]));

    writeNavigationCollapsed("host-a", "project", new Set(["b1", "b2"]));
    writeNavigationCollapsed("host-a", "host", new Set(["h1"]));

    expect([...readNavigationCollapsed("host-a", "project")]).toEqual(["b1", "b2"]);
    expect([...readNavigationCollapsed("host-a", "host")]).toEqual(["h1"]);
    expect([...readNavigationCollapsed("host-b", "project")]).toEqual([]);
    expect(store.get("host-a.navigationView")).toBe("workbench");
    expect(store.get("host-a.collapsed")).toBe(JSON.stringify(["legacy-key"]));
  });

  it("keeps memory context across collapse/reopen and clears on host switch or disable", () => {
    const ctx = {
      mode: "host" as const,
      filters: { ...clearFilters(), text: "tom" },
      scrollAnchorByMode: { host: "anchor-1" },
    };
    setNavigationMemoryContext("host-a", ctx);
    expect(getNavigationMemoryContext("host-a")).toEqual(ctx);
    clearNavigationMemoryContext("host-a");
    expect(getNavigationMemoryContext("host-a")).toBeUndefined();
  });
  it("按设备保存排序与视图选项，无效字段回退默认值", () => {
    expect(readNavigationOptions("host-a")).toEqual({
      mode: "project",
      workspaceSort: "recent-desc",
      sessionSort: "recent-desc",
      includeArchived: false,
    });
    writeNavigationOptions("host-a", {
      mode: "host",
      workspaceSort: "name-asc",
      sessionSort: "recent-asc",
      includeArchived: true,
    });
    expect(readNavigationOptions("host-a")).toMatchObject({ mode: "host", includeArchived: true });
    expect(readNavigationOptions("host-b").mode).toBe("project");
    store.set(
      navigationOptionsKey("host-a"),
      JSON.stringify({ mode: "x", sessionSort: "name-desc" }),
    );
    expect(readNavigationOptions("host-a")).toMatchObject({
      mode: "project",
      workspaceSort: "recent-desc",
      sessionSort: "name-desc",
    });
    store.set(navigationOptionsKey("host-a"), "{broken");
    expect(readNavigationOptions("host-a").mode).toBe("project");
  });

  it("常规视图修改通知同一 Host 的摘要", () => {
    const notify = vi.fn();
    const off = subscribeNavigationDevice("a", notify);
    writeNavigationOptions("b", readNavigationOptions("b"));
    expect(notify).not.toHaveBeenCalled();
    writeNavigationOptions("a", { ...readNavigationOptions("a"), mode: "group" });
    expect(notify).toHaveBeenCalledWith("options");
    off();
  });
  it("悬停摘要卡片默认开启，按配置 Host 保存并通知订阅者", () => {
    expect(readHoverCardEnabled("host-a")).toBe(true);
    const spy = vi.fn();
    const off = subscribeNavigationDevice("host-a", spy);
    writeHoverCardEnabled("host-a", false);
    expect(readHoverCardEnabled("host-a")).toBe(false);
    expect(readHoverCardEnabled("host-b")).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    off();
    writeHoverCardEnabled("host-a", true);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("实时状态条默认隐藏，按配置 Host 保存开关状态并通知订阅者", () => {
    expect(readLiveStripEnabled("host-a")).toBe(false);
    const spy = vi.fn();
    const off = subscribeNavigationDevice("host-a", spy);
    writeLiveStripEnabled("host-a", true);
    expect(readLiveStripEnabled("host-a")).toBe(true);
    expect(readLiveStripEnabled("host-b")).toBe(false);
    expect(spy).toHaveBeenCalledWith("live-strip");
    writeLiveStripEnabled("host-a", false);
    expect(readLiveStripEnabled("host-a")).toBe(false);
    expect(spy).toHaveBeenCalledTimes(2);
    off();
  });

  it("恢复导航默认：重置选项与折叠、清空记忆上下文，不影响新版侧栏开关与悬停卡片", () => {
    writeSidebarTrial("host-a", true);
    writeHoverCardEnabled("host-a", false);
    writeLiveStripEnabled("host-a", true);
    writeNavigationOptions("host-a", {
      mode: "group",
      workspaceSort: "name-asc",
      sessionSort: "name-desc",
      includeArchived: true,
    });
    writeNavigationCollapsed("host-a", "group", new Set(["g1"]));
    writeNavigationCollapsed("host-a", "collapsed-workspaces", new Set(["w1"]));
    writeNavigationCollapsed("host-a", "collapsed-projects", new Set(["p1"]));
    setNavigationMemoryContext("host-a", {
      mode: "group",
      filters: clearFilters(),
      scrollAnchorByMode: {},
    });
    const spy = vi.fn();
    const off = subscribeNavigationDevice("host-a", spy);

    resetNavigationDevicePreferences("host-a");

    expect(readNavigationOptions("host-a")).toEqual({
      mode: "project",
      workspaceSort: "recent-desc",
      sessionSort: "recent-desc",
      includeArchived: false,
    });
    expect([...readNavigationCollapsed("host-a", "group")]).toEqual([]);
    expect([...readNavigationCollapsed("host-a", "collapsed-workspaces")]).toEqual([]);
    expect([...readNavigationCollapsed("host-a", "collapsed-projects")]).toEqual([]);
    expect(getNavigationMemoryContext("host-a")).toBeUndefined();
    expect(readSidebarTrial("host-a")).toBe(true);
    expect(readHoverCardEnabled("host-a")).toBe(false);
    expect(readLiveStripEnabled("host-a")).toBe(false);
    expect(spy).toHaveBeenCalledOnce();
    off();
  });
});
