import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { copyText, SettingsAction, SettingsCard, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  type LayoutRectangle,
  Platform,
  Text,
  View,
} from "react-native";
import {
  applyDefaults,
  DEFAULT_BOT_DEFAULTS,
  DEFAULT_BOT_LIST_UI,
  EMPTY_LIBRARY,
  newBotId,
  newGroupId,
  type Bot,
  type BotGroup,
  type Library,
} from "../../shared/bots/bot";
import { saveTeam, tabOf, teamTabs } from "../../shared/bots/groups";
import { addImportedBots } from "../../shared/bots/library";
import { syncBotWorkspaceTitle } from "../../shared/bots/chat";
import { botChatRecordRpc } from "../../shared/bots/rpc/chat-records";
import { botDataCleanupRpc, botDataSummaryRpc, ensureBotHomeRpc } from "../../shared/bots/rpc/core";
import { exportBotRpc, importBotRpc, importTeamRpc } from "../../shared/bots/rpc/share";
import { renameTitle, startTitle, readTitle, working } from "../../shared/session-title/contracts";
import { validManualTitle } from "../../shared/session-title/title";
import type { PaseoAgent } from "../platform/paseo/types";
import { botFromPreset, newBot } from "../../shared/bots/templates";
import { AvatarTheme } from "./Avatar";
import { ExportDialog, NewBotDialog, RenameDialog } from "./BotDialogs";
import { selectSidebarChat, useBotSidebar } from "./sidebar-state";
import { claimActivityRoute } from "../activity-tabs/routes";
import { BotSidebar, type Selection } from "./BotSidebar";
import { ChatPane, type ArchivedChatView, type OutgoingMessage } from "./ChatPane";
import {
  useBotHost,
  useChatInvalidation,
  useHostResolver,
  useProviders,
  type LocalHost,
} from "./data";
import { takeIntent } from "./intent";
import { LibraryView } from "./library/LibraryView";
import { LibraryNavigation, type LibraryTarget } from "./navigation";
import { PendingScreen } from "./PendingScreen";
import {
  botChatTitle,
  chatScreen,
  chatSelectionKey,
  libraryScreen as libraryRoute,
  rememberStartedChat,
  claimAutomaticChat,
  retryAutomaticChat,
  teamMapScreen,
  type BotScreen,
} from "./screen-navigation";
import { Splash } from "./Splash";
import { TeamMap } from "./teams/TeamMap";
import { TeamSheet } from "./teams/TeamSheet";
import { TeamFileDialog } from "./teams/TeamFileDialog";
import { TeamTabsRow, TeamTabSwitcher } from "./teams/TeamTabs";
import { hasTouchScreen } from "../platform/web";
import { fitColumns, isTouchLayout } from "../../shared/bots/layout";
import { confirmDialog, errorText, nativeTokens } from "../ui/native";
import { MenuProvider, useMenu } from "./ui/Menu";
import { useTooltipTheme } from "../ui/tooltip";
import { homeIndicatorInset, useKeyboardHeight } from "./keyboard";
import { newMessageId } from "./chat/session/outbox";
import { newUuid } from "../../shared/bots/uuid";
import { BotPanel, botSectionTitle, type SectionId } from "./panel/BotPanel";
import { useBotSettings } from "./useBotSettings";
import { useChat } from "./chat/session/useChat";
import { useChatStarter } from "./chat/start-hook";
import { ui, useTypeScale } from "../ui/typography";
import { mergeBotEdit } from "../../shared/bots/bot-edits";
import { initialSurfaceState, surfaceReducer, type SurfaceState } from "./surface/state";
import { useBotListStore } from "./surface/use-bot-list-store";
import { createSurfaceMenus } from "./surface/menus";
import type { BotDataActions } from "./surface/delete-bot";
import { SurfaceLayout } from "./surface/SurfaceLayout";
import { useSurfaceVisibility } from "./useSurfaceVisibility";
import { useDraftStore } from "./chat/composer/drafts";
import { composerDraftKey } from "./chat/composer/logic";
import {
  buildDuplicateBot,
  buildMoveBotMutation,
  buildReorderBotMutation,
  deleteTeamSettings,
  readyDefaultProvider,
  removeBotListUi,
  removeBotSettings,
} from "./surface/commands";
import { moveSentAttachments } from "./chat/session/outbox";
import { stopAgent } from "./stop-agent";
import { I18nProvider, useT, useI18n, translate } from "./i18n";

const SETUP_PROMPT =
  "Let's set you up. Interview me one short question at a time about what I want from you, how I like to work, and what you should never do. " +
  "Then propose standing instructions for yourself and a starting MEMORY.md. Write the memory file once I confirm, and give me the instructions to paste into your Soul settings.";

interface BotsSurfaceProps extends PluginScreenProps {
  screen?: BotScreen;
  sidebarOnly?: boolean;
}

export function BotsSurface(props: BotsSurfaceProps) {
  const { colors } = props.theme;
  useTooltipTheme(colors);
  return (
    <I18nProvider>
      <MenuProvider colors={colors} compact={props.layout.compact}>
        <AvatarTheme dark={nativeTokens(colors).dark}>
          <BotsSurfaceContent {...props} />
        </AvatarTheme>
      </MenuProvider>
    </I18nProvider>
  );
}

function BotsSurfaceContent({
  theme,
  layout,
  host,
  navigation,
  params,
  screen = "bots",
  openScreen,
  sidebarOnly = false,
}: BotsSurfaceProps) {
  const { colors } = theme;
  const tr = useT();
  const { locale } = useI18n();
  const { settings, latest, commit } = useBotSettings();
  const toast = useToast();
  const menu = useMenu();
  const surfaceVisibility = useSurfaceVisibility();
  const queryClient = useQueryClient();
  const localHost: LocalHost = { id: host.id, label: host.label };
  const localProviders = useProviders(useBotHost(null, localHost));
  const resolveHost = useHostResolver(localHost);
  const exportBot = useRpc(exportBotRpc);
  const importBot = useRpc(importBotRpc);
  const importTeam = useRpc(importTeamRpc);
  const startChatTitle = useRpc(startTitle);
  const readChatTitle = useRpc(readTitle);
  const renameChatTitle = useRpc(renameTitle);
  const loadBotData = useRpc(botDataSummaryRpc);
  const cleanupBotData = useRpc(botDataCleanupRpc);
  const [chatRename, setChatRename] = useState<{ bot: Bot; chat: PaseoAgent } | null>(null);
  /** 内嵌布局下带 prompt 新会话的一次性 draft 标识，保证每个新会话只自动发送一次。 */
  const [embeddedDraftId, setEmbeddedDraftId] = useState<string | null>(null);
  const titlePollAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    titlePollAbortRef.current = controller;
    return () => {
      controller.abort();
      if (titlePollAbortRef.current === controller) titlePollAbortRef.current = null;
    };
  }, []);

  const activity = useBotSidebar(host.id);
  const routed = sidebarOnly || (layout.compact && !!openScreen);
  const currentRoute = () => ({
    screen,
    params,
    compact: layout.compact,
    hostId: host.id,
    section: botSectionTitle(params.section) ? (params.section as SectionId) : null,
  });
  const [surface, dispatch] = useReducer(
    (state: SurfaceState, action: Parameters<typeof surfaceReducer>[1]) =>
      surfaceReducer(state, action).state,
    undefined,
    () => initialSurfaceState(currentRoute()),
  );
  const {
    selection,
    panel,
    panelVersion,
    creating,
    teamMap,
    pendingView,
    editingTeam,
    teamFile,
    libraryView,
    renaming,
    exporting,
  } = surface;
  useEffect(() => {
    if (!sidebarOnly && selection && surfaceVisibility.visible)
      selectSidebarChat(host.id, selection);
  }, [host.id, sidebarOnly, selection, surfaceVisibility.visible]);
  // 机器人页面在右侧可见时声明归属并记住当前页面，供活动栏联动右侧工作区。
  const claimedRoute = JSON.stringify([screen, params]);
  const routedScreen = !sidebarOnly && !!openScreen;
  useEffect(() => {
    if (!routedScreen || !surfaceVisibility.visible) return;
    const [screenId, routeParams] = JSON.parse(claimedRoute) as [string, Record<string, string>];
    return claimActivityRoute("bots", { screenId, params: routeParams });
  }, [routedScreen, surfaceVisibility.visible, claimedRoute]);
  // 内嵌布局没有路由 draftId：带 prompt 的新会话使用一次性标识，避免同一 Bot 的第二次 prompt
  // 与第一次共用 selectionKey 而被 claimAutomaticChat 当成重复丢弃。
  const embeddedDraft =
    selection?.chatId === null && selection.prompt && !params.draftId
      ? (embeddedDraftId ?? undefined)
      : undefined;
  const selectionKey = chatSelectionKey(host.id, selection, params.draftId ?? embeddedDraft);
  const selectionRef = useRef(selectionKey);
  const titleNavigation = useRef<string>(null);
  selectionRef.current = selectionKey;
  const { title: routeTitle, ...selectionParams } = params;
  const routeKey = JSON.stringify([screen, selectionParams, layout.compact]);
  const previousRoute = useRef(routeKey);
  useEffect(() => {
    if (previousRoute.current === routeKey) return;
    previousRoute.current = routeKey;
    dispatch({ type: "ROUTE_RESET", route: currentRoute() });
  }, [routeKey]);
  const paneRef = useRef<View>(null);
  const keyboardHeight = useKeyboardHeight();
  /** The home indicator on phones; the keyboard covers it while it's up. */
  const bottomInset = keyboardHeight > 0 ? 0 : homeIndicatorInset();
  const [surfaceWidth, setSurfaceWidth] = useState(0);
  /** Widths while a resize handle is being dragged; saved to the list UI on release. */
  const [dragWidths, setDragWidths] = useState<{ list?: number; panel?: number; nav?: number }>({});
  // Re-renders the whole surface when platform accessibility text scaling changes.
  const typeVersion = useTypeScale();
  useChatInvalidation(localHost);

  // ------------------------------------------------------------ persistence
  const { drafts, uiOverride, patchBot, updateBot, flush, currentUi, updateUi } = useBotListStore(
    latest,
    commit,
  );

  /** Opens Skills & Tools. Unsaved bot edits are saved first so the library sees them. */
  const enterLibrary = (target: LibraryTarget | null) => {
    void flush();
    if (routed) {
      const values = latest.current.status === "ready" ? latest.current.values : null;
      const title =
        target?.kind === "mcp"
          ? values?.library?.mcpServers.find((entry) => entry.id === target.id)?.name
          : undefined;
      openScreen!(libraryRoute(target, title));
      return;
    }
    dispatch({ type: "OPEN_LIBRARY", target });
  };

  // One step back through the Bots screen, as Paseo's own screens go back: a settings page to
  // the settings list, then the settings, Skills & Tools (page, then list), and on phones the
  // team map or a chat back to the bot list. Android's Back and the phone swipes use it; with
  // nothing left to step back from, Back leaves the plugin.
  const surfaceRef = useRef(surface);
  surfaceRef.current = surface;
  const goBack = (): boolean => {
    const result = surfaceReducer(surfaceRef.current, { type: "BACK", compact: layout.compact });
    if (!result.handled) return false;
    surfaceRef.current = result.state;
    dispatch({ type: "BACK", compact: layout.compact });
    return true;
  };
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  useEffect(() => {
    if (Platform.OS !== "android" || routed) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () =>
      goBackRef.current(),
    );
    return () => subscription.remove();
  }, [routed]);

  // "New bot" from the Command Center opens a fresh Bots screen; only that one consumes it.
  useEffect(() => {
    if (sidebarOnly) return;
    const intent = takeIntent();
    if (intent?.kind === "new-bot") dispatch({ type: "OPEN_NEW_BOT" });
  }, []);

  if (settings.status !== "ready") {
    return (
      <View
        style={{
          flex: 1,
          padding: 24,
          gap: 12,
          backgroundColor: colors.surface0,
          justifyContent: settings.status === "loading" ? "center" : "flex-start",
          alignItems: settings.status === "loading" ? "center" : "stretch",
        }}
      >
        {settings.status === "loading" ? (
          <ActivityIndicator
            size="large"
            color={colors.foregroundMuted}
            accessibilityLabel={tr("Loading bots")}
          />
        ) : (
          <Text style={{ fontSize: ui(14), color: colors.statusDanger }}>
            {tr("Couldn't read bots: {{error}}", { error: settings.error })}
          </Text>
        )}
        {settings.status === "invalid" ? (
          <SettingsCard>
            <SettingsAction
              label={tr("Reset bots")}
              hint={tr("Replaces the unreadable bot list with an empty one.")}
              actionLabel={tr("Reset")}
              onPress={() =>
                void confirmDialog({
                  title: tr("Reset bot settings?"),
                  message: tr(
                    "This replaces all saved bot definitions, teams and preferences on this host with empty settings. Existing chats and memory files stay on the host.",
                  ),
                  confirmLabel: tr("Reset settings"),
                  destructive: true,
                }).then((confirmed) => confirmed && settings.reset())
              }
            />
          </SettingsCard>
        ) : null}
      </View>
    );
  }

  const listUi = uiOverride ?? settings.values.ui ?? DEFAULT_BOT_LIST_UI;
  // 拖动结束后清掉临时宽度，让持久化的 ui 值接管。
  const commitListWidth = (width: number) => {
    setDragWidths({});
    updateUi((current) => ({ ...current, listWidth: Math.round(width) }));
  };
  const commitPanelWidth = (width: number) => {
    setDragWidths({});
    updateUi((current) => ({ ...current, panelWidth: Math.round(width) }));
  };
  const commitNavWidth = (width: number) => {
    setDragWidths({});
    updateUi((current) => ({ ...current, settingsNavWidth: Math.round(width) }));
  };
  const allBots = settings.values.bots.map((bot) =>
    drafts[bot.id] ? mergeBotEdit(bot, drafts[bot.id]!) : bot,
  );
  const library = settings.values.library ?? EMPTY_LIBRARY;
  const groups = settings.values.groups ?? [];
  const listed = allBots
    .filter((bot) => listUi.showArchived || !bot.archived)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const selectedBot = selection ? allBots.find((bot) => bot.id === selection.botId) : undefined;
  const columns = fitColumns(
    surfaceWidth || 1600,
    dragWidths.list ?? listUi.listWidth,
    selectedBot && panel.open && !layout.compact ? (dragWidths.panel ?? listUi.panelWidth) : null,
  );
  const archivedCount = allBots.filter((bot) => bot.archived).length;
  const tabs = teamTabs(groups, listed);
  if (sidebarOnly && tabs.length) tabs.unshift({ id: "all", group: null, bots: listed });
  const openTab = tabs.find((tab) => tab.id === listUi.tab) ?? tabs[0] ?? null;

  // ------------------------------------------------------------ actions

  /** Opens a chat, showing its bot in the list: expanded, and its team's tab open. */
  const select = (next: Selection, nextPanel = panel) => {
    const bot = allBots.find((entry) => entry.id === next.botId);
    const tab =
      openTab && openTab.id !== "all" && tabOf(next.botId, groups) !== openTab.id
        ? tabOf(next.botId, groups)
        : null;
    if (tab || currentUi().collapsed.includes(next.botId)) {
      updateUi((current) => ({
        ...current,
        tab: tab ?? current.tab,
        collapsed: current.collapsed.filter((id) => id !== next.botId),
      }));
    }
    if (openScreen) {
      void flush();
      selectSidebarChat(host.id, next);
      const botName = bot?.name || tr("Chat");
      const chats =
        bot &&
        queryClient.getQueryData<PaseoAgent[]>([
          "paseo-bots",
          "chats",
          resolveHost(bot.hostId).key,
          bot.id,
        ]);
      const chat = chats && chats.find((chat) => chat.id === next.chatId);
      const title = next.chatId ? botChatTitle(botName, chat?.title, tr("Untitled chat")) : botName;
      openScreen(chatScreen(next, title, layout.compact ? undefined : nextPanel));
      return;
    }
    setEmbeddedDraftId(next.chatId === null && next.prompt ? newUuid() : null);
    dispatch({ type: "SELECT", selection: next });
  };

  const openPanel = (bot: Bot, section: SectionId | null) => {
    if (routed) {
      void flush();
      openScreen!({
        screenId: section ? "bot-section" : "bot-settings",
        params: {
          botId: bot.id,
          section: section ?? "",
          title: section
            ? translate(locale, botSectionTitle(section)!)
            : tr("{{name}} settings", { name: bot.name }),
        },
      });
      return;
    }
    if (selection?.botId !== bot.id)
      select({ botId: bot.id, chatId: null }, { open: true, section });
    dispatch({ type: "SET_PANEL", panel: { open: true, section } });
  };

  /** Saves a new bot and opens it with its settings. */
  const addBot = async (bot: Bot, section: SectionId = "identity") => {
    const saved = await commit((values) => ({ ...values, bots: [...values.bots, bot] }));
    if (!saved) return;
    if (sidebarOnly) {
      updateUi((current) => ({
        ...current,
        tab: tabOf(bot.id, groups),
        collapsed: current.collapsed.filter((id) => id !== bot.id),
      }));
      const next = { botId: bot.id, chatId: null };
      selectSidebarChat(host.id, next);
      openScreen(chatScreen(next, bot.name));
    } else openPanel(bot, section);
  };

  const defaultProvider = () => readyDefaultProvider(localProviders.data);

  const duplicate = async (bot: Bot) => {
    await flush();
    const { json } = await exportBot({ bot, includeMemory: false });
    const { bot: copy } = await importBot({ botId: newBotId(), json });
    // Same library items as the original; the copy's own file only carries redacted server settings.
    await addBot(buildDuplicateBot(bot, copy));
  };

  const remove = async (bot: Bot) => {
    const ok = await commit((values) =>
      removeBotSettings(values, bot.id, new Date().toISOString()),
    );
    if (!ok) return false;
    if (selection?.botId === bot.id) dispatch({ type: "SET_SELECTION", selection: null });
    updateUi((current) => removeBotListUi(current, bot.id));
    return true;
  };

  // 本机数据只在本机守护进程上；远程 Bot 返回 null 不提供清理，本机读取失败会抛出，
  // 由删除流程在删除后重读，避免读取失败被误当作没有本机数据。
  const botData: BotDataActions = {
    summary: (botId, hostId) =>
      resolveHost(hostId).key === host.id ? loadBotData({ botId }) : Promise.resolve(null),
    cleanup: (botId) => cleanupBotData({ botId }),
  };

  /**
   * Swaps a bot with its neighbour as the list shows it: on a team's tab within the team,
   * whose Chief of Staff stays first; otherwise among the listed bots, where pinned and
   * unpinned bots keep their own runs.
   */
  const moveBot = (bot: Bot, delta: -1 | 1): (() => void) | undefined => {
    const mutation = buildMoveBotMutation(bot, delta, { listed, openTab });
    return mutation ? () => void commit(mutation) : undefined;
  };

  const reorderBot = (botId: string, targetId: string, after: boolean) => {
    const mutation = buildReorderBotMutation(botId, targetId, after, { listed, openTab });
    if (mutation) void commit(mutation);
  };

  const copy = (text: string, done: string) =>
    void copyText(text)
      .then(() => toast.show(done, { variant: "success" }))
      .catch(() => toast.error(tr("Unable to copy")));

  const deleteTeam = async (group: BotGroup) => {
    const confirmed = await confirmDialog({
      title: tr("Delete team?"),
      message: tr('Delete the "{{name}}" team? Its bots stay, without a team.', {
        name: group.name,
      }),
      confirmLabel: tr("Delete"),
      cancelLabel: tr("Cancel"),
      destructive: true,
    });
    if (!confirmed) return false;
    await commit((values) => deleteTeamSettings(values, group.id));
    return true;
  };

  const refreshChatTitles = (bot: Bot) =>
    queryClient.invalidateQueries({
      queryKey: ["paseo-bots", "chats", resolveHost(bot.hostId).key, bot.id],
    });

  const generateChatTitle = async (bot: Bot, chat: PaseoAgent) => {
    const signal = titlePollAbortRef.current?.signal;
    const MAX_POLL_ATTEMPTS = 90;
    try {
      const { id } = await startChatTitle({
        agentId: chat.id,
        workspaceId: chat.workspaceId ?? null,
        expectedTitle: chat.title ?? null,
      });
      // startTitle 只排队，等任务完成后再刷新目录和显示结果；加最大轮询上限与卸载中断防死循环。
      for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
        if (signal?.aborted) return;
        const { job } = await readChatTitle({ agentId: chat.id });
        if (signal?.aborted || !job || job.id !== id || job.phase === "canceled") return;
        if (!working(job)) {
          if (job.phase === "error")
            throw new Error(job.error ?? tr("Couldn't generate chat title"));
          await refreshChatTitles(bot);
          toast.show(job.result?.applied ? tr("Chat title updated") : tr("Chat title unchanged"));
          return;
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          }, 1000);
          const onAbort = () => {
            clearTimeout(timer);
            resolve();
          };
          signal?.addEventListener("abort", onAbort, { once: true });
        });
      }
    } catch (error) {
      if (signal?.aborted) return;
      toast.error(translate(locale, errorText(error)));
    }
  };

  const {
    openBotMenu,
    openTeamMenu,
    openChatMenu,
    openDisplayMenu,
    openBotMenuFromPane,
    toggleChatPin,
    archiveChat,
  } = createSurfaceMenus({
    menu,
    queryClient,
    dispatch,
    resolveHost,
    navigation,
    listUi,
    archivedCount,
    openScreen,
    toast,
    tr,
    updateUi,
    updateBot,
    flush,
    commit,
    select,
    openPanel,
    duplicate,
    removeBot: remove,
    botData,
    stopChat: (api, agentId) => stopAgent(api, agentId, locale),
    deleteTeam,
    moveBot,
    copy,
    paneRef,
    selectionRef,
    selectionKey,
    selection,
    onGenerateChatTitle: generateChatTitle,
    onRenameChat: (bot, chat) => setChatRename({ bot, chat }),
    canEditChatTitle: (bot) => resolveHost(bot.hostId).key === host.id,
  });

  const tabProps = openTab
    ? {
        colors,
        tabs,
        openTab,
        onTab: (tab: string) => updateUi((current) => ({ ...current, tab })),
        onTeamMenu: openTeamMenu,
        onNewTeam: () => dispatch({ type: "EDIT_TEAM", team: "new" as const }),
      }
    : null;

  const sidebar = (
    <BotSidebar
      teamSwitcher={sidebarOnly && tabProps ? <TeamTabSwitcher {...tabProps} /> : null}
      colors={colors}
      bots={listed}
      openTab={openTab}
      hiddenArchivedCount={listUi.showArchived ? 0 : archivedCount}
      selection={sidebarOnly ? (activity?.selection ?? null) : selection}
      ui={listUi}
      localHost={localHost}
      touch={isTouchLayout(layout, hasTouchScreen())}
      splash={!sidebarOnly && layout.compact}
      bottomInset={bottomInset}
      onToggle={(botId) =>
        updateUi((current) => ({
          ...current,
          collapsed: current.collapsed.includes(botId)
            ? current.collapsed.filter((id) => id !== botId)
            : [...current.collapsed, botId],
        }))
      }
      onTogglePinnedSection={() =>
        updateUi((current) => ({ ...current, pinnedCollapsed: !current.pinnedCollapsed }))
      }
      onShowArchived={() => updateUi((current) => ({ ...current, showArchived: true }))}
      onSelect={select}
      onReorderBot={reorderBot}
      onNewBot={() => dispatch({ type: "OPEN_NEW_BOT" })}
      onBotMenu={openBotMenu}
      onChatMenu={openChatMenu}
      onToggleChatPin={toggleChatPin}
      onArchiveChat={(bot, chat, _anchor, pinned) => void archiveChat(bot, chat, pinned)}
      onDisplayMenu={openDisplayMenu}
      onEditTeam={(team) => dispatch({ type: "EDIT_TEAM", team })}
      onTeamMap={() =>
        routed ? openScreen!(teamMapScreen()) : dispatch({ type: "OPEN_TEAM_MAP" })
      }
      onPending={() =>
        sidebarOnly
          ? openScreen({ screenId: "bots", params: { view: "pending", title: tr("Inbox") } })
          : dispatch({ type: "OPEN_PENDING" })
      }
    />
  );

  const selectedChat = () =>
    selectedBot && selection ? (
      <SelectedChat
        key={`${selectedBot.hostId ?? host.id}:${selectedBot.id}:${selection.chatId ?? "new"}`}
        theme={theme}
        bot={selectedBot}
        library={library}
        selection={selection}
        selectionIdentity={selectionKey}
        localHost={localHost}
        panelOpen={panel.open}
        hostHeader={routed}
        layout={layout}
        keyboardOpen={keyboardHeight > 0}
        typeVersion={typeVersion}
        onBack={
          layout.compact && !routed
            ? () => dispatch({ type: "SET_SELECTION", selection: null })
            : undefined
        }
        onBotMenu={(anchor, chat) =>
          anchor
            ? openBotMenu(selectedBot, anchor, "kebab", chat)
            : openBotMenuFromPane(selectedBot, chat)
        }
        onChatTitle={(chat) => {
          if (screen !== "bot-chat" || !openScreen || !surfaceVisibility.isVisible()) return;
          if (params.botId !== selectedBot.id || params.chatId !== chat.id) return;
          const title = botChatTitle(selectedBot.name, chat.title, tr("Untitled chat"));
          if (routeTitle === title) return;
          const target = JSON.stringify([selectionKey, routeTitle, title]);
          if (titleNavigation.current === target) return;
          titleNavigation.current = target;
          openScreen({ screenId: screen, params: { ...params, title } });
        }}
        titleVisible={surfaceVisibility.visible}
        onTogglePanel={() =>
          routed ? openPanel(selectedBot, null) : dispatch({ type: "TOGGLE_PANEL" })
        }
        onStarted={(chatId) => {
          rememberStartedChat(host.id, params.draftId, chatId);
          // Finish the originating draft without interrupting a different conversation.
          if (selectionRef.current !== selectionKey) return;
          const next = { botId: selectedBot.id, chatId };
          if (surfaceVisibility.isVisible()) select(next);
          else dispatch({ type: "SET_SELECTION", selection: next });
        }}
        onOpenChat={(chatId) => select({ botId: selectedBot.id, chatId })}
        onOpenBotChat={(botId, chatId) => select({ botId, chatId })}
        onOpenModelSettings={() => openPanel(selectedBot, "model")}
      />
    ) : null;

  const pane = pendingView ? (
    <PendingScreen
      colors={colors}
      hostId={host.id}
      visible={surfaceVisibility.visible}
      bots={allBots}
      compact={layout.compact}
      bottomInset={bottomInset}
      onBack={layout.compact ? () => dispatch({ type: "CLOSE_PENDING" }) : undefined}
      onOpen={(item) => select({ botId: item.botId, chatId: item.agentId })}
      onOpenRemote={navigation ? (target) => navigation.openAgent(target) : undefined}
      onOpenProjects={(bot) => openPanel(bot, "projects")}
    />
  ) : teamMap ? (
    <TeamMap
      colors={colors}
      groups={groups}
      bots={allBots}
      localHost={localHost}
      compact={layout.compact}
      hostHeader={routed}
      bottomInset={bottomInset}
      onBack={layout.compact ? () => dispatch({ type: "CLOSE_TEAM_MAP" }) : undefined}
      onNewTeam={() => dispatch({ type: "EDIT_TEAM", team: "new" })}
      onTeamFile={() => {
        void flush().then(() => dispatch({ type: "OPEN_TEAM_FILE" }));
      }}
      onEditTeam={(team) => dispatch({ type: "EDIT_TEAM", team })}
      onOpenBot={(bot) => {
        if (routed) return openPanel(bot, "overview");
        select({ botId: bot.id, chatId: null }, { open: true, section: "overview" });
        dispatch({ type: "SET_PANEL", panel: { open: true, section: "overview" } });
      }}
    />
  ) : selectedBot && selection ? (
    selectedChat()
  ) : (
    <Splash colors={colors} />
  );

  const settingsPanel =
    selectedBot && panel.open ? (
      <BotPanel
        key={`${selectedBot.id}:${panelVersion}`}
        colors={colors}
        compact={layout.compact}
        hostHeader={routed}
        bottomInset={bottomInset}
        bot={selectedBot}
        localHost={localHost}
        history={settings.values.history}
        library={library}
        groups={groups}
        section={panel.section}
        availableWidth={columns.panel ?? (surfaceWidth > 0 ? surfaceWidth : undefined)}
        navWidth={dragWidths.nav ?? listUi.settingsNavWidth}
        onResizeNav={(width) => setDragWidths((current) => ({ ...current, nav: width }))}
        onCommitNav={commitNavWidth}
        onSection={(section) =>
          routed
            ? openPanel(selectedBot, section)
            : dispatch({ type: "SET_PANEL", panel: { open: true, section } })
        }
        onClose={() =>
          dispatch({ type: "SET_PANEL", panel: { open: false, section: panel.section } })
        }
        onPatch={(patch) => patchBot(selectedBot.id, patch)}
        flush={async () => {
          await flush();
        }}
        onRestore={(snapshot) => {
          patchBot(selectedBot.id, snapshot);
          dispatch({ type: "BUMP_PANEL_VERSION" });
          toast.show(tr("Restored. Undo it from History if needed."), { variant: "success" });
        }}
        onSetup={() => {
          dispatch({ type: "SET_PANEL", panel: { open: false, section: panel.section } });
          select({ botId: selectedBot.id, chatId: null, prompt: SETUP_PROMPT, title: tr("Setup") });
        }}
        onOpenChat={(chatId) => {
          dispatch({ type: "SET_PANEL", panel: { open: false, section: panel.section } });
          select({ botId: selectedBot.id, chatId });
        }}
        onStartChat={(prompt, title) => {
          dispatch({ type: "SET_PANEL", panel: { open: false, section: panel.section } });
          select({ botId: selectedBot.id, chatId: null, prompt, title });
        }}
      />
    ) : null;

  const libraryScreen = libraryView ? (
    <LibraryView
      colors={colors}
      layout={layout}
      hostNavigation={routed}
      bottomInset={bottomInset}
      values={settings.values}
      commit={commit}
      target={libraryView.target}
      onTarget={(target) =>
        routed ? enterLibrary(target) : dispatch({ type: "OPEN_LIBRARY", target })
      }
      onBack={() => dispatch({ type: "CLOSE_LIBRARY" })}
    />
  ) : null;

  // On desktop Skills & Tools takes over the screen, like Paseo's settings.
  if (libraryScreen && !layout.compact) {
    return (
      <View
        ref={surfaceVisibility.ref}
        collapsable={false}
        style={{ flex: 1, backgroundColor: colors.surface0, paddingBottom: keyboardHeight }}
      >
        {libraryScreen}
      </View>
    );
  }

  // 桌面宽度不足、右栏放不下时，设置页整屏接管；compact 仍由 SlideOver 呈现。
  if (settingsPanel && !layout.compact && columns.panel === null) {
    return (
      <LibraryNavigation.Provider value={(target = null) => enterLibrary(target)}>
        <View
          ref={surfaceVisibility.ref}
          collapsable={false}
          style={{ flex: 1, backgroundColor: colors.surface0, paddingBottom: keyboardHeight }}
          onLayout={(event) => setSurfaceWidth(event.nativeEvent.layout.width)}
        >
          {settingsPanel}
        </View>
      </LibraryNavigation.Provider>
    );
  }

  return (
    <LibraryNavigation.Provider value={(target = null) => enterLibrary(target)}>
      {/* The host gives plugin surfaces no keyboard handling; lift everything above the keyboard. */}
      <View
        ref={surfaceVisibility.ref}
        collapsable={false}
        style={{ flex: 1, backgroundColor: colors.surface0, paddingBottom: keyboardHeight }}
        onLayout={(event) => setSurfaceWidth(event.nativeEvent.layout.width)}
      >
        {sidebarOnly ? (
          <View ref={paneRef} style={{ flex: 1, minWidth: 0 }}>
            {sidebar}
          </View>
        ) : (
          <SurfaceLayout
            hideList={!!activity}
            colors={colors}
            layout={layout}
            routed={routed}
            screen={screen}
            params={params}
            openScreen={openScreen}
            paneRef={paneRef}
            paneActive={!!(selection || teamMap || pendingView)}
            tabRow={tabProps ? <TeamTabsRow {...tabProps} /> : null}
            tabSwitcher={tabProps ? <TeamTabSwitcher {...tabProps} /> : null}
            sidebar={sidebar}
            pane={pane}
            settingsPanel={settingsPanel}
            libraryScreen={libraryScreen}
            columns={columns}
            onResizeList={(width) => setDragWidths((current) => ({ ...current, list: width }))}
            onCommitList={commitListWidth}
            onResizePanel={(width) => setDragWidths((current) => ({ ...current, panel: width }))}
            onCommitPanel={commitPanelWidth}
            onCloseSlideOver={() =>
              dispatch(
                pendingView
                  ? { type: "CLOSE_PENDING" }
                  : teamMap
                    ? { type: "CLOSE_TEAM_MAP" }
                    : { type: "SET_SELECTION", selection: null },
              )
            }
            onClosePanel={() =>
              dispatch({ type: "SET_PANEL", panel: { open: false, section: null } })
            }
            onBackPanel={() => (panel.section ? goBack() : false)}
            onCloseLibrary={() => dispatch({ type: "CLOSE_LIBRARY" })}
          />
        )}

        {editingTeam ? (
          <TeamSheet
            colors={colors}
            group={editingTeam === "new" ? null : editingTeam}
            groups={groups}
            bots={allBots}
            onClose={() => dispatch({ type: "CLOSE_TEAM_SHEET" })}
            onSave={(draft) => {
              const id = editingTeam === "new" ? null : editingTeam.id;
              const teamId = id ?? newGroupId();
              dispatch({ type: "CLOSE_TEAM_SHEET" });
              // A new team opens in its tab.
              void commit((values) => ({
                ...values,
                groups: saveTeam(values.groups ?? [], id, draft, teamId, new Date().toISOString()),
              })).then(
                (saved) => saved && !id && updateUi((current) => ({ ...current, tab: teamId })),
              );
            }}
            onDelete={
              editingTeam === "new"
                ? undefined
                : () =>
                    void deleteTeam(editingTeam).then(
                      (deleted) => deleted && dispatch({ type: "CLOSE_TEAM_SHEET" }),
                    )
            }
          />
        ) : null}
        {creating ? (
          <NewBotDialog
            colors={colors}
            onClose={() => dispatch({ type: "CLOSE_NEW_BOT" })}
            presets={settings.status === "ready" ? (settings.values.presets ?? []) : []}
            defaults={settings.values.defaults ?? DEFAULT_BOT_DEFAULTS}
            localHost={localHost}
            onDefaultsChange={(patch) => {
              void commit((values) => ({
                ...values,
                defaults: { ...(values.defaults ?? DEFAULT_BOT_DEFAULTS), ...patch },
              }));
            }}
            onDeletePreset={async (preset) => {
              if (
                await confirmDialog({
                  title: tr("Delete preset"),
                  message: tr('Delete the "{{name}}" preset? Bots made from it stay.', {
                    name: preset.name,
                  }),
                  confirmLabel: tr("Delete"),
                  destructive: true,
                })
              ) {
                await commit((values) => ({
                  ...values,
                  presets: (values.presets ?? []).filter((entry) => entry.id !== preset.id),
                }));
              }
            }}
            onCreate={(start, defaults) => {
              dispatch({ type: "CLOSE_NEW_BOT" });
              // 模板的角色名/标题/描述本地化；soul 保持英文。
              const template = start?.template;
              const localizedTemplate = template
                ? {
                    ...template,
                    name: translate(locale, template.name),
                    title: translate(locale, template.title),
                    description: translate(locale, template.description),
                  }
                : undefined;
              const created = start?.preset
                ? botFromPreset(defaultProvider(), start.preset)
                : newBot(defaultProvider(), localizedTemplate);
              const bot =
                !start?.preset && !template && created.name === "New bot"
                  ? { ...created, name: tr("New bot") }
                  : created;
              const applied = applyDefaults(bot, defaults, defaultProvider());
              void addBot(
                template?.contactBots ? { ...applied, contactBots: template.contactBots } : applied,
                start ? "overview" : "identity",
              );
            }}
            onImport={async (json) => {
              const { bots, teams } = await importTeam({ json });
              dispatch({ type: "CLOSE_NEW_BOT" });
              const saved = await commit((values) => addImportedBots(values, bots, teams));
              const first = bots[0]?.bot;
              if (saved && first) {
                if (routed) openPanel(first, "overview");
                else {
                  select({ botId: first.id, chatId: null }, { open: true, section: "overview" });
                  dispatch({ type: "SET_PANEL", panel: { open: true, section: "overview" } });
                }
                if (bots.length > 1)
                  toast.show(tr("Added {{count}} bots", { count: bots.length }), {
                    variant: "success",
                  });
              }
            }}
          />
        ) : null}

        {teamFile ? (
          <TeamFileDialog colors={colors} onClose={() => dispatch({ type: "CLOSE_TEAM_FILE" })} />
        ) : null}

        {renaming ? (
          <RenameDialog
            colors={colors}
            title={tr("Rename bot")}
            initialValue={renaming.name}
            placeholder={renaming.name}
            onClose={() => dispatch({ type: "CLOSE_RENAME" })}
            onSubmit={async (name) => {
              if (!(await updateBot(renaming.id, { name }, true)))
                throw new Error(tr("Unable to save"));
              // The identity section holds its own copy of the name.
              if (panel.open && selection?.botId === renaming.id)
                dispatch({ type: "BUMP_PANEL_VERSION" });
            }}
          />
        ) : null}

        {chatRename ? (
          <RenameDialog
            colors={colors}
            title={tr("Rename chat title")}
            initialValue={chatRename.chat.title ?? ""}
            onClose={() => setChatRename(null)}
            onSubmit={async (title) => {
              const { chat, bot } = chatRename;
              if (!chat.workspaceId) throw new Error(tr("Unable to save"));
              if (!validManualTitle(title))
                throw new Error(tr("Enter a valid chat title (up to 200 characters)"));
              try {
                const { renamed } = await renameChatTitle({
                  agentId: chat.id,
                  workspaceId: chat.workspaceId,
                  previousTitle: chat.title ?? null,
                  title,
                });
                if (!renamed) throw new Error(tr("Unable to save"));
                await refreshChatTitles(bot);
              } catch (error) {
                throw new Error(translate(locale, errorText(error)));
              }
            }}
          />
        ) : null}

        {exporting ? (
          <ExportDialog
            colors={colors}
            bot={exporting}
            onClose={() => dispatch({ type: "CLOSE_EXPORT" })}
          />
        ) : null}
      </View>
    </LibraryNavigation.Provider>
  );
}

interface SelectedChatProps {
  theme: PluginTheme;
  bot: Bot;
  library: Library;
  selection: Selection;
  selectionIdentity: string;
  localHost: LocalHost;
  panelOpen: boolean;
  hostHeader?: boolean;
  layout: PluginScreenProps["layout"];
  keyboardOpen: boolean;
  typeVersion: number;
  onBack?(): void;
  onBotMenu(anchor: LayoutRectangle | null, chat?: PaseoAgent): void;
  onChatTitle(chat: PaseoAgent): void;
  titleVisible: boolean;
  onTogglePanel(): void;
  onStarted(chatId: string): void;
  onOpenChat(chatId: string): void;
  onOpenBotChat?(botId: string, chatId: string): void;
  onOpenModelSettings(): void;
}

function SelectedChat({
  theme,
  bot,
  library,
  selection,
  selectionIdentity,
  localHost,
  panelOpen,
  hostHeader,
  layout,
  keyboardOpen,
  typeVersion,
  onBack,
  onBotMenu,
  onChatTitle,
  titleVisible,
  onTogglePanel,
  onStarted,
  onOpenChat,
  onOpenBotChat,
  onOpenModelSettings,
}: SelectedChatProps) {
  const tr = useT();
  const host = useBotHost(bot.hostId, localHost);
  const chat = useChat(host.api, selection.chatId, host.isLocal, host.key);
  const loadRecord = useRpc(botChatRecordRpc);
  const chatId = selection.chatId;
  // 会话账本条目：判断该会话是否已脱离 Paseo 列表（项目被移除等），只读展示。
  const recordQuery = useQuery({
    queryKey: ["paseo-bots", "chat-record", host.key, bot.id, chatId],
    enabled: host.isLocal && !!chatId,
    staleTime: 5_000,
    queryFn: async () => (chatId ? (await loadRecord({ botId: bot.id, chatId })).chat : null),
  });
  const record = recordQuery.data ?? null;
  const unavailable =
    !chat.loading && chat.entries.length === 0 && (chat.agent === null || chat.error !== null);
  const archiveMode: ArchivedChatView["mode"] | null = !record
    ? null
    : record.presence === "gone" || unavailable
      ? "gone"
      : record.presence === "detached"
        ? "detached"
        : null;
  // Paseo 也读不到时才读取本地正文副本。
  const transcriptQuery = useQuery({
    queryKey: ["paseo-bots", "chat-record", host.key, bot.id, chatId, "messages"],
    enabled: host.isLocal && !!chatId && archiveMode === "gone",
    staleTime: 5_000,
    queryFn: async () =>
      chatId ? ((await loadRecord({ botId: bot.id, chatId, messages: true })).messages ?? []) : [],
  });
  const archive: ArchivedChatView | null =
    record && archiveMode
      ? {
          mode: archiveMode,
          chat: record,
          messages: archiveMode === "gone" ? (transcriptQuery.data ?? null) : null,
        }
      : null;
  const updateTitle = useRef(onChatTitle);
  updateTitle.current = onChatTitle;
  const agent = chat.agent;
  const titleAgent =
    agent ?? (record ? ({ id: record.id, title: record.title } as PaseoAgent) : null);
  useEffect(() => {
    if (titleVisible && titleAgent) updateTitle.current(titleAgent);
  }, [titleVisible, titleAgent?.id, titleAgent?.title, bot.name]);
  const ensureHome = useRpc(ensureBotHomeRpc);
  const chatStarter = useChatStarter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const composerDrafts = useDraftStore();

  const start = async (message: OutgoingMessage, title?: string) => {
    if (!host.api) throw new Error(tr("{{host}} is offline.", { host: host.label }));
    const release = composerDrafts.beginCreation(composerDraftKey(host.key, bot.id, null));
    try {
      const id = await chatStarter.start({
        api: host.api,
        bot,
        library,
        host: { isLocal: host.isLocal, label: host.label },
        message,
        title,
      });
      // The first message was remembered under the new-chat draft key; its
      // timeline row now belongs to the started chat's key.
      moveSentAttachments(
        composerDraftKey(host.key, bot.id, null),
        composerDraftKey(host.key, bot.id, id),
      );
      await queryClient.invalidateQueries({ queryKey: ["paseo-bots", "chats", host.key, bot.id] });
      onStarted(id);
    } finally {
      release();
    }
  };

  // Keep the bot's workspace named after the bot.
  useEffect(() => {
    if (!host.api || bot.cwd || !bot.name.trim()) return;
    const api = host.api;
    const timer = setTimeout(() => {
      void ensureHome({ botId: bot.id })
        .then((home) =>
          syncBotWorkspaceTitle(api, bot, { path: home.path, projectRoot: home.root }),
        )
        .catch(() => {});
    }, 1000);
    return () => clearTimeout(timer);
    // Only the name matters here.
  }, [bot.name, host.api]);

  // "Set up with the bot" opens a new chat that sends its first message straight away.
  const autoStartedSelection = useRef<string | null>(null);
  useEffect(() => {
    if (
      selection.chatId !== null ||
      !selection.prompt ||
      autoStartedSelection.current === selectionIdentity ||
      !host.api
    )
      return;
    autoStartedSelection.current = selectionIdentity;
    if (!claimAutomaticChat(selectionIdentity)) return;
    start(
      { text: selection.prompt, messageId: newMessageId(), images: [], attachments: [] },
      selection.title,
    ).catch((error: unknown) => {
      retryAutomaticChat(selectionIdentity);
      toast.error(tr("Couldn't start: {{error}}", { error: errorText(error) }));
    });
  }, [host.api, selection, selectionIdentity]);

  return (
    <ChatPane
      theme={theme}
      bot={bot}
      host={host}
      chat={chat}
      chatId={selection.chatId}
      archive={archive}
      panelOpen={panelOpen}
      hostHeader={hostHeader}
      layout={layout}
      keyboardOpen={keyboardOpen}
      typeVersion={typeVersion}
      onBack={onBack}
      // 只读会话没有可用的会话操作（重命名、归档等），只打开机器人菜单。
      onBotMenu={(anchor) => onBotMenu(anchor, archive ? undefined : (agent ?? undefined))}
      onTogglePanel={onTogglePanel}
      onStart={start}
      onOpenChat={onOpenChat}
      onOpenBotChat={onOpenBotChat}
      onOpenModelSettings={onOpenModelSettings}
    />
  );
}
