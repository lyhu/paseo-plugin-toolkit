import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatPane, type ChatPaneProps } from "../../client/bots/ChatPane";
import { useDraftStore } from "../../client/bots/chat/composer/drafts";
import { I18nValueProvider } from "../../client/bots/i18n";
import type { ArchivedChatView } from "../../client/bots/ChatPane";
import type { StoredBotChatMeta } from "../../shared/bots/chat-records";
import { makeBot } from "./helpers";

vi.mock("react-native", () => ({
  Platform: { OS: "web", select: (values: { web: string }) => values.web },
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  Image: "Image",
  ScrollView: "ScrollView",
}));
vi.mock("@getpaseo/plugin/client", () => ({
  defineTranslations: (value: unknown) => value,
  useSettings: () => ({ status: "loading" }),
  useRpc: () => vi.fn(),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  AgentChat: undefined,
  Icon: "Icon",
  ScrollView: "ScrollView",
  useToast: () => ({ error: vi.fn(), show: vi.fn() }),
  copyText: vi.fn(async () => {}),
}));
vi.mock("../../client/bots/chat/Composer", () => ({ Composer: "Composer" }));
vi.mock("../../client/bots/chat/Stream", () => ({ ChatStream: "ChatStream" }));
vi.mock("../../client/bots/chat/NativeChat", () => ({ NativeChat: "NativeChat" }));
vi.mock("../../client/platform/web", () => ({
  readWebStorage: () => null,
  listenForFind: () => () => {},
}));
vi.mock("../../client/bots/chat/composer/storage", () => ({
  useDeviceStorage: () => storage,
}));

vi.mock("../../client/bots/chat/SessionList", () => ({
  SessionList: "SessionList",
  SessionListColumn: "SessionListColumn",
}));
vi.mock("../../client/bots/chat/Bookmarks", () => ({
  BookmarksSheet: "BookmarksSheet",
  useMessageBookmarks: () => ({
    ready: false,
    bookmarks: [],
    savedRows: [],
    change: vi.fn(),
  }),
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let storage: object;
let root: ReactTestRenderer | undefined;
let drafts: ReturnType<typeof useDraftStore>;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  await drafts.flush();
});

async function render(patch: Partial<ChatPaneProps> = {}) {
  storage = {
    readItemSync: () => null,
    readItem: async () => null,
    writeItem: async () => {},
    subscribe: () => () => {},
  };
  const props: ChatPaneProps = {
    theme: {
      colors: {
        surface0: "#111",
        surface1: "#222",
        surface2: "#333",
        foreground: "#eee",
        foregroundMuted: "#999",
        border: "#444",
        accent: "#fff",
      },
    } as never,
    bot: makeBot({ name: "运维机器人" }),
    host: { key: "local", label: "Local", isLocal: true, online: true, api: {} as never },
    chat: {
      entries: [],
      agent: null,
      loading: false,
      error: "Agent not found",
      hasOlder: false,
      loadingOlder: false,
      retrying: false,
      loadOlder: vi.fn(),
      retry: vi.fn(),
    } as never,
    chatId: "chat-1",
    panelOpen: false,
    layout: { compact: false, platform: "web" },
    keyboardOpen: false,
    typeVersion: 0,
    onBotMenu: vi.fn(),
    onTogglePanel: vi.fn(),
    onOpenChat: vi.fn(),
    onStart: vi.fn(),
    ...patch,
  };
  function Pane() {
    drafts = useDraftStore();
    return (
      <I18nValueProvider locale="zh-CN">
        <ChatPane {...props} />
      </I18nValueProvider>
    );
  }
  await act(async () => {
    root = create(<Pane />);
  });
}

function textNodes(): string[] {
  return root!.root
    .findAllByType("Text" as never)
    .map((node) => String((node.props as { children?: unknown }).children ?? ""));
}

function streamChat(): { entries: { item: { type: string; text: string }; seqStart: number }[] } {
  const stream = root!.root.findAllByType("ChatStream" as never)[0];
  return (stream!.props as { chat: never }).chat;
}

describe("只读会话（Paseo 列表已不再返回）", () => {
  const meta: StoredBotChatMeta = {
    id: "chat-1",
    botId: "bot-1",
    title: "排查故障",
    createdAt: "2026-12-28T00:00:00.000Z",
    updatedAt: "2026-12-28T01:00:00.000Z",
    archivedAt: "2026-12-29T06:26:46.995Z",
    provider: "dsh-pi",
    presence: "gone",
    lastSeenAt: null,
    lastProbedAt: null,
    probeStreak: 1,
    messageCount: 2,
    transcript: { state: "complete", capturedAt: null, activityAt: null, truncated: false },
  };
  const gone: ArchivedChatView = {
    mode: "gone",
    chat: meta,
    messages: [
      { id: "m1", role: "user", text: "帮我排查服务故障", seq: 4 },
      { id: "seq-7", role: "assistant", text: "已定位到磁盘写满", seq: 7 },
    ],
  };

  it("Paseo 读不到时用 ChatStream 渲染本地副本，序号沿用 Paseo，不渲染输入框", async () => {
    await render({ archive: gone });
    const texts = textNodes().join("\n");
    expect(texts).toContain("来自 Toolkit 本地存档");
    expect(root!.root.findAllByType("Composer" as never)).toHaveLength(0);
    expect(root!.root.findAllByType("NativeChat" as never)).toHaveLength(0);
    const chat = streamChat();
    expect(chat.entries.map((entry) => [entry.item.type, entry.item.text, entry.seqStart])).toEqual(
      [
        ["user_message", "帮我排查服务故障", 4],
        ["assistant_message", "已定位到磁盘写满", 7],
      ],
    );
  });

  it("部分保存的副本提示只保存了部分消息", async () => {
    await render({
      archive: {
        ...gone,
        chat: { ...meta, transcript: { ...meta.transcript, state: "partial" } },
      },
    });
    expect(textNodes().join("\n")).toContain("此会话只保存了部分消息。");
  });

  it("已脱离的会话继续读 Paseo 时间线，只读且不显示输入框", async () => {
    await render({
      archive: { mode: "detached", chat: { ...meta, presence: "detached" }, messages: null },
      chat: {
        entries: [{ item: { type: "user_message", text: "Paseo 历史" }, seqStart: 1 }],
        agent: null,
        loading: false,
        error: null,
        hasOlder: false,
        loadingOlder: false,
        retrying: false,
        loadOlder: vi.fn(),
        retry: vi.fn(),
      } as never,
    });
    expect(textNodes().join("\n")).toContain("已脱离 Paseo 列表");
    expect(root!.root.findAllByType("Composer" as never)).toHaveLength(0);
    expect(streamChat().entries[0]?.item.text).toBe("Paseo 历史");
  });

  it("Paseo 仍提供该会话时继续使用在线聊天，不显示存档提示", async () => {
    const liveAgent = {
      id: "chat-1",
      title: "排查故障",
      status: "idle",
      pendingPermissions: [],
      archivedAt: null,
      labels: {},
      provider: "dsh-pi",
      cwd: "/tmp",
      createdAt: "2026-12-28T00:00:00.000Z",
      updatedAt: "2026-12-28T01:00:00.000Z",
      lastUserMessageAt: null,
    };
    await render({
      chat: {
        entries: [{ item: { type: "user_message", text: "在线消息" } }],
        agent: liveAgent,
        loading: false,
        error: null,
        hasOlder: false,
        loadingOlder: false,
        retrying: false,
        loadOlder: vi.fn(),
        retry: vi.fn(),
      } as never,
    });
    const texts = textNodes().join("\n");
    expect(texts).not.toContain("来自 Toolkit 本地存档");
    expect(root!.root.findAllByType("ChatStream" as never)).toHaveLength(1);
    expect(root!.root.findAllByType("Composer" as never)).toHaveLength(1);
  });
});
