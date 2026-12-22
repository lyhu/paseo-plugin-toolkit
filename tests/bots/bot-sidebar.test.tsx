import { createElement, type ComponentProps, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { BotSidebar } from "../../client/bots/BotSidebar";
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
  ScrollView: "ScrollView",
  TextInput: "TextInput",
}));
vi.mock("@tanstack/react-query", () => ({ useQueries: () => [] }));
vi.mock("../../client/bots/data", () => ({
  useBotHost: () => ({ online: true }),
  useBotChats: () => ({}),
  useHostResolver: () => vi.fn(),
}));
vi.mock("../../client/bots/i18n", () => ({
  useT: () => (key: string) => key,
  useI18n: () => ({ locale: "en" }),
  translate: (_locale: string, key: string, { name }: { name: string }) =>
    key.replace("{{name}}", name),
}));
vi.mock("../../client/bots/typography", () => ({ ui: (size: number) => size }));
vi.mock("../../client/ui/tooltip", () => ({ tooltip: () => ({}) }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

it("点击机器人行切换折叠状态，点击加号打开对话草稿", () => {
  const bot = BotSchema.parse({
    id: "bot-1",
    name: "Atlas",
    avatar: { seed: "atlas", emoji: "🤖" },
    provider: "codex",
    createdAt: "",
    updatedAt: "",
  });
  const onSelect = vi.fn();
  const onToggle = vi.fn();
  const props: ComponentProps<typeof BotSidebar> = {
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
    onToggle,
    onSelect,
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
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<BotSidebar {...props} />);
  });
  try {
    const row = tree.root.findByProps({ testID: "bot-row-bot-1" });
    const rowButton = row.findAll((node) => (node.type as unknown) === "Pressable")[0]!;
    act(() => rowButton.props.onPress());
    expect(onSelect).not.toHaveBeenCalled();
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(bot.id);

    const plus = row.findAll(
      (node) =>
        (node.type as unknown) === "Pressable" &&
        node.props.accessibilityLabel === "New chat with Atlas",
    )[0]!;
    act(() => plus.props.onPress());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ botId: bot.id, chatId: null });
    expect(onToggle).toHaveBeenCalledTimes(1);
  } finally {
    act(() => tree.unmount());
  }
});
