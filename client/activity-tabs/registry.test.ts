// @vitest-environment jsdom

import { memo } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { subscribeActivityTabs } from "./registry";
import { registerActivityTab, type ActivityContribution, type ActivityTabOptions } from "./sdk";

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));

const Component = () => null;
const tab: ActivityTabOptions = {
  id: "dashboard",
  title: "仪表盘",
  icon: "LayoutDashboard",
  Component,
};
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function listenToCollect(provide: (add: (item: unknown) => void) => void) {
  const handler = (event: Event) =>
    provide((event as CustomEvent<{ add: (item: unknown) => void }>).detail.add);
  window.addEventListener("paseo-activities:collect", handler);
  const stop = () => window.removeEventListener("paseo-activities:collect", handler);
  cleanups.push(stop);
  return stop;
}

function observe(onActivate = vi.fn<(id: string) => boolean>(() => true)) {
  const snapshots: ActivityContribution[][] = [];
  const stop = subscribeActivityTabs((items) => snapshots.push(items), onActivate);
  cleanups.push(stop);
  return { snapshots, current: () => snapshots.at(-1), stop, onActivate };
}

function notify() {
  window.dispatchEvent(new CustomEvent("paseo-activities:changed"));
}

it("兼容旧收集协议，更新展示信息时保留组件，注销后可用原标识重建", () => {
  const legacy = { id: "old-panel", label: "旧面板", icon: "Inbox", Component };
  listenToCollect((add) => add(legacy));
  const { snapshots, current } = observe();
  expect(current()).toEqual([legacy]);

  const first = registerActivityTab("monitor", { ...tab, legacyId: legacy.id });
  const second = registerActivityTab("database", tab);
  cleanups.push(first.dispose, second.dispose);
  const view = current()?.[1]?.Component;
  expect(first.id).toBe("monitor.dashboard");
  expect(current()).toEqual([
    legacy,
    expect.objectContaining({
      id: first.id,
      label: tab.title,
      Component: view,
      version: 1,
      legacyId: legacy.id,
    }),
    expect.objectContaining({
      id: second.id,
      label: tab.title,
      Component: expect.any(Function),
      version: 1,
    }),
  ]);

  const oldCollectorItems: unknown[] = [];
  window.dispatchEvent(
    new CustomEvent("paseo-activities:collect", {
      detail: {
        add: (item: ActivityContribution) => {
          if (typeof item.Component === "function") oldCollectorItems.push(item);
        },
      },
    }),
  );
  expect(oldCollectorItems).toEqual(current());

  const run = vi.fn(async () => {});
  first.update({
    title: "状态",
    icon: "Activity",
    tooltip: "查看状态",
    badge: { count: 101, tone: "warning" },
    menu: [{ id: "refresh", title: "刷新", run }],
  });
  expect(current()?.[1]).toMatchObject({
    label: "状态",
    icon: "Activity",
    tooltip: "查看状态",
    Component: view,
    badge: { count: 101, tone: "warning" },
    menu: [{ id: "refresh", title: "刷新", run }],
  });
  first.update({ badge: undefined, tooltip: undefined, menu: undefined });
  expect(current()?.[1]).toMatchObject({
    label: "状态",
    Component: view,
    badge: undefined,
    tooltip: undefined,
    menu: undefined,
  });
  expect(() => first.update({ title: "" })).toThrow(TypeError);
  first.update({ title: "状态" });
  expect(snapshots).toHaveLength(5);

  first.dispose();
  expect(current()?.map(({ id }) => id)).toEqual([legacy.id, second.id]);
  first.update({ title: "过时" });
  first.dispose();
  expect(snapshots).toHaveLength(6);
  const replacement = registerActivityTab("monitor", tab);
  cleanups.push(replacement.dispose);
  expect(replacement.id).toBe(first.id);
  expect(current()?.at(-1)).toMatchObject({ id: first.id, label: tab.title });
});

it("跨 SDK 副本同名注册依次接替，候补不能激活其他实例，支持 React memo", async () => {
  const { current } = observe();
  const first = registerActivityTab("monitor", { ...tab, Component: memo(Component) });
  cleanups.push(first.dispose);
  const view = current()?.[0]?.Component;
  expect(typeof view).toBe("function");

  vi.resetModules();
  const copy = await import("./sdk");
  expect(copy.registerActivityTab).not.toBe(registerActivityTab);
  const standby = copy.registerActivityTab("monitor", { ...tab, title: "备用" });
  cleanups.push(standby.dispose);
  expect(current()).toHaveLength(1);
  expect(standby.activate()).toBe(false);
  expect(first.activate()).toBe(true);
  expect(() => copy.registerActivityTab("monitor.bad", tab)).toThrow(TypeError);
  expect(() => copy.registerActivityTab("monitor", { ...tab, id: "bad.tab" })).toThrow(TypeError);
  expect(() =>
    copy.registerActivityTab("monitor", { ...tab, id: "bad", Component: {} as never }),
  ).toThrow(TypeError);

  first.update({ badge: { tone: "success" } });
  expect(current()?.[0]).toMatchObject({ Component: view, badge: { tone: "success" } });
  first.dispose();
  expect(standby.activate()).toBe(true);
  expect(current()?.[0]?.label).toBe("备用");
  expect(current()?.[0]?.id).toBe(first.id);
});

it("跳过未知版本、内置冲突、格式错误及重复项，忽略过期的收集回调", () => {
  const legacy = { id: "legacy-tab", label: "旧面板", icon: "Inbox", Component };
  const valid = { ...legacy, id: "monitor.dashboard", label: "状态", version: 1 };
  const run = vi.fn();
  let addLate: ((item: unknown) => void) | undefined;
  listenToCollect((add) => {
    addLate = add;
    add(undefined);
    add({ ...legacy, id: "projects" });
    add({ ...legacy, id: "bots" });
    add({ ...legacy, Component: null });
    add({ ...valid, version: 2 });
    add({ ...valid, id: "without-namespace" });
    add({
      ...valid,
      get id() {
        throw new Error("不可读取");
      },
    });
    add(legacy);
    add({ ...legacy, label: "重复旧面板" });
    add({
      ...valid,
      legacyId: "projects",
      tooltip: {},
      badge: { count: -3 },
      menu: [
        null,
        { id: "refresh", title: "无回调" },
        { id: "refresh", title: "刷新", run },
        { id: "refresh", title: "重复回调", run },
      ],
    });
    add({ ...valid, label: "重复面板" });
  });

  const { current } = observe();
  addLate?.({ ...legacy, id: "late-tab" });
  expect(current()).toEqual([
    legacy,
    {
      ...valid,
      legacyId: undefined,
      tooltip: undefined,
      badge: undefined,
      menu: [{ id: "refresh", title: "刷新", run }],
    },
  ]);
});

it("收集期间的重入丢弃旧快照，注销的条目不会复现", () => {
  const first = registerActivityTab("monitor", tab);
  cleanups.push(first.dispose);
  const stop = listenToCollect(() => {
    stop();
    first.dispose();
  });
  const { snapshots } = observe();
  expect(snapshots).toEqual([[]]);
});

it("限制收集期间反复通知变更造成的重收次数", () => {
  vi.useFakeTimers();
  try {
    const repeatedChange = vi.fn(notify);
    listenToCollect(repeatedChange);
    observe();
    expect(repeatedChange).toHaveBeenCalledTimes(2);
    vi.runAllTimers();
    expect(repeatedChange).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("激活只匹配当前 v1 页签，并通过事件回传处理结果", () => {
  listenToCollect((add) => add({ id: "legacy.tab", label: "旧面板", icon: "Inbox", Component }));
  const onActivate = vi.fn<(id: string) => boolean>(() => true);
  const registration = registerActivityTab("monitor", tab);
  cleanups.push(registration.dispose);
  expect(registration.activate()).toBe(false);
  const { stop } = observe(onActivate);
  const request = (id: string, version: number) =>
    !window.dispatchEvent(
      new CustomEvent("paseo-activities:activate", { detail: { id, version }, cancelable: true }),
    );

  expect(request("legacy.tab", 1)).toBe(false);
  expect(request("unknown.tab", 1)).toBe(false);
  expect(request(registration.id, 2)).toBe(false);
  expect(onActivate).not.toHaveBeenCalled();
  expect(registration.activate()).toBe(true);
  expect(onActivate).toHaveBeenCalledExactlyOnceWith(registration.id);
  onActivate.mockReturnValue(false);
  expect(registration.activate()).toBe(false);
  stop();
  expect(registration.activate()).toBe(false);
  registration.dispose();
  expect(registration.activate()).toBe(false);
  expect(onActivate).toHaveBeenCalledTimes(2);
});
