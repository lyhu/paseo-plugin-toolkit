import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

const surfaceHarness = vi.hoisted(() => ({
  onStartChat: null as ((prompt: string, title: string) => void) | null,
  start: vi.fn(async () => "chat-new"),
  toast: { show: vi.fn(), error: vi.fn() },
  queryClient: {
    getQueryData: vi.fn(() => undefined),
    invalidateQueries: vi.fn(async () => undefined),
    setQueryData: vi.fn(),
  },
}));

vi.mock("react-native", () => ({
  Platform: {
    OS: "web",
    select: (options: Record<string, unknown>) => options.web ?? options.default,
  },
  Alert: { alert: vi.fn() },
  AppState: { addEventListener: () => ({ remove: () => undefined }), currentState: "active" },
  NativeModules: {},
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  StyleSheet: {
    create: (styles: unknown) => styles,
    flatten: (style: unknown) => style,
    hairlineWidth: 1,
  },
  Animated: { Value: class {} },
  Easing: {},
  BackHandler: { addEventListener: () => ({ remove: () => undefined }) },
  Dimensions: { get: () => ({ width: 1200, height: 800 }) },
  Keyboard: { addListener: () => ({ remove: () => undefined }) },
  LayoutAnimation: {},
  Image: "Image",
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  ScrollView: "ScrollView",
  useWindowDimensions: () => ({ width: 1200, height: 800 }),
}));

vi.mock("@getpaseo/plugin/client", () => ({
  useRpc: () => vi.fn(),
  useHosts: () => [],
  defineTranslations: () => ({ message: (key: string) => key }),
  useTranslation: () => ({ locale: "en", t: (key: string) => key }),
}));

vi.mock("@getpaseo/plugin/client/ui", () => {
  const Modal = Object.assign(() => null, { Content: () => null });
  return {
    Icon: "Icon",
    Modal,
    copyText: vi.fn(async () => undefined),
    useToast: () => surfaceHarness.toast,
    SettingsAction: "SettingsAction",
    SettingsCard: "SettingsCard",
    SettingsSection: "SettingsSection",
    SettingsSwitch: "SettingsSwitch",
    TextInput: "TextInput",
  };
});

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => surfaceHarness.queryClient,
  useQuery: () => ({ data: undefined, isLoading: false, isError: false, error: null }),
}));

vi.mock("../../client/bots/data", () => ({
  useBotHost: () => ({
    key: "local",
    online: true,
    isLocal: true,
    label: "Local",
    api: {},
  }),
  useChatInvalidation: () => undefined,
  useHostResolver: () => () => ({ key: "local", online: true, api: {} }),
  useProviders: () => ({ data: undefined }),
}));

vi.mock("../../client/bots/useBotSettings", () => {
  const values = {
    bots: [
      {
        id: "bot-1",
        name: "Atlas",
        hostId: null,
        archived: false,
        paused: false,
        pinned: false,
        provider: "codex",
      },
    ],
  };
  return {
    useBotSettings: () => ({
      settings: { status: "ready", revision: 1, error: null, values },
      latest: { current: { status: "ready", values } },
      commit: vi.fn(async () => true),
    }),
  };
});

vi.mock("../../client/bots/surface/use-bot-list-store", () => ({
  useBotListStore: () => ({
    drafts: {},
    uiOverride: null,
    patchBot: vi.fn(),
    updateBot: vi.fn(async () => true),
    flush: vi.fn(async () => true),
    currentUi: () => ({ collapsed: [], tab: "all" }),
    updateUi: vi.fn(),
  }),
}));

vi.mock("../../client/bots/surface/menus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../client/bots/surface/menus")>()),
  createSurfaceMenus: () => ({
    openBotMenu: vi.fn(),
    openTeamMenu: vi.fn(),
    openChatMenu: vi.fn(),
    openDisplayMenu: vi.fn(),
    openBotMenuFromPane: vi.fn(),
    toggleChatPin: vi.fn(),
    archiveChat: vi.fn(),
  }),
}));

vi.mock("../../client/bots/useSurfaceVisibility", () => ({
  useSurfaceVisibility: () => ({
    ref: vi.fn(),
    visible: true,
    isVisible: () => true,
  }),
}));

vi.mock("../../client/bots/chat/session/useChat", () => ({
  useChat: () => ({ loading: false, entries: [], agent: null, error: null }),
}));

vi.mock("../../client/bots/chat/start-hook", () => ({
  useChatStarter: () => ({ start: surfaceHarness.start, plan: vi.fn() }),
}));

vi.mock("../../client/bots/chat/composer/drafts", () => ({
  useDraftStore: () => ({ beginCreation: () => () => undefined }),
}));

vi.mock("../../client/bots/keyboard", () => ({
  useKeyboardHeight: () => 0,
  homeIndicatorInset: () => 0,
}));

vi.mock("../../client/bots/ui/tooltip", () => ({ useTooltipTheme: vi.fn() }));
vi.mock("../../client/bots/ui/Menu", async () => {
  const { createElement: element } = await import("react");
  return {
    MenuProvider: ({ children }: { children?: ReactNode }) => element("View", null, children),
    useMenu: () => ({ open: vi.fn() }),
  };
});
vi.mock("../../client/ui/typography", () => ({
  ui: (size: number) => size,
  useTypeScale: () => 0,
}));
vi.mock("../../client/bots/i18n", () => ({
  I18nProvider: ({ children }: { children?: ReactNode }) => children ?? null,
  useT: () => (key: string) => key,
  useI18n: () => ({ locale: "en" }),
  translate: (_locale: string, key: string) => key,
}));
vi.mock("../../client/bots/intent", () => ({ takeIntent: () => null }));
vi.mock("../../client/activity-tabs/routes", () => ({ claimActivityRoute: () => () => undefined }));
vi.mock("../../client/platform/web", () => ({
  hasTouchScreen: () => false,
  surfaceIsVisible: () => true,
  observeSurfaceVisibility: () => () => undefined,
}));
vi.mock("../../client/bots/Avatar", () => ({
  AvatarTheme: ({ children }: { children?: ReactNode }) => children ?? null,
}));
vi.mock("../../client/bots/BotDialogs", () => ({
  ExportDialog: () => null,
  NewBotDialog: () => null,
  RenameDialog: () => null,
}));
vi.mock("../../client/bots/BotSidebar", () => ({ BotSidebar: () => null }));
vi.mock("../../client/bots/ChatPane", () => ({ ChatPane: () => null }));
vi.mock("../../client/bots/panel/BotPanel", () => ({
  BotPanel: (props: { onStartChat?: (prompt: string, title: string) => void }) => {
    surfaceHarness.onStartChat = props.onStartChat ?? null;
    return null;
  },
  botSectionTitle: () => null,
}));
vi.mock("../../client/bots/library/LibraryView", () => ({ LibraryView: () => null }));
vi.mock("../../client/bots/PendingScreen", () => ({ PendingScreen: () => null }));
vi.mock("../../client/bots/Splash", () => ({ Splash: () => null }));
vi.mock("../../client/bots/teams/TeamMap", () => ({ TeamMap: () => null }));
vi.mock("../../client/bots/teams/TeamSheet", () => ({ TeamSheet: () => null }));
vi.mock("../../client/bots/teams/TeamFileDialog", () => ({ TeamFileDialog: () => null }));
vi.mock("../../client/bots/teams/TeamTabs", () => ({
  TeamTabsRow: () => null,
  TeamTabSwitcher: () => null,
}));
vi.mock("../../client/bots/surface/SurfaceLayout", async () => {
  const { createElement: element } = await import("react");
  return {
    SurfaceLayout: ({ pane, settingsPanel }: { pane?: ReactNode; settingsPanel?: ReactNode }) =>
      element("View", null, pane, settingsPanel),
  };
});
import { botsDeletedBy } from "../../shared/bots/changes";
import type { BotSettingsValues } from "../../shared/bots/bot";
import { memoryOverBudget, tidyMemoryPrompt } from "../../client/bots/panel/memory-tidy";
import { offerCleanup, shortPath, type BotDataSummary } from "../../client/bots/surface/delete-bot";
import { pauseStopMessage, runningChats, stopChats } from "../../client/bots/surface/menus";
import type { PaseoAgent } from "../../client/platform/paseo/types";
import { BotsSurface } from "../../client/bots/BotsSurface";
import { clearScreenNavigationState } from "../../client/bots/screen-navigation";
import { makeBot } from "./helpers";

const identity = (source: string, values?: Record<string, string | number | boolean>) =>
  values ? source.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => String(values[key])) : source;

describe("botsDeletedBy", () => {
  const values = {
    bots: [makeBot({ id: "a", name: "Alpha" }), makeBot({ id: "b", name: "Beta" })],
  } as unknown as BotSettingsValues;

  it("resolves delete_bot references by id or name before the changes are applied", () => {
    const found = botsDeletedBy(values, [
      { type: "delete_bot", bot: "Beta" },
      { type: "delete_bot", bot: "a" },
      { type: "delete_bot", bot: "b" },
    ] as never);
    expect(found.map((bot) => bot.id)).toEqual(["b", "a"]);
  });

  it("skips references it cannot resolve and ignores other changes", () => {
    expect(
      botsDeletedBy(values, [
        { type: "delete_bot", bot: "Nobody" },
        { type: "update_bot", bot: "a" },
      ] as never),
    ).toEqual([]);
  });
});

describe("tidy memory", () => {
  const size = { lines: 260, bytes: 30_500, maxLines: 200, maxBytes: 24_000 };

  it("counts either limit as over the budget", () => {
    expect(memoryOverBudget(size)).toBe(true);
    expect(memoryOverBudget({ ...size, lines: 150 })).toBe(true);
    expect(memoryOverBudget({ ...size, bytes: 1000 })).toBe(true);
    expect(memoryOverBudget({ ...size, lines: 200, bytes: 24_000 })).toBe(false);
  });

  it("tells the bot the current size, the budget and that nothing should be silently dropped", () => {
    const prompt = tidyMemoryPrompt(size);
    expect(prompt).toContain("260 lines (30.5 KB)");
    expect(prompt).toContain("200-line / 24.0 KB budget");
    expect(prompt).toContain("List anything you removed");
    expect(prompt).toContain("memory/");
  });
});

describe("pause helpers", () => {
  it("picks running and starting chats that are not archived", () => {
    const chats = [
      { id: "1", status: "running", archivedAt: null },
      { id: "2", status: "idle", archivedAt: null },
      { id: "3", status: "initializing", archivedAt: null },
      { id: "4", status: "running", archivedAt: "2026-01-01T00:00:00Z" },
    ] as unknown as PaseoAgent[];
    expect(runningChats(chats).map((chat) => chat.id)).toEqual(["1", "3"]);
  });

  it("stops every chat even when one fails", async () => {
    const stop = vi.fn(async (id: string) => {
      if (id === "2") throw new Error("nope");
    });
    const result = await stopChats([{ id: "1" }, { id: "2" }, { id: "3" }] as PaseoAgent[], stop);
    expect(stop).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ stopped: 2, failed: 1 });
  });

  it("explains what pausing holds back", () => {
    expect(pauseStopMessage("Inbox", 2, identity)).toContain("2 of its chats are still running");
  });
});

describe("embedded new chat prompts", () => {
  it("sends the first message for two consecutive prompted new chats on the same bot", async () => {
    clearScreenNavigationState();
    surfaceHarness.start.mockClear();
    surfaceHarness.onStartChat = null;
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    let tree: ReactTestRenderer | undefined;
    await act(async () => {
      tree = create(
        createElement(BotsSurface, {
          theme: {
            colors: {
              surface0: "#000",
              surface1: "#111",
              surface2: "#222",
              border: "#333",
              foreground: "#fff",
              foregroundMuted: "#999",
              accent: "#09f",
              accentForeground: "#fff",
              statusSuccess: "#0a0",
              statusWarning: "#fa0",
              statusDanger: "#f00",
            },
          },
          layout: { compact: false },
          host: { id: "local", label: "Local" },
          navigation: undefined,
          params: { botId: "bot-1", panel: "open" },
          screen: "bot-chat",
        } as never),
      );
    });
    const flush = () =>
      act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    await flush();
    const onStartChat = surfaceHarness.onStartChat as
      | ((prompt: string, title: string) => void)
      | null;
    if (!onStartChat) throw new Error("BotPanel did not render");

    await act(async () => onStartChat("整理记忆", "整理记忆"));
    await flush();
    // 第一次启动完成后 Bot 面板关闭；重新打开不必要，旧回调的闭包仍可发起下一次会话。
    await act(async () => onStartChat("Setup", "Setup"));
    await flush();

    expect(surfaceHarness.start).toHaveBeenCalledTimes(2);
    const calls = surfaceHarness.start.mock.calls as unknown as Array<
      [{ message: { text: string } }]
    >;
    const texts = calls.map((call) => call[0].message.text);
    expect(texts).toEqual(["整理记忆", "Setup"]);
    if (tree) await act(async () => tree!.unmount());
  });
});

describe("shortPath", () => {
  it("折叠 POSIX 与 Windows 用户目录，隐藏用户名", () => {
    expect(shortPath("/Users/alice/bots/alpha")).toBe("~/bots/alpha");
    expect(shortPath("/home/bob")).toBe("~");
    expect(shortPath("C:\\Users\\Alice\\bots\\alpha")).toBe("~\\bots\\alpha");
    expect(shortPath("d:/users/carol/work")).toBe("~/work");
  });

  it("不破坏其他路径", () => {
    expect(shortPath("/opt/data/alpha")).toBe("/opt/data/alpha");
    expect(shortPath("relative/bots/alpha")).toBe("relative/bots/alpha");
    expect(shortPath("C:\\ProgramData\\alpha")).toBe("C:\\ProgramData\\alpha");
  });
});

describe("offerCleanup", () => {
  const summary: BotDataSummary = {
    folder: "/Users/me/x",
    folderExists: true,
    files: 3,
    bytes: 100,
    partial: false,
    archivedChats: 0,
    journal: false,
    chats: 0,
    running: 0,
  };
  const deps = (confirm: boolean, data: BotDataSummary | null = summary) => ({
    botData: {
      summary: vi.fn(async () => data),
      cleanup: vi.fn(async () => ({ trash: "/Users/me/trash/a-1" })),
    },
    confirm: vi.fn(async () => confirm),
    toast: { show: vi.fn(), error: vi.fn() },
    errorText: (error: unknown) => String(error),
    tr: identity,
  });
  const bot = { id: "a", name: "Alpha", hostId: null };

  it("reads the summary, asks, and moves the data to the trash", async () => {
    const d = deps(true);
    await offerCleanup(bot, d);
    expect(d.botData.summary).toHaveBeenCalledWith("a", null);
    expect(d.botData.cleanup).toHaveBeenCalledWith("a");
    expect(d.toast.show).toHaveBeenCalledWith("Moved to ~/trash/a-1", { variant: "success" });
  });

  it("keeps the data when the user declines", async () => {
    const d = deps(false);
    await offerCleanup(bot, d);
    expect(d.botData.cleanup).not.toHaveBeenCalled();
  });

  it("asks nothing when there is no local data or a remote bot reports null", async () => {
    const none = deps(true, { ...summary, folderExists: false });
    await offerCleanup(bot, none);
    const remote = deps(true, null);
    await offerCleanup(bot, remote, null);
    expect(none.confirm).not.toHaveBeenCalled();
    expect(remote.confirm).not.toHaveBeenCalled();
    expect(remote.botData.summary).not.toHaveBeenCalled();
  });

  it("reports a failed summary read instead of treating it as no local data", async () => {
    const d = deps(true);
    d.botData.summary.mockRejectedValueOnce(new Error("disk offline"));
    await offerCleanup(bot, d);
    expect(d.confirm).not.toHaveBeenCalled();
    expect(d.botData.cleanup).not.toHaveBeenCalled();
    expect(d.toast.error).toHaveBeenCalledWith("Couldn't check local data: Error: disk offline");
  });

  it("reports a refused cleanup", async () => {
    const d = deps(true);
    d.botData.cleanup.mockRejectedValueOnce("still running");
    await offerCleanup(bot, d);
    expect(d.toast.error).toHaveBeenCalledWith("Couldn't clean up: still running");
  });
});
