import type { PluginClientContext } from "@getpaseo/plugin/client";
import { type ComponentProps } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ActivityCommands, activityActionId } from "./activity-commands";

const projects = { id: "projects", label: "项目" };
const dashboard = { id: "example-plugin.dashboard", label: "仪表板" };
const legacy = { id: "example_panel", label: "旧版面板" };
const dashboardAction = "activity.select.example-plugin.dashboard";
const legacyAction = "activity.legacy.65-78-61-6d-70-6c-65-5f-70-61-6e-65-6c";

let tree: ReactTestRenderer | undefined;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(async () => tree?.unmount());
  tree = undefined;
  vi.unstubAllGlobals();
});

function setup() {
  type Action = Extract<Parameters<PluginClientContext["addAction"]>[0], { context: "global" }>;
  const actions = new Map<string, Action>();
  const commands = new Map<string, string>();
  const bindings = new Map<string, string>();
  const addAction = vi.fn((action: Action) => {
    expect(actions.has(action.id)).toBe(false);
    actions.set(action.id, action);
    return () => actions.delete(action.id);
  });
  const addCommandCenterItem = vi.fn(({ id, action }: { id: string; action: string }) => {
    // Paseo 的命令项使用单段 ID，动作才允许用点号分段。
    if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error("命令项标识无效");
    expect(commands.has(id)).toBe(false);
    expect(actions.has(action)).toBe(true);
    commands.set(id, action);
    return () => commands.delete(id);
  });
  const addKeybinding = vi.fn(({ action, combo }: { action: string; combo: string }) => {
    expect(bindings.has(action)).toBe(false);
    expect(actions.has(action)).toBe(true);
    bindings.set(action, combo);
    return () => bindings.delete(action);
  });
  const client = {
    addAction,
    addCommandCenterItem,
    addKeybinding,
  } as unknown as PluginClientContext;
  const onSelect = vi.fn();
  return {
    actions,
    commands,
    bindings,
    addAction,
    addCommandCenterItem,
    addKeybinding,
    onSelect,
    render: (overrides: Partial<ComponentProps<typeof ActivityCommands>> = {}) => (
      <ActivityCommands
        client={client}
        items={[projects, dashboard, legacy]}
        selectedId={projects.id}
        onSelect={onSelect}
        {...overrides}
      />
    ),
    getRun: (id: string) => {
      const run = actions.get(id)?.run;
      expect(run).toBeTypeOf("function");
      return () => run!({} as Parameters<NonNullable<Action["run"]>>[0]);
    },
  };
}

it("为可见页签注册命令和可绑定动作，按最新顺序循环切换", async () => {
  const test = setup();
  await act(async () => {
    tree = create(test.render());
  });
  const ids = [
    "activity.previous",
    "activity.next",
    "activity.select.projects",
    dashboardAction,
    legacyAction,
  ];
  expect([...test.actions.keys()]).toEqual(ids);
  expect([...test.commands.values()]).toEqual(ids);
  expect(activityActionId(dashboard.id)).toBe(dashboardAction);
  expect(activityActionId(legacy.id)).toBe(legacyAction);
  expect(test.addKeybinding).not.toHaveBeenCalled();
  test.getRun(dashboardAction)();
  expect(test.onSelect).toHaveBeenLastCalledWith(dashboard.id);

  const previous = test.getRun("activity.previous");
  const next = test.getRun("activity.next");
  previous();
  expect(test.onSelect).toHaveBeenLastCalledWith(legacy.id);
  next();
  expect(test.onSelect).toHaveBeenLastCalledWith(dashboard.id);

  const updatedSelect = vi.fn();
  const reorderedItems = [projects, legacy, dashboard];
  await act(async () => {
    tree?.update(test.render({ items: reorderedItems, onSelect: updatedSelect }));
  });
  previous();
  expect(updatedSelect).toHaveBeenLastCalledWith(dashboard.id);
  next();
  expect(updatedSelect).toHaveBeenLastCalledWith(legacy.id);
  await act(async () => {
    tree?.update(
      test.render({ items: reorderedItems, selectedId: dashboard.id, onSelect: updatedSelect }),
    );
  });
  next();
  expect(updatedSelect).toHaveBeenLastCalledWith(projects.id);
  expect(test.addAction).toHaveBeenCalledTimes(ids.length);
  expect(test.addCommandCenterItem).toHaveBeenCalledTimes(ids.length);
});

it("更新指定页签标题，清理隐藏页签和卸载后的贡献", async () => {
  const test = setup();
  await act(async () => {
    tree = create(test.render());
  });
  const removed = test.getRun(legacyAction);
  const next = test.getRun("activity.next");
  expect(test.actions.get(dashboardAction)?.title).toContain(dashboard.label);

  await act(async () => {
    tree?.update(test.render({ items: [projects, { ...dashboard, label: "系统状态" }] }));
  });
  expect(test.actions.get(dashboardAction)?.title).toContain("系统状态");
  expect(test.actions.has(legacyAction)).toBe(false);
  expect([...test.commands.values()]).not.toContain(legacyAction);
  expect(test.addAction).toHaveBeenCalledTimes(6);
  expect(test.addCommandCenterItem).toHaveBeenCalledTimes(6);
  removed();
  expect(test.onSelect).not.toHaveBeenCalled();
  next();
  expect(test.onSelect).toHaveBeenLastCalledWith(dashboard.id);

  await act(async () => tree?.unmount());
  tree = undefined;
  expect(test.actions.size).toBe(0);
  expect(test.commands.size).toBe(0);
  next();
  expect(test.onSelect).toHaveBeenCalledTimes(1);
});

it("在缺少命令 API 时跳过注册，并回收失败前已注册的动作", async () => {
  const test = setup();
  await act(async () => {
    tree = create(
      test.render({ client: { addAction: test.addAction } as unknown as PluginClientContext }),
    );
  });
  expect(test.addAction).not.toHaveBeenCalled();

  await act(async () => {
    tree?.update(
      test.render({
        client: {
          addAction: test.addAction,
          addCommandCenterItem: () => {
            throw new Error("命令注册失败");
          },
        } as unknown as PluginClientContext,
      }),
    );
  });
  expect(test.addAction).toHaveBeenCalledTimes(5);
  expect(test.actions.size).toBe(0);
});

it("按用户设置注册、更新和注销绑定，保留已有动作和命令", async () => {
  const test = setup();
  const next = "activity.next";
  const hidden = "activity.select.hidden";
  await act(async () => {
    tree = create(test.render({ shortcuts: { [next]: "Ctrl+K", [hidden]: "Ctrl+H" } }));
  });
  expect([...test.bindings]).toEqual([[next, "Ctrl+K"]]);
  expect(test.addKeybinding).toHaveBeenCalledWith({ action: next, combo: "Ctrl+K" });

  await act(async () => {
    tree?.update(test.render({ shortcuts: { [next]: "Ctrl+L", [dashboardAction]: "Ctrl+D" } }));
  });
  expect([...test.bindings]).toEqual([
    [next, "Ctrl+L"],
    [dashboardAction, "Ctrl+D"],
  ]);
  expect(test.addAction).toHaveBeenCalledTimes(5);
  expect(test.addCommandCenterItem).toHaveBeenCalledTimes(5);

  await act(async () => {
    tree?.update(test.render({ items: [projects], shortcuts: { [dashboardAction]: "Ctrl+D" } }));
  });
  expect(test.bindings.size).toBe(0);
  expect([...test.commands.values()]).toContain(next);
});

it("绑定失败时只反馈一次，并保留命令中心切换", async () => {
  const test = setup();
  const next = "activity.next";
  const shortcuts = { [next]: "无效组合键" };
  test.addKeybinding.mockImplementationOnce(() => {
    throw new Error("组合键无效");
  });
  const onShortcutError = vi.fn();
  await act(async () => {
    tree = create(test.render({ shortcuts, onShortcutError }));
  });
  expect(onShortcutError).toHaveBeenCalledExactlyOnceWith(next);
  expect([...test.commands.values()]).toContain(next);
  test.getRun(next)();
  expect(test.onSelect).toHaveBeenLastCalledWith(dashboard.id);

  const onRenderError = vi.fn();
  await act(async () => {
    tree?.update(test.render({ shortcuts: { ...shortcuts }, onShortcutError: onRenderError }));
  });
  expect(onRenderError).not.toHaveBeenCalled();
  expect(test.addKeybinding).toHaveBeenCalledTimes(1);

  await act(async () => {
    tree?.update(test.render({ shortcuts: { [next]: "Ctrl+K" }, onShortcutError }));
  });
  expect(test.bindings.get(next)).toBe("Ctrl+K");
  expect(onShortcutError).toHaveBeenCalledTimes(1);
  await act(async () => tree?.unmount());
  tree = undefined;
  expect(test.bindings.size).toBe(0);
});

it("页签中的点号与连字符不会映射到同一个命令项", async () => {
  const test = setup();
  const items = ["a-b.c", "a.b-c", "a.b.c"].map((id) => ({ id, label: id }));
  await act(async () => {
    tree = create(test.render({ items }));
  });
  expect(test.commands.size).toBe(items.length + 2);
  expect([...test.commands.values()]).toContain("activity.select.a.b-c");
});
