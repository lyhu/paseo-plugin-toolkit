import { createElement, type ComponentProps, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { BotSidebar } from "../../client/bots/BotSidebar";
import { navMetrics } from "../../client/project-tree/navigation-controls";
import { SessionStatusDot } from "../../client/project-tree/tree-status";
import { BotSchema, DEFAULT_BOT_LIST_UI } from "../../shared/bots/bot";

vi.mock("react-native", () => ({
  Animated: {
    Value: class {
      interpolate() {
        return 0;
      }
    },
  },
  Platform: { OS: "web", select: (values: { web: unknown }) => values.web },
  Image: "Image",
  Pressable: ({
    children,
    ...props
  }: {
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
  }) =>
    createElement(
      "Pressable",
      props,
      typeof children === "function" ? children({ pressed: false }) : children,
    ),
  Text: "Text",
  View: "View",
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon",
  ProviderIcon: "ProviderIcon",
  ScrollView: "ScrollView",
  TextInput: "TextInput",
}));
vi.mock("@tanstack/react-query", () => ({ useQueries: () => [] }));
vi.mock("../../client/bots/data", () => ({
  useBotHost: () => ({ online: true, key: "remote" }),
  useBotChats: () => ({
    data: [
      { id: "regular", title: "普通会话", provider: "claude", status: "idle" },
      { id: "pinned", title: "置顶会话", provider: "opencode", status: "error" },
    ],
  }),
  useHostResolver: () => vi.fn(),
}));
vi.mock("../../client/bots/i18n", () => ({
  useT: () => (key: string) => key,
  useI18n: () => ({ locale: "en" }),
  translate: (_locale: string, key: string, { name } = { name: "" }) =>
    key.replace("{{name}}", name),
}));
vi.mock("../../client/bots/typography", () => ({ ui: (size: number) => size }));
vi.mock("../../client/ui/tooltip", () => ({ tooltip: () => ({}) }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function sidebarProps(): ComponentProps<typeof BotSidebar> {
  const bot = BotSchema.parse({
    id: "bot-1",
    name: "Atlas",
    avatar: { seed: "atlas", emoji: "🤖" },
    provider: "codex",
    createdAt: "",
    updatedAt: "",
  });
  return {
    colors: {
      surface0: "#fff",
      surface1: "#eee",
      surface2: "#ddd",
      foreground: "#111",
      foregroundMuted: "#666",
      border: "#ccc",
      accent: "#00f",
    } as never,
    bots: [bot],
    openTab: null,
    hiddenArchivedCount: 0,
    selection: null,
    ui: DEFAULT_BOT_LIST_UI,
    localHost: { id: "local", label: "Local" },
    touch: true,
    bottomInset: 0,
    onToggle: vi.fn(),
    onSelect: vi.fn(),
    onTogglePinnedSection: vi.fn(),
    onShowArchived: vi.fn(),
    onNewBot: vi.fn(),
    onBotMenu: vi.fn(),
    onChatMenu: vi.fn(),
    onDisplayMenu: vi.fn(),
    onEditTeam: vi.fn(),
    onTeamMap: vi.fn(),
    onPending: vi.fn(),
  };
}

it("点击机器人行切换折叠状态，点击加号打开对话草稿", () => {
  const props = sidebarProps();
  const { onSelect, onToggle } = props;
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<BotSidebar {...props} />);
  });
  try {
    const row = tree.root.findByProps({ testID: "bot-row-bot-1" });
    const rowButton = row.findAll((node) => (node.type as unknown) === "Pressable")[0]!;
    act(() => rowButton.props.onPress());
    expect(onSelect).not.toHaveBeenCalled();
    expect(onToggle).toHaveBeenCalledExactlyOnceWith("bot-1");

    const plus = row.findAll(
      (node) =>
        (node.type as unknown) === "Pressable" &&
        node.props.accessibilityLabel === "New chat with Atlas",
    )[0]!;
    act(() => plus.props.onPress());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ botId: "bot-1", chatId: null });
    expect(onToggle).toHaveBeenCalledTimes(1);
  } finally {
    act(() => tree.unmount());
  }
});

it("普通会话在机器人名下缩进，置顶会话独立显示，图标与状态保持对应", () => {
  const props = sidebarProps();
  props.ui = { ...props.ui, pinnedChats: [{ botId: "bot-1", chatId: "pinned" }] };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<BotSidebar {...props} />);
  });
  try {
    const group = tree.root.findByProps({ testID: "bot-group-bot-1" });
    const nested = group.find((node) => node.props.style?.marginStart === navMetrics.indent);
    expect(nested.findByProps({ testID: "bot-chat-regular" })).toBeDefined();
    expect(group.findAllByProps({ testID: "bot-chat-pinned" })).toHaveLength(0);
    for (const [id, provider] of [
      ["regular", "claude"],
      ["pinned", "opencode"],
    ]) {
      const row = tree.root.findByProps({ testID: `bot-chat-${id}` });
      const icon = row.find((node) => (node.type as unknown) === "ProviderIcon");
      expect(icon.props).toMatchObject({ provider, hostId: "remote" });
      expect(row.findByType(SessionStatusDot).props.state).toBe(id === "pinned" ? "error" : "idle");
    }
  } finally {
    act(() => tree.unmount());
  }
});
