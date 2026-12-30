import { describe, expect, it, vi } from "vitest";

// 菜单模块会间接引入 BotDialogs/原生 UI；这里只关心 entry 构造，替身足够。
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
  Image: "Image",
  View: "View",
  Text: "Text",
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  ScrollView: "ScrollView",
  useWindowDimensions: () => ({ width: 1200, height: 800 }),
}));
vi.mock("@getpaseo/plugin/client/ui", () => {
  const Modal = Object.assign(() => null, { Content: () => null });
  return {
    Icon: "Icon",
    Modal,
    copyText: vi.fn(async () => undefined),
    useToast: () => ({ show: vi.fn(), error: vi.fn() }),
    SettingsAction: "SettingsAction",
    SettingsCard: "SettingsCard",
    SettingsSection: "SettingsSection",
    SettingsSwitch: "SettingsSwitch",
    TextInput: "TextInput",
  };
});
vi.mock("@getpaseo/plugin/client", () => ({
  useRpc: () => vi.fn(),
  // i18n 模块在导入时构造 MESSAGES；这里给出最小替身，避免测试触发宿主文案运行时。
  defineTranslations: () => ({ message: (key: string) => key }),
  useTranslation: () => ({ locale: "en", t: (key: string) => key }),
}));

import {
  DEFAULT_BOT_LIST_UI,
  type Bot,
  type BotGroup,
  type BotListUi,
} from "../../shared/bots/bot";
import type { PaseoAgent } from "../../client/platform/paseo/types";
import type { MenuEntry, MenuSpec } from "../../client/bots/ui/Menu";
import { createSurfaceMenus, type SurfaceMenuDeps } from "../../client/bots/surface/menus";
import { readSessionList, runArchiveUndo } from "../../client/bots/chat/session-list-store";
import { makeBot } from "./helpers";

type ItemEntry = Exclude<MenuEntry, { kind: "separator" }>;

const labels = (entries: MenuEntry[]) =>
  entries.map((entry) => (entry.kind === "separator" ? "---" : entry.label));
const item = (entries: MenuEntry[], label: string) =>
  entries.find((entry): entry is ItemEntry => entry.kind !== "separator" && entry.label === label);

/** tanstack 的 getQueryData 是泛型方法，测试里按用到的返回类型收窄即可。 */
const queryClient = (chats: PaseoAgent[] = []) =>
  ({
    getQueryData: () => chats,
    invalidateQueries: async () => undefined,
  }) as unknown as SurfaceMenuDeps["queryClient"];

function setup(overrides: Partial<SurfaceMenuDeps> = {}) {
  const opened: MenuSpec[] = [];
  const dispatch = vi.fn();
  const updateUi = vi.fn();
  const toast = { show: vi.fn(), error: vi.fn() };
  const deps: SurfaceMenuDeps = {
    menu: { open: (spec) => opened.push(spec) },
    queryClient: queryClient(),
    dispatch,
    resolveHost: () => ({ key: "host-1", online: true, api: null }),
    navigation: undefined,
    listUi: DEFAULT_BOT_LIST_UI,
    archivedCount: 0,
    openScreen: undefined,
    toast,
    updateUi,
    updateBot: vi.fn(async () => true),
    flush: vi.fn(async () => undefined),
    commit: vi.fn(async (values) => values),
    select: vi.fn(),
    openPanel: vi.fn(),
    duplicate: vi.fn(async () => undefined),
    removeBot: vi.fn(async () => undefined),
    deleteTeam: vi.fn(async () => true),
    moveBot: () => undefined,
    copy: vi.fn(),
    paneRef: { current: null },
    selectionRef: { current: "" },
    selectionKey: "",
    selection: null,
    canEditChatTitle: () => true,
    onGenerateChatTitle: vi.fn(async () => undefined),
    onRenameChat: vi.fn(),
    ...overrides,
  };
  return { menus: createSurfaceMenus(deps), opened, dispatch, updateUi, toast, deps };
}

const ui = (patch: Partial<BotListUi> = {}): BotListUi => ({ ...DEFAULT_BOT_LIST_UI, ...patch });

describe("Bots surface menus", () => {
  it("builds the bot menu from BotDialogs with the current pin/archive state", () => {
    const bot: Bot = makeBot({ pinned: false, archived: false });
    const { menus, opened, deps } = setup();

    menus.openBotMenu(bot, { x: 10, y: 20, width: 4, height: 4 }, "kebab");

    const spec = opened[0]!;
    expect(spec).toMatchObject({
      title: "Bot actions",
      heading: bot.name,
      width: 220,
      align: "end",
    });
    // 打开 → 编辑 → 复用与导出 → 归档 → 删除，各组以分隔线隔开。
    expect(labels(spec.entries)).toEqual([
      "Open bot settings",
      "---",
      "Pin to top",
      "Rename…",
      "---",
      "Make a copy",
      "Save as preset",
      "Export…",
      "Copy bot ID",
      "---",
      "Archive bot",
      "---",
      "Delete bot…",
    ]);
    // 没有可移动邻居时不显示 Move up / Move down。
    expect(item(spec.entries, "Move up")).toBeUndefined();
    expect(item(spec.entries, "Make a copy")?.pendingLabel).toBe("Duplicating...");
    expect(item(spec.entries, "Delete bot…")?.destructive).toBe(true);

    item(spec.entries, "Pin to top")!.onSelect();
    expect(deps.updateBot).toHaveBeenCalledWith("bot-1", { pinned: true });

    // context 菜单左对齐，kebab 右对齐。
    menus.openBotMenu(makeBot({ archived: true }), { x: 0, y: 0, width: 0, height: 0 }, "context");
    expect(opened[1]).toMatchObject({ align: "start" });
    expect(labels(opened[1]!.entries)).toContain("Unarchive bot");
  });

  it("adds Open in Paseo only when navigation, a workspace and an online host are available", () => {
    const openWorkspace = vi.fn();
    const chats = [{ id: "chat-1", workspaceId: "ws-1" }] as unknown as PaseoAgent[];
    const { menus, opened } = setup({
      navigation: { openWorkspace } as never,
      queryClient: queryClient(chats),
    });

    menus.openBotMenu(makeBot(), { x: 0, y: 0, width: 0, height: 0 }, "kebab");
    const entry = item(opened[0]!.entries, "Open in Paseo");
    expect(entry).toBeDefined();
    entry!.onSelect();
    expect(openWorkspace).toHaveBeenCalledWith({ workspaceId: "ws-1", serverId: "host-1" });

    // 离线时即便有 workspace 也不提供。
    const offline = setup({
      navigation: { openWorkspace } as never,
      resolveHost: () => ({ key: "host-1", online: false, api: null }),
      queryClient: queryClient(chats),
    });
    offline.menus.openBotMenu(makeBot(), { x: 0, y: 0, width: 0, height: 0 }, "kebab");
    expect(item(offline.opened[0]!.entries, "Open in Paseo")).toBeUndefined();
  });

  it("keeps the team menu structure and dispatches its actions", () => {
    const group = {
      id: "team-1",
      name: "Research",
      memberIds: [],
      leadId: null,
    } as unknown as BotGroup;
    const { menus, opened, dispatch, deps } = setup();

    menus.openTeamMenu(group, { x: 1, y: 2, width: 0, height: 0 });

    const spec = opened[0]!;
    expect(spec).toMatchObject({ title: "Team actions", width: 200, align: "end" });
    expect(labels(spec.entries)).toEqual(["Edit team…", "Open team map", "---", "Delete team…"]);
    expect(item(spec.entries, "Delete team…")?.destructive).toBe(true);

    item(spec.entries, "Open team map")!.onSelect();
    expect(dispatch).toHaveBeenCalledWith({ type: "OPEN_TEAM_MAP" });
    item(spec.entries, "Delete team…")!.onSelect();
    expect(deps.deleteTeam).toHaveBeenCalledWith(group);
  });

  it("targets the selected chat for title actions and disables them on another host", async () => {
    const bot = makeBot();
    const chat = { id: "chat-1", workspaceId: "ws-1", title: "旧标题" } as PaseoAgent;
    const anchor = { x: 0, y: 0, width: 0, height: 0 };
    const context = { siblings: [chat.id], pinned: false };
    const { menus, opened, deps } = setup();
    menus.openChatMenu(bot, chat, anchor, "kebab", context);
    const entries = opened[0]!.entries;
    await item(entries, "Generate title")!.onSelect();
    item(entries, "Rename…")!.onSelect();
    expect(deps.onGenerateChatTitle).toHaveBeenCalledWith(bot, chat);
    expect(deps.onRenameChat).toHaveBeenCalledWith(bot, chat);

    // 聊天头部的 Bot 菜单里，标题操作作用于会话而非 Bot：写明「会话」并单独成组。
    menus.openBotMenu(bot, anchor, "kebab", chat);
    expect(labels(opened[1]!.entries).slice(0, 4)).toEqual([
      "Generate chat title",
      "Rename chat…",
      "---",
      "Open bot settings",
    ]);
    item(opened[1]!.entries, "Rename chat…")!.onSelect();
    expect(deps.onRenameChat).toHaveBeenCalledTimes(2);

    const remote = setup({ canEditChatTitle: () => false });
    remote.menus.openChatMenu(bot, chat, anchor, "context", context);
    expect(item(remote.opened[0]!.entries, "Generate title")?.disabled).toBe(true);
    expect(item(remote.opened[0]!.entries, "Rename…")?.disabled).toBe(true);
  });

  it("puts Open in Paseo in its own group at the top of the chat menu", () => {
    const openAgent = vi.fn();
    const chat = { id: "chat-1", cwd: "/work" } as unknown as PaseoAgent;
    const { menus, opened } = setup({ navigation: { openAgent } as never });
    menus.openChatMenu(makeBot(), chat, { x: 0, y: 0, width: 0, height: 0 }, "kebab", {
      siblings: [chat.id],
      pinned: true,
    });
    expect(labels(opened[0]!.entries).slice(0, 3)).toEqual(["Open in Paseo", "---", "Unpin"]);
    item(opened[0]!.entries, "Open in Paseo")!.onSelect();
    expect(openAgent).toHaveBeenCalledWith({ agentId: "chat-1", serverId: "host-1" });
  });

  it("hides chat move entries for pinned chats or activity order", () => {
    const chat = { id: "chat-1", cwd: "/work" } as unknown as PaseoAgent;
    const pinned = setup({ listUi: ui({ chatSort: "manual" }) });
    pinned.menus.openChatMenu(makeBot(), chat, { x: 0, y: 0, width: 0, height: 0 }, "kebab", {
      siblings: ["chat-1", "chat-2"],
      pinned: true,
    });
    expect(item(pinned.opened[0]!.entries, "Move up")).toBeUndefined();
    expect(item(pinned.opened[0]!.entries, "Move down")).toBeUndefined();

    const activity = setup({ listUi: ui({ chatSort: "activity" }) });
    activity.menus.openChatMenu(makeBot(), chat, { x: 0, y: 0, width: 0, height: 0 }, "kebab", {
      siblings: ["chat-1", "chat-2"],
      pinned: false,
    });
    expect(item(activity.opened[0]!.entries, "Move up")).toBeUndefined();
  });

  it("shows disabled move directions at the edges of manual chat order", () => {
    const chat = { id: "chat-1", cwd: null, title: "[Atlas] 设计方案" } as unknown as PaseoAgent;
    const { menus, opened, toast } = setup({ listUi: ui({ chatSort: "manual" }) });

    menus.openChatMenu(makeBot(), chat, { x: 0, y: 0, width: 0, height: 0 }, "kebab", {
      siblings: ["chat-1", "chat-2"],
      pinned: false,
    });
    const entries = opened[0]!.entries;
    expect(opened[0]).toMatchObject({ heading: "设计方案", width: 220 });
    // 编辑（置顶、标题、上下移）→ 复制 → 归档。
    expect(labels(entries)).toEqual([
      "Pin to top",
      "Generate title",
      "Rename…",
      "Move up",
      "Move down",
      "---",
      "Copy chat transcript",
      "Copy path",
      "Copy Agent ID",
      "---",
      "Archive chat",
    ]);
    expect(item(entries, "Move up")?.disabled).toBe(true);
    expect(item(entries, "Move down")?.disabled).toBe(false);

    // 路径缺失时复制路径给出错误，而不是静默失败。
    item(entries, "Copy path")!.onSelect();
    expect(toast.error).toHaveBeenCalledWith("Chat path not available");
  });

  it("toggles chat pins from the row shortcut", () => {
    const bot = makeBot();
    const chat = { id: "chat-1" } as PaseoAgent;
    const { menus, updateUi } = setup();
    menus.toggleChatPin(bot, chat, false);
    const pin = updateUi.mock.calls[0]![0] as (current: BotListUi) => BotListUi;
    expect(pin(ui()).pinnedChats).toEqual([{ botId: bot.id, chatId: "chat-1" }]);

    menus.toggleChatPin(bot, chat, true);
    const unpin = updateUi.mock.calls[1]![0] as (current: BotListUi) => BotListUi;
    expect(unpin(ui({ pinnedChats: [{ botId: bot.id, chatId: "chat-1" }] })).pinnedChats).toEqual(
      [],
    );
  });

  it("archives a chat from the row shortcut without confirming and offers undo", async () => {
    const bot = makeBot();
    const chat = { id: "chat-1", title: "[Atlas] 设计方案" } as PaseoAgent;
    const archive = vi.fn(async () => undefined);
    const unarchive = vi.fn(async () => undefined);
    const refresh = vi.fn(async () => ({ agent: { archivedAt: null } }));
    const invalidateQueries = vi.fn(async () => undefined);
    const { menus, opened, updateUi } = setup({
      resolveHost: () => ({
        key: "host-1",
        online: true,
        api: { agents: { ref: () => ({ archive, unarchive, refresh }) } } as never,
      }),
      queryClient: { getQueryData: () => [], invalidateQueries } as never,
    });
    await menus.archiveChat(bot, chat, true);
    expect(opened).toEqual([]);
    expect(archive).toHaveBeenCalledOnce();
    expect(updateUi).toHaveBeenCalledOnce();
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["paseo-bots", "chats", "host-1", bot.id],
    });
    const undo = readSessionList().undo;
    expect(undo).toMatchObject({ hostKey: "host-1", botId: bot.id, chatId: "chat-1" });
    expect(readSessionList().open).toBe(true);

    await runArchiveUndo(String);
    expect(unarchive).toHaveBeenCalledOnce();
    expect(readSessionList().undo).toBeNull();
    // 撤销后恢复归档前的置顶。
    const repin = updateUi.mock.calls[1]![0] as (current: BotListUi) => BotListUi;
    expect(repin(ui()).pinnedChats).toEqual([{ botId: bot.id, chatId: "chat-1" }]);
  });

  it("reflects display preferences and only offers routines with openScreen", () => {
    const { menus, opened, updateUi } = setup({
      archivedCount: 3,
      listUi: ui({ showArchived: false, chatSort: "manual" }),
    });

    menus.openDisplayMenu({ x: 0, y: 0, width: 0, height: 0 });
    const spec = opened[0]!;
    expect(spec).toMatchObject({ title: "Bots", width: 232 });
    expect(item(spec.entries, "Archived bots")?.trailing).toBe("Hidden (3)");
    expect(item(spec.entries, "Chat order")?.trailing).toBe("Manual");
    expect(item(spec.entries, "Manage routines")).toBeUndefined();

    item(spec.entries, "Archived bots")!.onSelect();
    expect(updateUi).toHaveBeenCalledTimes(1);
    const toggleArchived = updateUi.mock.calls[0]![0] as (current: BotListUi) => BotListUi;
    expect(toggleArchived(ui())).toMatchObject({ showArchived: true });

    item(spec.entries, "Chat order")!.onSelect();
    const toggleOrder = updateUi.mock.calls[1]![0] as (current: BotListUi) => BotListUi;
    expect(toggleOrder(ui({ chatSort: "manual" }))).toMatchObject({ chatSort: "activity" });

    const withScreen = setup({ openScreen: vi.fn(), listUi: ui({ showArchived: true }) });
    withScreen.menus.openDisplayMenu({ x: 0, y: 0, width: 0, height: 0 });
    expect(labels(withScreen.opened[0]!.entries)).toEqual([
      "Archived bots",
      "Chat order",
      "---",
      "Manage routines",
    ]);
    expect(item(withScreen.opened[0]!.entries, "Archived bots")?.trailing).toBe("Shown");
    item(withScreen.opened[0]!.entries, "Manage routines")!.onSelect();
    expect(withScreen.opened).toHaveLength(1);
  });
});
