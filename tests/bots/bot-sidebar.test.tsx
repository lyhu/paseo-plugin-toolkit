import { createElement, type ComponentProps, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vitest";
import { BotSidebar } from "../../client/bots/BotSidebar";
import { configureEntryMarks, resetEntryMarks, setEntryMark } from "../../client/entry-color/store";
import { navMetrics } from "../../client/ui/sidebar/style";
import { SessionStatusDot } from "../../client/ui/sidebar/tree-status";
import { BotSchema, DEFAULT_BOT_LIST_UI } from "../../shared/bots/bot";
import { botEntryMarkKey, sessionEntryMarkKey } from "../../shared/entry-marks/contracts";

const chatMocks = vi.hoisted(() => {
  const now = Date.now();
  const regular = {
    id: "regular",
    title: "普通会话",
    provider: "claude",
    status: "idle",
    createdAt: new Date(now - 3 * 24 * 3_600_000).toISOString(),
    activityAt: new Date(now - 2 * 3_600_000).toISOString(),
  };
  const pinned = { id: "pinned", title: "置顶会话", provider: "opencode", status: "error" };
  const unread = {
    id: "unread",
    title: "未读会话",
    provider: "codex",
    status: "idle",
    requiresAttention: true,
    attentionReason: "finished",
  };
  return {
    chatsByBot: new Map<string, Array<Record<string, unknown>>>([
      ["bot-1", [regular, pinned, unread]],
    ]),
  };
});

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
vi.mock("@tanstack/react-query", () => ({
  useQueries: ({ queries }: { queries: Array<{ queryKey: unknown[] }> }) =>
    queries.map((query) => ({
      data: chatMocks.chatsByBot.get(String(query.queryKey[3])),
      isLoading: false,
    })),
}));
vi.mock("../../client/bots/data", () => ({
  botChatQuery: (_host: unknown, botId: string) => ({
    queryKey: ["paseo-bots", "chats", "remote", botId],
  }),
  useBotHost: () => ({ online: true, key: "remote" }),
  useBotChats: (_host: unknown, botId: string) => ({
    data: chatMocks.chatsByBot.get(botId) ?? [],
  }),
  useHostResolver: () => vi.fn(),
  useStoredChatLister: () => async () => [],
}));
vi.mock("../../client/bots/i18n", () => ({
  useT: () => (key: string) => key,
  useI18n: () => ({ locale: "en" }),
  translate: (_locale: string, key: string, { name } = { name: "" }) =>
    key.replace("{{name}}", name),
}));
vi.mock("../../client/ui/typography", () => ({ ui: (size: number) => size }));
vi.mock("../../client/ui/tooltip", () => ({ tooltip: () => ({}) }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

afterEach(() => {
  resetEntryMarks();
});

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

it("会话行尾显示最后操作时间，悬停时换成置顶 / 归档 / 更多快捷操作", () => {
  const props = { ...sidebarProps(), touch: false };
  props.onToggleChatPin = vi.fn();
  props.onArchiveChat = vi.fn();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<BotSidebar {...props} />);
  });
  try {
    const row = () => tree.root.findByProps({ testID: "bot-chat-regular" });
    const texts = () =>
      row()
        .findAll((node) => (node.type as unknown) === "Text")
        .map((node) => node.props.children);
    const button = (label: string) =>
      row().findAll(
        (node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label,
      );
    expect(texts()).toContain("2h");
    expect(button("Pin to top")).toHaveLength(0);
    expect(button("Chat actions")).toHaveLength(0);

    act(() => row().props.onPointerEnter({ nativeEvent: { pointerType: "mouse" } }));
    expect(texts()).not.toContain("2h");
    expect(button("Archive chat")).toHaveLength(1);
    expect(button("Chat actions")).toHaveLength(1);
    act(() => button("Pin to top")[0]!.props.onPress());
    expect(props.onToggleChatPin).toHaveBeenCalledExactlyOnceWith(
      props.bots[0],
      expect.objectContaining({ id: "regular" }),
      false,
    );
    act(() => row().props.onPointerLeave());
    expect(texts()).toContain("2h");
    expect(button("Archive chat")).toHaveLength(0);

    // 键盘聚焦行内时同样显示快捷操作，焦点离开行后恢复行尾时间。
    act(() => row().props.onFocus());
    expect(button("Pin to top")).toHaveLength(1);
    expect(button("Archive chat")).toHaveLength(1);
    expect(texts()).not.toContain("2h");
    act(() => row().props.onBlur({}));
    expect(button("Archive chat")).toHaveLength(0);
    expect(texts()).toContain("2h");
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
      const dots = row.findAllByType(SessionStatusDot);
      const ages = row.findAll(
        (node) =>
          (node.type as unknown) === "Text" &&
          String(node.props.accessibilityLabel ?? "").startsWith("Last activity"),
      );
      if (id === "pinned") {
        // 非已读状态：行尾只显示状态点，不显示时间。
        expect(dots.map((dot) => dot.props.state)).toEqual(["error"]);
        expect(ages).toHaveLength(0);
      } else {
        // 已读（idle）：不显示灰点，只保留最后操作时间。
        expect(dots).toHaveLength(0);
        expect(ages).toHaveLength(1);
      }
    }
  } finally {
    act(() => tree.unmount());
  }
});

it("未读筛选只显示未读会话和包含它们的机器人，关闭后恢复全部会话", () => {
  const props = sidebarProps();
  const bot2 = BotSchema.parse({
    ...props.bots[0],
    id: "bot-2",
    name: "Nova",
    avatar: { seed: "nova", emoji: "🛰️" },
  });
  props.bots = [...props.bots, bot2];
  props.ui = { ...props.ui, pinnedChats: [{ botId: "bot-1", chatId: "pinned" }] };
  chatMocks.chatsByBot.set("bot-2", [
    {
      id: "read-only",
      title: "只有已读会话",
      provider: "claude",
      status: "idle",
    },
  ]);
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<BotSidebar {...props} />);
  });
  try {
    const headerButton = (label: string) =>
      tree.root.findAll(
        (node) => (node.type as unknown) === "Pressable" && node.props.accessibilityLabel === label,
      );
    const headerOrder = () =>
      tree.root
        .findAll(
          (node) =>
            (node.type as unknown) === "Pressable" &&
            ["Only show unread chats", "Show all chats", "New bot", "Bot list options"].includes(
              node.props.accessibilityLabel,
            ),
        )
        .map((node) => node.props.accessibilityLabel);
    expect(headerOrder()).toEqual(["Only show unread chats", "New bot", "Bot list options"]);
    expect(tree.root.findAllByProps({ testID: "bot-chat-unread" })).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: "bot-chat-regular" })).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: "bot-chat-pinned" })).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: "bot-chat-read-only" })).toHaveLength(1);

    act(() => headerButton("Only show unread chats")[0]!.props.onPress());
    expect(headerOrder()).toEqual(["Show all chats", "New bot", "Bot list options"]);
    expect(headerButton("Show all chats")[0]!.props.accessibilityState).toEqual({ selected: true });
    expect(tree.root.findAllByProps({ testID: "bot-chat-unread" })).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: "bot-chat-regular" })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: "bot-chat-pinned" })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: "bot-chat-read-only" })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: "bot-row-bot-1" })).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: "bot-row-bot-2" })).toHaveLength(0);

    act(() => headerButton("Show all chats")[0]!.props.onPress());
    expect(headerOrder()).toEqual(["Only show unread chats", "New bot", "Bot list options"]);
    expect(tree.root.findAllByProps({ testID: "bot-chat-unread" })).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: "bot-chat-regular" })).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: "bot-chat-pinned" })).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: "bot-chat-read-only" })).toHaveLength(1);
    expect(tree.root.findAllByProps({ testID: "bot-row-bot-2" })).toHaveLength(1);
  } finally {
    chatMocks.chatsByBot.delete("bot-2");
    act(() => tree.unmount());
  }
});

it("为设置了颜色标记的机器人行与会话行渲染边框，置顶会话同样生效", () => {
  configureEntryMarks(undefined);
  setEntryMark([botEntryMarkKey("remote", "bot-1")], "blue");
  setEntryMark([sessionEntryMarkKey("remote", "regular")], "green");
  setEntryMark([sessionEntryMarkKey("remote", "pinned")], "pink");
  const props = sidebarProps();
  props.ui = { ...props.ui, pinnedChats: [{ botId: "bot-1", chatId: "pinned" }] };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<BotSidebar {...props} />);
  });
  try {
    const borders = (testID: string) =>
      tree.root.findByProps({ testID }).findAllByProps({ testID: "entry-color-border" });
    expect(borders("bot-row-bot-1")).toHaveLength(1);
    expect(borders("bot-row-bot-1")[0]!.props.style).toMatchObject({
      position: "absolute",
      borderRadius: 8,
      borderWidth: 1,
      borderColor: "#6EA8FE",
    });
    expect(borders("bot-chat-regular")).toHaveLength(1);
    expect(borders("bot-chat-regular")[0]!.props.style).toMatchObject({
      borderRadius: 6,
      borderColor: "#8CE99A",
    });
    expect(borders("bot-chat-pinned")).toHaveLength(1);
    expect(borders("bot-chat-pinned")[0]!.props.style).toMatchObject({
      borderRadius: 6,
      borderColor: "#F783AC",
    });
    // 未设置颜色标记的会话不渲染边框。
    expect(borders("bot-chat-unread")).toHaveLength(0);
  } finally {
    act(() => tree.unmount());
  }
});
