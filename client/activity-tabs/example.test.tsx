// @vitest-environment jsdom

import type {
  PluginClientContext,
  PluginCommandCenterItemContribution,
  PluginGlobalCommandContext,
  PluginText,
} from "@getpaseo/plugin/client";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import contribute from "../../examples/activity-tabs/example";
import { subscribeActivityTabs } from "./registry";
import type { ActivityContribution, ActivityViewProps } from "./sdk";

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  Pressable: "Pressable",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({ ScrollView: "ScrollView" }));

it("示例可注册带搜索的清单，响应菜单和命令，并释放注册", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let items: ActivityContribution[] = [];
  const current = () => items[0];
  const activate = vi.fn(() => true);
  const unsubscribe = subscribeActivityTabs((next) => {
    items = next;
  }, activate);
  const removeCommand = vi.fn();
  type GlobalCommand = Extract<
    PluginCommandCenterItemContribution<PluginText>,
    { context: "global" }
  >;
  const addCommandCenterItem = vi.fn<(item: GlobalCommand) => () => void>(() => removeCommand);
  const stop = contribute({ addCommandCenterItem } as unknown as PluginClientContext);
  let tree: ReactTestRenderer | undefined;

  try {
    const activity = current();
    expect(activity).toMatchObject({ id: "activity-tab-example.checklist", badge: { count: 3 } });
    const Panel = activity.Component;
    const theme = { colors: {} } as ActivityViewProps["theme"];
    await act(async () => {
      tree = create(
        <Panel theme={theme} layout={{ platform: "web", compact: false }} dismiss={vi.fn()} />,
      );
    });
    const panel = tree!;
    const hasText = (value: string) =>
      panel.root.findAll((item) => item.children.includes(value)).length > 0;
    expect(hasText("检查构建结果")).toBe(true);
    expect(hasText("更新发布说明")).toBe(true);
    await act(async () =>
      panel.root.findByProps({ accessibilityLabel: "搜索清单" }).props.onChangeText("构建"),
    );
    expect(hasText("检查构建结果")).toBe(true);
    expect(hasText("更新发布说明")).toBe(false);
    await act(async () => panel.root.findByProps({ accessibilityRole: "button" }).props.onPress());
    expect(hasText("更新发布说明")).toBe(true);

    await activity.menu?.[0].run();
    expect(current()).toMatchObject({ badge: undefined, Component: Panel });
    addCommandCenterItem.mock.calls[0][0].onSelect({} as PluginGlobalCommandContext);
    expect(activate).toHaveBeenCalledExactlyOnceWith(activity.id);
  } finally {
    await act(async () => tree?.unmount());
    await stop();
    unsubscribe();
    vi.unstubAllGlobals();
  }

  expect(current()).toBeUndefined();
  expect(removeCommand).toHaveBeenCalledTimes(1);
});

it("宿主拒绝示例命令时不会遗留活动页签", () => {
  const changed = vi.fn();
  const unsubscribe = subscribeActivityTabs(changed, () => false);
  try {
    expect(() =>
      contribute({
        addCommandCenterItem() {
          throw new Error("宿主拒绝");
        },
      } as unknown as PluginClientContext),
    ).toThrow("宿主拒绝");
    expect(changed).toHaveBeenLastCalledWith([]);
  } finally {
    unsubscribe();
  }
});
