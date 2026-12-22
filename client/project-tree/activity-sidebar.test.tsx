import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { ActivitySidebar } from "./activity-sidebar";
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
vi.mock("../bots/ui/Tooltip", () => ({ tooltip: () => ({}) }));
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
    vi.unstubAllGlobals();
  }
});
