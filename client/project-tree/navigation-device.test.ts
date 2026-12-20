import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearNavigationMemoryContext,
  getNavigationMemoryContext,
  navigationOptionsKey,
  readNavigationCollapsed,
  readNavigationOptions,
  readSidebarTrial,
  setNavigationMemoryContext,
  subscribeSidebarTrial,
  writeNavigationCollapsed,
  writeNavigationOptions,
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
});
