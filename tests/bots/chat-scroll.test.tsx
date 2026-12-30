import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatStream, type ChatStreamProps } from "../../client/bots/chat/Stream";
import type { ChatState } from "../../client/bots/chat/session/useChat";

const mocked = vi.hoisted(() => ({
  list: { scrollToOffset: vi.fn(), scrollToIndex: vi.fn(), scrollToEnd: vi.fn() },
  measuredEnd: vi.fn(),
  resize: null as (() => void) | null,
  disconnect: vi.fn(),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  Animated: {
    Value: class {
      setValue() {}
    },
    View: "AnimatedView",
    timing: () => ({
      start: (done: (state: { finished: boolean }) => void) => done({ finished: true }),
      stop: () => {},
    }),
  },
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const React = await import("react");
  return {
    FlatList: React.forwardRef((props: object, ref) => {
      React.useImperativeHandle(ref, () => mocked.list);
      return React.createElement("FlatList", props);
    }),
    Icon: "Icon",
    useToast: () => ({ error: vi.fn() }),
  };
});
vi.mock("../../client/bots/chat/Permission", () => ({ PermissionCard: "PermissionCard" }));
vi.mock("../../client/bots/chat/FindBar", () => ({ FindBar: "FindBar" }));
vi.mock("../../client/bots/chat/stream/rows", async () => ({
  CompletedTurnFooter: "CompletedTurnFooter",
  RowContent: "RowContent",
  RowFrame: "RowFrame",
  StreamContentWidthContext: (await import("react")).createContext(800),
  WorkingIndicator: "WorkingIndicator",
}));
vi.mock("../../client/bots/chat/stream/ui", () => ({ SecondaryButton: "SecondaryButton" }));
vi.mock("../../client/ui/native", () => ({
  CONTENT_MAX_WIDTH: 800,
  nativeTokens: () => ({ dark: true }),
}));
vi.mock("../../client/ui/typography", () => ({ ui: (size: number) => size }));
vi.mock("../../client/bots/speech", () => ({
  canSpeak: false,
  speak: vi.fn(),
  stopSpeaking: vi.fn(),
}));
vi.mock("../../client/bots/chat/session/outbox", () => ({ sentAttachments: () => [] }));
vi.mock("../../client/ui/tooltip", () => ({ tooltip: () => ({}) }));
vi.mock("../../client/platform/web", () => ({
  readWebStorage: () => null,
  scrollWebListToEnd: mocked.measuredEnd,
  watchWebListSize: (_list: unknown, changed: () => void) => {
    mocked.resize = changed;
    changed();
    return mocked.disconnect;
  },
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
let root: ReactTestRenderer | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  mocked.resize = null;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

const entries = [
  {
    seqStart: 1,
    seqEnd: 1,
    timestamp: new Date(0).toISOString(),
    provider: "claude",
    item: { type: "user_message", text: "old prompt" },
  },
  {
    seqStart: 2,
    seqEnd: 2,
    timestamp: new Date(1).toISOString(),
    provider: "claude",
    item: { type: "assistant_message", text: "latest answer" },
  },
] as ChatState["entries"];

async function mount(overrides: Partial<ChatStreamProps> = {}) {
  const chat: ChatState = {
    entries,
    agent: null,
    loading: false,
    error: null,
    hasOlder: true,
    loadingOlder: false,
    retrying: false,
    loadOlder: vi.fn(),
    retry: vi.fn(),
  };
  const props: ChatStreamProps = {
    colors: {} as ChatStreamProps["colors"],
    chat,
    api: null,
    agentId: "chat",
    sessionKey: "agent:local:chat",
    compact: false,
    platform: "web",
    typeVersion: 0,
    ...overrides,
  };
  await act(async () => {
    root = create(<ChatStream {...props} />);
  });
  return {
    props,
    list: () => root!.root.findByType("FlatList" as never).props,
    surface: () => root!.root.findAllByType("View" as never)[0]!.props,
    update: async (patch: Partial<ChatStreamProps>) => {
      Object.assign(props, patch);
      await act(async () => {
        root!.update(<ChatStream {...props} />);
      });
    },
  };
}

const scrolled = (offset = 0, height = 2000, viewport = 500) => ({
  nativeEvent: {
    contentOffset: { y: offset },
    contentSize: { height },
    layoutMeasurement: { height: viewport },
  },
});

it("切换紧凑活动时在按轮折叠与逐条显示之间切换", async () => {
  const view = await mount();
  const [prompt, answer] = entries;
  await view.update({
    chat: {
      ...view.props.chat,
      entries: [
        prompt!,
        { ...prompt!, seqStart: 3, seqEnd: 3, item: { type: "reasoning", text: "思考" } },
        {
          ...prompt!,
          seqStart: 4,
          seqEnd: 4,
          item: {
            type: "tool_call",
            callId: "command",
            name: "Bash",
            status: "completed",
            error: null,
            detail: { type: "shell", command: "pwd" },
          },
        },
        answer!,
      ] as ChatState["entries"],
    },
    foldActivity: true,
  });
  const kinds = () => view.list().data.map((item: { row: { kind: string } }) => item.row.kind);
  expect(kinds()).toEqual(["user", "activity-group", "assistant"]);
  await view.update({ foldActivity: false });
  expect(kinds()).toEqual(["user", "thought", "tool", "assistant"]);
});

describe("opening chat scroll position", () => {
  it("keeps following late measurements after an initial estimated scroll lands above the end", async () => {
    const view = await mount();
    await act(async () => {
      view.list().onLayout({ nativeEvent: { layout: { height: 500 } } });
      view.list().onScroll(scrolled(1100));
    });
    mocked.measuredEnd.mockClear();
    await act(async () => {
      view.list().onContentSizeChange(800, 2300);
      mocked.resize?.();
    });
    expect(mocked.measuredEnd).toHaveBeenCalledTimes(2);
    expect(view.props.chat.loadOlder).not.toHaveBeenCalled();
    expect(mocked.list.scrollToEnd).not.toHaveBeenCalled();
  });

  it.each(["onWheel", "onTouchStart", "onPointerDown"])(
    "lets deliberate %s scrolling leave the bottom and load older history",
    async (event) => {
      const view = await mount();
      await act(async () => {
        view.surface()[event]();
        view.list().onScroll(scrolled());
      });
      mocked.measuredEnd.mockClear();
      await act(async () => {
        mocked.resize?.();
      });
      expect(mocked.measuredEnd).not.toHaveBeenCalled();
      expect(view.props.chat.loadOlder).toHaveBeenCalledOnce();
    },
  );

  it("stops initial following for a scrolling key, including React Native event shape", async () => {
    const view = await mount();
    await act(async () => {
      view.surface().onKeyDown({ nativeEvent: { key: "PageUp" } });
      view.list().onScroll(scrolled(800));
    });
    mocked.measuredEnd.mockClear();
    mocked.resize?.();
    expect(mocked.measuredEnd).not.toHaveBeenCalled();
  });

  it("keeps loading older history when a short list cannot fill the viewport", async () => {
    const view = await mount();
    await act(async () => {
      view.list().onLayout({ nativeEvent: { layout: { height: 500 } } });
      view.list().onContentSizeChange(800, 200);
    });
    expect(view.props.chat.loadOlder).toHaveBeenCalledOnce();
  });

  it("re-enables bottom following when the reader presses Scroll to bottom", async () => {
    const view = await mount();
    await act(async () => {
      view.surface().onWheel();
      view.list().onScroll(scrolled(800));
    });
    const button = root!.root.findByProps({ accessibilityLabel: "Scroll to bottom" });
    await act(async () => {
      button.props.onPress();
    });
    expect(mocked.measuredEnd).toHaveBeenLastCalledWith(mocked.list, true);
    mocked.measuredEnd.mockClear();
    await act(async () => {
      view.list().onScroll(scrolled(1100));
      mocked.resize?.();
    });
    expect(mocked.measuredEnd).toHaveBeenCalledOnce();
  });

  it("lets a search reveal override opening follow so later layout cannot hide the result", async () => {
    await mount({ findOpen: true });
    await act(async () => {
      root!.root.findByType("FindBar" as never).props.onQuery("old prompt");
    });
    expect(mocked.list.scrollToIndex).toHaveBeenCalledWith({
      index: 0,
      animated: false,
      viewPosition: 0.3,
    });
    mocked.measuredEnd.mockClear();
    mocked.resize?.();
    expect(mocked.measuredEnd).not.toHaveBeenCalled();
  });

  it("counts and reveals a pending question card match outside the timeline rows", async () => {
    const view = await mount({ findOpen: true });
    const permission = {
      id: "perm-question",
      kind: "question",
      title: "Confirm choice",
      input: {
        questions: [
          {
            question: "Which invoice should I use?",
            options: [{ label: "Quarterly invoice" }],
          },
        ],
      },
    };
    await view.update({
      chat: {
        ...view.props.chat,
        agent: {
          status: "idle",
          cwd: "/work",
          pendingPermissions: [permission],
        } as unknown as NonNullable<ChatState["agent"]>,
      },
    });
    mocked.measuredEnd.mockClear();
    await act(async () => {
      root!.root.findByType("FindBar" as never).props.onQuery("quarterly invoice");
    });
    const bar = root!.root.findByType("FindBar" as never).props;
    expect(bar.total).toBe(1);
    expect(bar.position).toBe(1);
    expect(mocked.measuredEnd).toHaveBeenCalledWith(mocked.list, true);
  });

  it("lets a saved-message reveal override opening follow", async () => {
    const view = await mount();
    const bookmark = {
      botId: "bot",
      hostId: "host",
      chatId: "chat",
      rowKey: "e1",
      role: "user" as const,
      messageAt: 0,
      chatTitle: "chat",
      createdAt: new Date(0).toISOString(),
    };
    const complete = vi.fn();
    await view.update({
      chat: {
        ...view.props.chat,
        agent: { status: "idle", pendingPermissions: [] } as unknown as NonNullable<
          ChatState["agent"]
        >,
      },
      revealBookmark: bookmark,
      onRevealComplete: complete,
    });
    expect(mocked.list.scrollToIndex).toHaveBeenCalledWith({
      index: 0,
      animated: false,
      viewPosition: 0.3,
    });
    expect(complete).toHaveBeenCalled();
    mocked.measuredEnd.mockClear();
    mocked.resize?.();
    expect(mocked.measuredEnd).not.toHaveBeenCalled();
  });

  it("leaves inverted native scrolling unchanged and releases the web observer on unmount", async () => {
    const webView = await mount();
    expect(webView.list().inverted).toBe(false);
    await act(async () => {
      root!.unmount();
    });
    root = undefined;
    expect(mocked.disconnect).toHaveBeenCalledOnce();
    mocked.measuredEnd.mockClear();
    mocked.resize = null;
    const nativeView = await mount({ platform: "ios" });
    expect(nativeView.list().inverted).toBe(true);
    expect(mocked.resize).toBeNull();
    await act(async () => {
      nativeView.list().onScroll(scrolled(100));
    });
    expect(mocked.measuredEnd).not.toHaveBeenCalled();
  });
});
