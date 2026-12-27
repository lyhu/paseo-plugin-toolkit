// @vitest-environment jsdom

import { useEffect, type ComponentProps } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { ActivitySidebar, type ActivityContribution } from "./activity-sidebar";
const state = vi.hoisted(() => ({ enabled: true, saved: "" }));
vi.mock("react-native", () => ({
  View: "View",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Platform: { OS: "web" },
}));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({ status: "ready", values: { botsEnabled: state.enabled } }),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({ Icon: "Icon" }));
vi.mock("../bots/BotsSurface", () => ({ BotsSurface: () => "Bots 列表" }));
vi.mock("../ui/tooltip", () => ({ tooltip: () => ({}) }));
vi.mock("./device", () => ({
  readDevicePreference: () => state.saved,
  writeDevicePreference: (_: string, value: string) => {
    state.saved = value;
  },
  loadDevicePreferences: async () => {},
}));
it("活动栏切换保留两侧视图，恢复上次选择，禁用后回到项目", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const open = vi.fn();
  const collect = vi.fn();
  window.addEventListener("paseo-activities:collect", collect);
  const render = () => (
    <ActivitySidebar
      local={{ id: "local", label: "本机" }}
      theme={{ colors: {} } as never}
      layout={{ compact: false, platform: "web" }}
      open={open}
    >
      全部项目
    </ActivitySidebar>
  );
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = create(render());
    });
    const tab = (id: string) => tree.root.findByProps({ testID: "activity-" + id });
    const selected = (id: string) => tab(id).props.accessibilityState.selected;
    expect(tree.root.findByProps({ accessibilityRole: "tablist" }).children).toEqual([
      tab("bots"),
      tab("projects"),
    ]);
    expect(collect).not.toHaveBeenCalled();
    expect(selected("projects")).toBe(true);
    await act(async () => tab("bots").props.onPress());
    expect(selected("bots")).toBe(true);
    expect(state.saved).toBe("bots");
    const panel = tree.root.findByProps({ testID: "view-bots" });
    await act(async () => tab("projects").props.onPress());
    expect(panel.props.style.display).toBe("none");
    await act(async () => tab("bots").props.onPress());
    expect(open).not.toHaveBeenCalled();
    await act(async () => tree.unmount());
    await act(async () => {
      tree = create(render());
    });
    expect(selected("bots")).toBe(true);
    state.enabled = false;
    await act(async () => tree.update(render()));
    expect(tree.root.findAllByProps({ testID: "activity-bots" })).toHaveLength(0);
    expect(selected("projects")).toBe(true);
    expect(tree.root.findAllByProps({ testID: "view-bots" })).toHaveLength(0);
  } finally {
    await act(async () => tree?.unmount());
    window.removeEventListener("paseo-activities:collect", collect);
    vi.unstubAllGlobals();
  }
});

it("收集扩展活动，切换时保留面板，注销时卸载，重新注册后恢复选择", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.enabled = true;
  state.saved = "projects";
  const theme = { colors: {} } as ComponentProps<typeof ActivitySidebar>["theme"];
  const layout = { compact: true, platform: "web" } as const;
  const dismiss = vi.fn();
  const mounted = vi.fn();
  const unmounted = vi.fn();
  const Component = vi.fn<(props: ComponentProps<ActivityContribution["Component"]>) => string>(
    function ExampleActivity() {
      useEffect(() => {
        mounted();
        return unmounted;
      }, []);
      return "扩展面板";
    },
  );
  let disposeOnCollect = false;
  const collect = vi.fn((event: Event) => {
    const { add } = (event as CustomEvent<{ add(activity: ActivityContribution): void }>).detail;
    add({ id: "example-activity", label: "缺少组件" } as ActivityContribution);
    add({ id: "example-activity", label: "扩展", icon: "LayoutList", Component });
    if (disposeOnCollect) {
      window.removeEventListener("paseo-activities:collect", collect);
      window.dispatchEvent(new Event("paseo-activities:changed"));
    }
  });
  const change = () =>
    act(async () => {
      window.dispatchEvent(new Event("paseo-activities:changed"));
    });
  let tree!: ReactTestRenderer;
  try {
    window.addEventListener("paseo-activities:collect", collect);
    await act(async () => {
      tree = create(
        <ActivitySidebar
          dismiss={dismiss}
          local={{ id: "local", label: "本机" }}
          theme={theme}
          layout={layout}
          open={vi.fn()}
        >
          全部项目
        </ActivitySidebar>,
      );
    });
    const tab = (id: string) => tree.root.findByProps({ testID: "activity-" + id });
    const selected = (id: string) => tab(id).props.accessibilityState.selected;
    const activity = () => tab("example-activity");
    expect(collect).toHaveBeenCalledTimes(1);
    expect(tree.root.findByProps({ accessibilityRole: "tablist" }).children).toEqual([
      activity(),
      tab("bots"),
      tab("projects"),
    ]);
    expect(activity().props.accessibilityLabel).toBe("扩展");
    expect(Component).not.toHaveBeenCalled();

    await act(async () => activity().props.onPress());
    expect(selected("example-activity")).toBe(true);
    expect(state.saved).toBe("example-activity");
    expect(Component.mock.lastCall?.[0]).toEqual({ theme, layout, dismiss });
    expect(mounted).toHaveBeenCalledTimes(1);

    await act(async () => tab("bots").props.onPress());
    expect(tree.root.findByProps({ testID: "view-example-activity" }).props.style.display).toBe(
      "none",
    );
    await act(async () => activity().props.onPress());
    await change();
    expect(selected("example-activity")).toBe(true);
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(unmounted).not.toHaveBeenCalled();

    window.removeEventListener("paseo-activities:collect", collect);
    await change();
    expect(tree.root.findAllByProps({ testID: "activity-example-activity" })).toHaveLength(0);
    expect(unmounted).toHaveBeenCalledTimes(1);
    expect(selected("projects")).toBe(true);
    expect(state.saved).toBe("example-activity");

    window.addEventListener("paseo-activities:collect", collect);
    await change();
    expect(selected("example-activity")).toBe(true);
    expect(mounted).toHaveBeenCalledTimes(2);

    disposeOnCollect = true;
    await change();
    expect(tree.root.findAllByProps({ testID: "activity-example-activity" })).toHaveLength(0);
    expect(unmounted).toHaveBeenCalledTimes(2);
    await act(async () => tab("projects").props.onPress());
    expect(state.saved).toBe("projects");

    disposeOnCollect = false;
    window.addEventListener("paseo-activities:collect", collect);
    await change();
    expect(selected("projects")).toBe(true);
    expect(mounted).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => tree?.unmount());
    await change();
    window.removeEventListener("paseo-activities:collect", collect);
    vi.unstubAllGlobals();
  }
  expect(unmounted).toHaveBeenCalledTimes(2);
  expect(collect).toHaveBeenCalledTimes(5);
});
