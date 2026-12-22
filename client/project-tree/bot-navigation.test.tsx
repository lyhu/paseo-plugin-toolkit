import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { BotNavigation } from "./bot-navigation";

vi.mock("react-native", () => ({
  View: "View",
  ScrollView: "ScrollView",
  Pressable: "Pressable",
  Text: "Text",
}));
const feature = vi.hoisted(() => ({ enabled: true }));
vi.mock("@getpaseo/plugin/client", () => ({
  useSettings: () => ({
    status: "ready",
    values: {
      botsEnabled: feature.enabled,
      bots: [
        { id: "b", name: "助手", hostId: null },
        { id: "hidden", name: "已归档", archived: true },
      ],
    },
  }),
}));
vi.mock("../bots/data", () => ({
  useChatInvalidation: () => {},
  useHostResolver: () => () => ({ online: true }),
  botChatQuery: (_host: unknown, id: string) => id,
}));
vi.mock("@tanstack/react-query", () => ({
  useQueries: ({ queries }: { queries: string[] }) =>
    queries.map((id) => ({ data: [{ id: "chat-" + id, title: "部署检查" }] })),
}));

it("新版侧栏可以调高对话区、折叠机器人并打开对应的对话", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const open = vi.fn();
  let root!: ReactTestRenderer;
  try {
    const render = () => (
      <BotNavigation
        local={{ id: "local", label: "本机" }}
        open={open}
        theme={{ colors: {} } as never}
      >
        全部项目
      </BotNavigation>
    );
    await act(async () => {
      root = create(render());
    });
    const view = root.root;
    const divider = view.findByProps({ testID: "bot-project-divider" });
    const list = view.findByType("ScrollView" as never);
    await act(async () =>
      divider.parent!.props.onLayout({ nativeEvent: { layout: { height: 612 } } }),
    );
    expect(list.props.style.height).toBe(200);
    await act(async () => {
      divider.props.onResponderGrant({ nativeEvent: { pageY: 220 } });
      divider.props.onResponderMove({ nativeEvent: { pageY: 320 } });
    });
    expect(list.props.style.height).toBe(300);
    const labels = () => list.findAllByType("Text" as never).map((node) => node.props.children);
    expect(labels()).toEqual(["机器人对话", "⌄ 助手", "部署检查"]);
    list.findAllByType("Pressable" as never)[2]!.props.onPress();
    expect(open).toHaveBeenCalledWith({
      screenId: "bot-chat",
      params: { botId: "b", chatId: "chat-b", title: "助手" },
    });
    await act(async () => list.findAllByType("Pressable" as never)[1]!.props.onPress());
    expect(labels()).toEqual(["机器人对话", "› 助手"]);
    feature.enabled = false;
    await act(async () => root.update(render()));
    expect(view.findAllByProps({ testID: "bot-project-divider" })).toHaveLength(0);
    expect(root.toJSON()).toBe("全部项目");
  } finally {
    feature.enabled = true;
    await act(async () => root?.unmount());
    vi.unstubAllGlobals();
  }
});
