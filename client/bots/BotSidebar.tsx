import type { PluginTheme } from "@getpaseo/plugin";
import type { PaseoAgent } from "../platform/paseo/types";
import { Icon, ProviderIcon, ScrollView } from "@getpaseo/plugin/client/ui";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  Text,
  View,
  type LayoutRectangle,
  type ScrollView as NativeScrollView,
} from "react-native";
import type { Bot, BotGroup, BotListUi } from "../../shared/bots/bot";
import { displayTitle } from "../../shared/bots/chat";
import { botEntryMarkKey, sessionEntryMarkKey } from "../../shared/entry-marks/contracts";
import type { TeamTab } from "../../shared/bots/groups";
import {
  aggregateBuckets,
  BUCKET_LABELS,
  chatActivityAt,
  chatBucket,
  orderChats,
  SIDEBAR_GROUP_LIMIT,
  type ChatBucket,
} from "../../shared/bots/sidebar";
import { Avatar } from "./Avatar";
import { useQueries } from "@tanstack/react-query";
import { botChatQuery, useHostResolver, useBotChats, useBotHost, type LocalHost } from "./data";
import { useOpenLibrary } from "./navigation";
import { nativeTokens, useHover, type NativeTokens } from "../ui/native";
import { Splash } from "./Splash";
import { ui } from "../ui/typography";
import {
  SidebarHeader,
  NavButton,
  headerButtonStyle,
  navigationPalette,
  navMetrics,
  stateLabels,
} from "../ui/sidebar/style";
import { bucket as projectSessionState } from "../ui/sidebar/agent-state";
import { SessionStatusDot } from "../ui/sidebar/tree-status";
import { useRowActivity } from "../ui/sidebar/row-activity";
import { RowAge } from "../ui/sidebar/row-age";
import { tr as translateProject } from "../platform/i18n";
import { SearchField } from "./panel/controls";
import { contextMenuProps, measureAnchor } from "./ui/Menu";
import { tooltip } from "../ui/tooltip";
import { ensureAnimationVisibilitySync, PAGE_HIDDEN_ANIMATION_ATTR } from "../ui/running-border";
import { ensureStyle, trackSidebarPosition } from "../platform/web";
import { mountDragReorder } from "../workbench/reorder";
import { EntryColorBorder } from "../entry-color/EntryColorBorder";
import { useEntryMarkColor } from "../entry-color/store";
import { useT, useI18n, translate } from "./i18n";

// Paseo's sidebar, reproduced from components/left-sidebar.tsx, sidebar-workspace-list.tsx
// and components/sidebar/*: bot rows are project rows, chat rows are workspace rows.

type Colors = PluginTheme["colors"];

export interface Selection {
  botId: string;
  /** Null is a new, not yet started chat. */
  chatId: string | null;
  /** First message to send straight away when starting a new chat. */
  prompt?: string;
  /** Title for the chat that `prompt` starts; Paseo derives one from the prompt otherwise. */
  title?: string;
}

export type MenuSource = "kebab" | "context";

export interface ChatMenuContext {
  /** Every unpinned chat of the bot in list order, for Move up / Move down. */
  siblings: string[];
  pinned: boolean;
}

interface BotSidebarProps {
  teamSwitcher?: ReactNode;
  colors: Colors;
  bots: readonly Bot[];
  /** With teams, the open team tab: the list shows its bots. */
  openTab: TeamTab | null;
  /** Archived bots hidden by the display preferences. Keeps the header (and its menu) up when they're all that's left. */
  hiddenArchivedCount: number;
  selection: Selection | null;
  ui: BotListUi;
  localHost: LocalHost;
  /** Touch devices have no hover: row actions stay visible. */
  touch: boolean;
  /** Phone layout: with no bots at all, show the bots splash instead of the empty state. */
  splash?: boolean;
  /** The home indicator: Paseo's mobile sidebar pads its panel by the bottom safe area. */
  bottomInset: number;
  onToggle(botId: string): void;
  onTogglePinnedSection(): void;
  onShowArchived(): void;
  onSelect(selection: Selection): void;
  /** 拖拽机器人行排序：把 botId 放到 targetId 之前或之后。 */
  onReorderBot?(botId: string, targetId: string, after: boolean): void;
  onNewBot(): void;
  onBotMenu(bot: Bot, anchor: LayoutRectangle, source: MenuSource): void;
  onChatMenu(
    bot: Bot,
    chat: PaseoAgent,
    anchor: LayoutRectangle,
    source: MenuSource,
    context: ChatMenuContext,
  ): void;
  /** 会话行悬停快捷操作：置顶 / 取消置顶。缺省时不显示该按钮。 */
  onToggleChatPin?(bot: Bot, chat: PaseoAgent, pinned: boolean): void;
  /** 会话行悬停快捷操作：归档（由调用方在 anchor 处确认）。缺省时不显示该按钮。 */
  onArchiveChat?(bot: Bot, chat: PaseoAgent, anchor: LayoutRectangle, pinned: boolean): void;
  onDisplayMenu(anchor: LayoutRectangle): void;
  onEditTeam(group: BotGroup): void;
  onTeamMap(): void;
  /** 打开跨 Bot 的只读待处理列表。 */
  onPending(): void;
}

const noSelect = { userSelect: "none" } as object;
/** Paseo hardcodes the project chevron colour (project-leading-visual.tsx). */
const CHEVRON_COLOR = "#9ca3af";

export function BotSidebar(props: BotSidebarProps) {
  const {
    colors,
    bots,
    openTab,
    ui: listUi,
    hiddenArchivedCount,
    bottomInset,
    onNewBot,
    onShowArchived,
    onTeamMap,
    onPending,
    onEditTeam,
  } = props;
  const tr = useT();
  const tokens = nativeTokens(colors);
  const [query, setQuery] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  // 搜索词 150ms 防抖（清空立即生效），避免连续键入每字并发触发全 Bot 会话查询与滚动重绑。
  const [deferredQuery, setDeferredQuery] = useState(query);
  useEffect(() => {
    if (!query.trim()) {
      setDeferredQuery(query);
      return;
    }
    const timer = setTimeout(() => setDeferredQuery(query), 150);
    return () => clearTimeout(timer);
  }, [query]);
  const listRef = useRef<NativeScrollView>(null);
  const capturePosition = useRef(() => {});
  // A Chat route gets a fresh list. Only lists with the same host, team and
  // filtering/order preferences share an anchor; Chat identity is deliberately absent.
  // 排除高频变动的折叠/置顶/顺序数组，避免每次折叠或重排都销毁重建滚动监听。
  const positionKey = useMemo(
    () =>
      JSON.stringify([
        props.localHost.id,
        openTab?.id ?? null,
        deferredQuery,
        unreadOnly,
        listUi.chatSort,
        listUi.showArchived,
      ]),
    [
      props.localHost.id,
      openTab?.id,
      deferredQuery,
      unreadOnly,
      listUi.chatSort,
      listUi.showArchived,
    ],
  );
  useLayoutEffect(() => {
    const tracking = trackSidebarPosition(listRef.current, positionKey, {
      storageKey: "paseo-bots:sidebar-positions:v1",
      rowSelector: '[data-testid^="bot-group-"], [data-testid^="bot-chat-"]',
      loadingSelector: '[aria-label="Loading chats"]',
    });
    capturePosition.current = tracking.capture;
    return () => {
      capturePosition.current = () => {};
      tracking.dispose();
    };
  }, [positionKey]);
  const rowProps = {
    ...props,
    onSelect: (next: Selection) => {
      capturePosition.current();
      props.onSelect(next);
    },
  };
  const terms = useMemo(
    () => deferredQuery.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean),
    [deferredQuery],
  );
  const available = openTab?.bots ?? bots;
  const resolveHost = useHostResolver(props.localHost);
  const needsChats = terms.length > 0 || unreadOnly;
  const results = useQueries({
    queries: needsChats
      ? available.map((bot) => botChatQuery(resolveHost(bot.hostId), bot.id))
      : [],
  });
  const unreadLoading = unreadOnly && results.some((result) => result.isLoading);
  const { shown, matchingChats, pins, pinnedIds, listedBots, shownIdsKey } = useMemo(() => {
    const matches = (text: string) =>
      terms.every((term) => text.toLocaleLowerCase().includes(term));
    const matched = new Map<string, Set<string>>();
    const filtered = available.filter((bot, index) => {
      const botMatches = matches(`${bot.name} ${bot.title} ${bot.description}`);
      const chats = results[index]?.data ?? [];
      if (unreadOnly) {
        const ids = new Set(
          chats
            .filter(
              (chat) =>
                projectSessionState(chat) === "finished" &&
                (botMatches || matches(displayTitle(chat.title))),
            )
            .map((chat) => chat.id),
        );
        matched.set(bot.id, ids);
        return ids.size > 0;
      }
      if (botMatches) return true;
      const ids = new Set(
        chats.filter((chat) => matches(displayTitle(chat.title))).map((chat) => chat.id),
      );
      matched.set(bot.id, ids);
      return ids.size > 0;
    });
    const nextPinnedIds = new Set(listUi.pinnedChats.map((pin) => pin.chatId));
    const nextListedBots = new Map(filtered.map((bot) => [bot.id, bot]));
    const nextPins = listUi.pinnedChats.filter(
      (pin) => nextListedBots.has(pin.botId) && (matched.get(pin.botId)?.has(pin.chatId) ?? true),
    );
    return {
      shown: filtered,
      matchingChats: matched,
      pins: nextPins,
      pinnedIds: nextPinnedIds,
      listedBots: nextListedBots,
      shownIdsKey: filtered.map((bot) => bot.id).join("|"),
    };
  }, [available, listUi.pinnedChats, results, terms, unreadOnly]);
  const reorder = useRef(props.onReorderBot);
  reorder.current = props.onReorderBot;
  const canReorder = !!props.onReorderBot && Platform.OS === "web";
  useEffect(() => {
    if (!canReorder) return;
    return mountDragReorder(listRef.current, {
      itemPrefix: "bot-row-",
      horizontal: false,
      color: colors.accent,
      indicator: "edge",
      onMove: (source, target, after) => reorder.current?.(source, target, after),
    });
    // 行集合变化时重新挂载以刷新 draggable 属性。
  }, [canReorder, colors.accent, shownIdsKey]);
  const leadId = openTab?.group?.leadId ?? null;
  if (
    props.splash &&
    bots.length === 0 &&
    hiddenArchivedCount === 0 &&
    pins.length === 0 &&
    !openTab
  ) {
    return (
      <View style={{ flex: 1, paddingBottom: bottomInset, backgroundColor: tokens.surfaceSidebar }}>
        <Splash colors={colors} background={tokens.surfaceSidebar} />
        <Footer colors={colors} onTeamMap={onTeamMap} onPending={onPending} />
      </View>
    );
  }
  return (
    <View style={{ flex: 1, paddingBottom: bottomInset, backgroundColor: colors.surface0 }}>
      <View
        style={{
          paddingHorizontal: navMetrics.space.md,
          paddingTop: navMetrics.space.md,
          gap: navMetrics.space.sm,
          paddingBottom: navMetrics.space.sm,
        }}
      >
        <SectionHeader
          colors={colors}
          count={available.length}
          unreadOnly={unreadOnly}
          onToggleUnread={() => setUnreadOnly((value) => !value)}
          onNewBot={onNewBot}
          onDisplayMenu={props.onDisplayMenu}
        />
        {available.length || query ? (
          <SearchField
            sidebar
            colors={colors}
            value={query}
            onChangeText={setQuery}
            placeholder={tr("Find bots and chats…")}
          />
        ) : null}
        {props.teamSwitcher}
      </View>
      <ScrollView
        ref={listRef}
        testID="bots-chat-list"
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 2, paddingBottom: 16 }}
      >
        {pins.length > 0 ? <PinnedSection {...rowProps} pins={pins} botById={listedBots} /> : null}
        {shown.map((bot) => (
          <BotGroup
            key={bot.id}
            matches={matchingChats.get(bot.id)}
            {...rowProps}
            tokens={tokens}
            bot={bot}
            lead={bot.id === leadId}
            pinnedIds={pinnedIds}
          />
        ))}
        {unreadLoading && shown.length === 0 ? (
          <SkeletonRows colors={colors} />
        ) : unreadOnly && shown.length === 0 ? (
          <EmptyState
            colors={colors}
            title={tr("No unread chats")}
            description={tr("Turn off the unread filter to see all chats.")}
            action={{
              icon: "X",
              label: tr("Show all chats"),
              onPress: () => setUnreadOnly(false),
            }}
          />
        ) : terms.length > 0 && shown.length === 0 ? (
          <EmptyState
            colors={colors}
            title={tr("No matching bots")}
            description={tr("Search by name, role or description.")}
            action={{ icon: "X", label: tr("Clear search"), onPress: () => setQuery("") }}
          />
        ) : openTab?.group && shown.length === 0 ? (
          <EmptyState
            colors={colors}
            title={tr("No bots on this team")}
            description={tr("Add bots to it in the team's settings.")}
            action={{
              icon: "Pencil",
              label: tr("Edit team"),
              onPress: () => onEditTeam(openTab.group!),
            }}
          />
        ) : bots.length === 0 ? (
          hiddenArchivedCount > 0 ? (
            <EmptyState
              colors={colors}
              title={tr("All bots are archived")}
              description={tr("Show archived bots to see them here.")}
              action={{ icon: "Archive", label: tr("Show archived"), onPress: onShowArchived }}
            />
          ) : (
            <EmptyState
              colors={colors}
              title={tr("No bots yet")}
              description={tr("Create a bot to get started")}
              action={{ icon: "Plus", label: tr("New bot"), onPress: onNewBot }}
            />
          )
        ) : null}
      </ScrollView>
      <Footer colors={colors} onTeamMap={onTeamMap} onPending={onPending} />
    </View>
  );
}

// ------------------------------------------------------------------ header / footer / empty

function SectionHeader({
  colors,
  count,
  unreadOnly,
  onToggleUnread,
  onNewBot,
  onDisplayMenu,
}: {
  count: number;
  unreadOnly: boolean;
  onToggleUnread(): void;
  onNewBot(): void;
  colors: Colors;
  onDisplayMenu(anchor: LayoutRectangle): void;
}) {
  const tr = useT();
  const ref = useRef<View>(null);
  const palette = navigationPalette(colors.surface0);
  const unreadLabel = unreadOnly ? tr("Show all chats") : tr("Only show unread chats");
  return (
    <SidebarHeader colors={colors} title={tr("Bots")} count={count}>
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={unreadLabel}
        accessibilityState={{ selected: unreadOnly }}
        {...tooltip(unreadLabel, "bottom")}
        onPress={onToggleUnread}
        style={{
          ...headerButtonStyle(colors),
          backgroundColor: unreadOnly ? palette.selected : colors.surface1,
        }}
      >
        <Icon name="Mail" size={16} color={unreadOnly ? palette.blue : colors.foregroundMuted} />
      </NavButton>
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={tr("New bot")}
        {...tooltip(tr("New bot"), "bottom")}
        onPress={onNewBot}
        style={headerButtonStyle(colors)}
      >
        <Icon name="Plus" size={16} color={colors.foregroundMuted} />
      </NavButton>
      <NavButton
        ref={ref}
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={tr("Bot list options")}
        {...tooltip(tr("Bot list options"), "bottom")}
        onPress={() => void measureAnchor(ref).then((anchor) => anchor && onDisplayMenu(anchor))}
        style={headerButtonStyle(colors)}
      >
        <Icon name="Settings2" size={16} color={colors.foregroundMuted} />
      </NavButton>
    </SidebarHeader>
  );
}

function Footer({
  colors,
  onTeamMap,
  onPending,
}: {
  colors: Colors;
  onTeamMap(): void;
  onPending(): void;
}) {
  const tr = useT();
  const openLibrary = useOpenLibrary();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 8,
        paddingVertical: 8,
        borderTopWidth: 1,
        borderTopColor: colors.border,
      }}
    >
      <FooterIconButton
        colors={colors}
        icon="Inbox"
        label={tr("Inbox")}
        text={tr("Inbox")}
        hint={tr("Everything waiting on your answer, across bots")}
        onPress={onPending}
      />
      <FooterIconButton colors={colors} icon="Network" label={tr("Team map")} onPress={onTeamMap} />
      <FooterIconButton
        colors={colors}
        icon="Blocks"
        label={tr("Skills & Tools")}
        onPress={() => openLibrary()}
      />
    </View>
  );
}

/** The sidebar footer's trailing icon buttons (Paseo's host, import and settings buttons): 32 box, 16pt icon. */
function FooterIconButton({
  colors,
  icon,
  label,
  text,
  hint,
  onPress,
}: {
  colors: Colors;
  icon: string;
  label: string;
  text?: string;
  hint?: string;
  onPress(): void;
}) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      {...tooltip(hint ?? label)}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => [
        {
          height: 32,
          minWidth: 32,
          borderRadius: 8,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          paddingHorizontal: text ? 8 : 0,
          backgroundColor: pressed ? colors.surface2 : hovered ? colors.surface1 : "transparent",
        },
        noSelect,
      ]}
    >
      <Icon name={icon} size={16} color={hovered ? colors.foreground : colors.foregroundMuted} />
      {text ? (
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            fontSize: ui(12),
            color: hovered ? colors.foreground : colors.foregroundMuted,
          }}
        >
          {text}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** Paseo's SidebarProjectEmptyState (sidebar/empty-states.tsx). */
function EmptyState({
  colors,
  title,
  description,
  action,
}: {
  colors: Colors;
  title: string;
  description: string;
  action: { icon: string; label: string; onPress(): void };
}) {
  return (
    <View
      style={{
        marginHorizontal: 8,
        marginTop: 16,
        paddingTop: 24,
        paddingBottom: 16,
        paddingHorizontal: 16,
        borderRadius: 8,
        backgroundColor: colors.surface0,
        alignItems: "center",
        gap: 12,
      }}
    >
      <Text
        style={{
          color: colors.foreground,
          fontSize: ui(12),
          fontWeight: "500",
          textAlign: "center",
        }}
      >
        {title}
      </Text>
      <Text style={{ color: colors.foregroundMuted, fontSize: ui(12), textAlign: "center" }}>
        {description}
      </Text>
      <GhostButton
        colors={colors}
        icon={action.icon}
        label={action.label}
        onPress={action.onPress}
      />
    </View>
  );
}

/** Paseo's Button variant="ghost" size="sm". */
function GhostButton({
  colors,
  icon,
  label,
  onPress,
}: {
  colors: Colors;
  icon: string;
  label: string;
  onPress(): void;
}) {
  const { hovered, hoverProps } = useHover();
  const tint = hovered ? colors.foreground : colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        minHeight: 32,
        paddingHorizontal: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: "transparent",
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Icon name={icon} size={14} color={tint} />
      <Text style={{ fontSize: ui(14), color: tint }}>{label}</Text>
    </Pressable>
  );
}

// ------------------------------------------------------------------ pinned

type PinnedProps = BotSidebarProps & {
  pins: BotListUi["pinnedChats"];
  botById: ReadonlyMap<string, Bot>;
};

function PinnedSection(props: PinnedProps) {
  const { colors, pins, ui: listUi, touch, onTogglePinnedSection } = props;
  const tr = useT();
  const collapsed = listUi.pinnedCollapsed;
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? pins : pins.slice(0, SIDEBAR_GROUP_LIMIT);
  const { hovered, hoverProps } = useHover();
  return (
    <View style={{ marginBottom: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("Pinned")}
        accessibilityState={{ expanded: !collapsed }}
        onPress={onTogglePinnedSection}
        {...hoverProps}
        style={[
          {
            minHeight: 36,
            flexDirection: "row",
            alignItems: "center",
            alignSelf: "flex-start",
            gap: 4,
            paddingHorizontal: 8,
            paddingVertical: 4,
          },
          noSelect,
        ]}
      >
        <Text style={{ fontSize: ui(12), color: colors.foregroundMuted }}>{tr("Pinned")}</Text>
        {hovered || touch ? (
          <Icon
            name={collapsed ? "ChevronRight" : "ChevronDown"}
            size={12}
            color={colors.foregroundMuted}
          />
        ) : null}
      </Pressable>
      {collapsed ? null : (
        <>
          {visible.map((pin) => (
            <PinnedChatRow
              key={pin.chatId}
              {...props}
              bot={props.botById.get(pin.botId)!}
              chatId={pin.chatId}
            />
          ))}
          {pins.length > SIDEBAR_GROUP_LIMIT ? (
            <ShowMoreRow
              colors={colors}
              expanded={expanded}
              onPress={() => setExpanded(!expanded)}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

function PinnedChatRow({
  colors,
  bot,
  chatId,
  selection,
  localHost,
  touch,
  onSelect,
  onChatMenu,
  onToggleChatPin,
  onArchiveChat,
}: PinnedProps & { bot: Bot; chatId: string }) {
  const host = useBotHost(bot.hostId, localHost);
  const chats = useBotChats(host, bot.id);
  const chat = chats.data?.find((entry) => entry.id === chatId);
  if (!chat) return null;
  return (
    <ChatRow
      colors={colors}
      chat={chat}
      bot={bot}
      hostId={host.key}
      hoisted
      pinned
      touch={touch}
      selected={selection?.botId === bot.id && selection.chatId === chat.id}
      onPress={() => onSelect({ botId: bot.id, chatId: chat.id })}
      onMenu={(anchor, source) =>
        onChatMenu(bot, chat, anchor, source, { siblings: [], pinned: true })
      }
      onTogglePin={onToggleChatPin ? () => onToggleChatPin(bot, chat, true) : undefined}
      onArchive={onArchiveChat ? (anchor) => onArchiveChat(bot, chat, anchor, true) : undefined}
    />
  );
}

// ------------------------------------------------------------------ bot group

type GroupProps = BotSidebarProps & {
  matches?: Set<string>;
  bot: Bot;
  tokens: NativeTokens;
  pinnedIds: ReadonlySet<string>;
  /** The team's Chief of Staff. */ lead?: boolean;
};

function BotGroup(props: GroupProps) {
  const {
    colors,
    bot,
    selection,
    ui: listUi,
    localHost,
    touch,
    pinnedIds,
    onSelect,
    onChatMenu,
    onToggleChatPin,
    onArchiveChat,
  } = props;
  const host = useBotHost(bot.hostId, localHost);
  const chats = useBotChats(host, bot.id);
  const [expanded, setExpanded] = useState(false);
  const isOpen = !!props.matches || !listUi.collapsed.includes(bot.id);
  const botSelected = selection?.botId === bot.id;
  const draftSelected = botSelected && selection?.chatId === null;

  const unpinned = (chats.data ?? []).filter((chat) => !pinnedIds.has(chat.id));
  const ordered = orderChats(unpinned, listUi.chatSort, listUi.chatOrder[bot.id]);
  const siblings = ordered.map((chat) => chat.id);
  const visible = props.matches
    ? ordered.filter((chat) => props.matches!.has(chat.id))
    : expanded
      ? ordered
      : ordered.slice(0, SIDEBAR_GROUP_LIMIT);
  const loading = !!host.api && chats.isLoading;
  // Collapsed rows carry their chats' most urgent status; open ones leave it to the rows.
  const aggregate = isOpen ? null : aggregateBuckets(unpinned.map(chatBucket));

  let children: ReactNode = null;
  if (isOpen) {
    if (loading) children = <SkeletonRows colors={colors} />;
    else if (ordered.length > 0 || draftSelected) {
      children = (
        <>
          {visible.map((chat) => (
            <ChatRow
              key={chat.id}
              colors={colors}
              chat={chat}
              bot={bot}
              hostId={host.key}
              pinned={false}
              touch={touch}
              selected={botSelected && selection?.chatId === chat.id}
              onPress={() => onSelect({ botId: bot.id, chatId: chat.id })}
              onMenu={(anchor, source) =>
                onChatMenu(bot, chat, anchor, source, { siblings, pinned: false })
              }
              onTogglePin={onToggleChatPin ? () => onToggleChatPin(bot, chat, false) : undefined}
              onArchive={
                onArchiveChat ? (anchor) => onArchiveChat(bot, chat, anchor, false) : undefined
              }
            />
          ))}
          {!props.matches && ordered.length > SIDEBAR_GROUP_LIMIT ? (
            <ShowMoreRow
              colors={colors}
              expanded={expanded}
              onPress={() => setExpanded(!expanded)}
            />
          ) : null}
        </>
      );
    }
  }

  return (
    <View
      testID={`bot-group-${bot.id}`}
      role="group"
      accessibilityLabel={bot.name}
      style={{ paddingBottom: children ? 12 : 0 }}
    >
      <BotRow
        {...props}
        hostId={host.key}
        isOpen={isOpen}
        aggregate={aggregate}
        hostLabel={host.online ? null : host.label}
      />
      {children ? <View style={{ marginStart: navMetrics.indent }}>{children}</View> : null}
    </View>
  );
}

function BotRow({
  colors,
  tokens,
  bot,
  hostId,
  lead,
  touch,
  isOpen,
  aggregate,
  hostLabel,
  onToggle,
  onSelect,
  onBotMenu,
}: GroupProps & {
  hostId: string;
  isOpen: boolean;
  aggregate: ChatBucket | null;
  hostLabel: string | null;
}) {
  const tr = useT();
  const { locale } = useI18n();
  const markColor = useEntryMarkColor([botEntryMarkKey(hostId, bot.id)]);
  const [hovered, setHovered] = useState(false);
  const kebabRef = useRef<View>(null);
  const plus = useHover();
  const actionsVisible = hovered || touch;
  const backdrop = hovered ? colors.surface1 : tokens.surfaceSidebar;
  // The row's press target sits behind its content and the + / ⋮ buttons are its siblings,
  // not children: nested pressables let a button press leak into the row on react-native-web.
  return (
    <View
      testID={`bot-row-${bot.id}`}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[
        {
          position: "relative",
          minHeight: 36,
          paddingVertical: 8,
          paddingHorizontal: 8,
          borderRadius: 8,
          marginBottom: 4,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          backgroundColor: hovered ? colors.surface1 : "transparent",
        },
        noSelect,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={translate(locale, "Toggle chats for {{name}}", { name: bot.name })}
        accessibilityState={{ expanded: isOpen }}
        onPress={() => onToggle(bot.id)}
        {...contextMenuProps((anchor) => onBotMenu(bot, anchor, "context"))}
        style={({ pressed }) => ({
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          borderRadius: 8,
          backgroundColor: pressed ? colors.surface2 : "transparent",
        })}
      />
      <View
        pointerEvents="none"
        style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}
      >
        <View
          style={{
            width: 16,
            height: 20,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {hovered || touch ? (
            <Icon name={isOpen ? "ChevronDown" : "ChevronRight"} size={14} color={CHEVRON_COLOR} />
          ) : (
            <View style={{ position: "relative", width: 16, height: 16 }}>
              <Avatar avatar={bot.avatar} size={16} />
              {aggregate ? (
                <StatusBadge
                  colors={colors}
                  tokens={tokens}
                  bucket={aggregate}
                  backdrop={backdrop}
                />
              ) : null}
            </View>
          )}
        </View>
        <Text
          numberOfLines={1}
          style={{
            minWidth: 0,
            flexShrink: 1,
            fontSize: ui(14),
            color: colors.foregroundMuted,
            opacity: bot.archived ? 0.6 : 1,
          }}
        >
          {bot.name}
          {hostLabel ? ` · ${translate(locale, "{{host}} offline", { host: hostLabel })}` : ""}
        </Text>
        {lead ? <Icon name="Crown" size={12} color={colors.foregroundMuted} /> : null}
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
          flexShrink: 0,
          marginRight: -6,
        }}
      >
        <View
          style={{
            width: 24,
            height: 24,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            opacity: actionsVisible ? 1 : 0,
          }}
          pointerEvents={actionsVisible ? "auto" : "none"}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={translate(locale, "New chat with {{name}}", { name: bot.name })}
            {...tooltip(tr("New chat"), "bottom")}
            hitSlop={8}
            onPress={() => onSelect({ botId: bot.id, chatId: null })}
            {...plus.hoverProps}
            style={({ pressed: down }) => ({
              width: 24,
              height: 24,
              borderRadius: 6,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: plus.hovered || down ? colors.surface1 : "transparent",
            })}
          >
            {({ pressed: down }) => (
              <Icon
                name="Plus"
                size={15}
                color={plus.hovered || down ? colors.foreground : colors.foregroundMuted}
              />
            )}
          </Pressable>
        </View>
        <View
          style={{ opacity: actionsVisible ? 1 : 0 }}
          pointerEvents={actionsVisible ? "auto" : "none"}
        >
          <KebabButton
            colors={colors}
            buttonRef={kebabRef}
            label={tr("Bot actions")}
            onPress={() =>
              void measureAnchor(kebabRef).then(
                (anchor) => anchor && onBotMenu(bot, anchor, "kebab"),
              )
            }
          />
        </View>
      </View>
      <EntryColorBorder color={markColor} radius={8} />
    </View>
  );
}

// ------------------------------------------------------------------ rows

interface ChatRowProps {
  colors: Colors;
  chat: PaseoAgent;
  bot: Bot;
  hostId: string;
  selected: boolean;
  touch: boolean;
  /** Pinned rows sit outside their bot, so they lead with its avatar and name it underneath. */
  hoisted?: boolean;
  /** 会话是否已置顶：决定悬停图钉的含义与颜色。 */
  pinned: boolean;
  onPress(): void;
  onMenu(anchor: LayoutRectangle, source: MenuSource): void;
  onTogglePin?(): void;
  onArchive?(anchor: LayoutRectangle): void;
}

/** 项目区置顶图钉（navigation-actions 的 WorkspacePin）：倾斜 45°。 */
function PinGlyph({ color }: { color: string }) {
  return (
    <View style={{ transform: [{ rotate: "45deg" }] }}>
      <Icon name="Pin" size={15} color={color} />
    </View>
  );
}

/** 行尾快捷操作按钮尺寸，与项目区 rowActionStyle 一致。 */
const chatActionStyle = {
  width: 22,
  height: navMetrics.height.session - 4,
  alignItems: "center",
  justifyContent: "center",
} as const;

/**
 * 机器人会话沿用项目区的会话行样式：已读会话行尾显示最后操作时间，未读等其他
 * 状态在同一位置显示状态点（不显示时间）；悬停或键盘聚焦时换成置顶 / 归档 / 更多快捷操作。
 * 触摸设备没有悬停，保留行尾时间/状态点与「更多」按钮。
 */
const ChatRow = memo(function ChatRow({
  colors,
  chat,
  bot,
  hostId,
  selected,
  touch,
  hoisted,
  pinned,
  onPress,
  onMenu,
  onTogglePin,
  onArchive,
}: ChatRowProps) {
  const tr = useT();
  const row = useRowActivity();
  const markColor = useEntryMarkColor([sessionEntryMarkKey(hostId, chat.id)]);
  const hovered = row.hovered;
  const actionsVisible = row.active;
  const kebabRef = useRef<View>(null);
  const archiveRef = useRef<View>(null);
  const pinLabel = pinned ? tr("Unpin") : tr("Pin to top");
  const state = projectSessionState(chat);
  const palette = navigationPalette(colors.surface0);
  const title = displayTitle(chat.title);
  const showKebab = actionsVisible || touch;
  const background = selected
    ? hovered
      ? palette.selectedHover
      : palette.selected
    : hovered
      ? palette.hover
      : "transparent";
  return (
    <View
      testID={`bot-chat-${chat.id}`}
      {...row.props}
      style={[
        {
          position: "relative",
          minHeight: navMetrics.height.session,
          marginBottom: 2,
          flexDirection: "row",
          alignItems: "center",
          paddingRight: 2,
          borderRadius: navMetrics.radius.row,
          backgroundColor: background,
        },
        noSelect,
      ]}
    >
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={`${title} · ${translateProject(stateLabels[state])}`}
        accessibilityState={{ selected }}
        onPress={onPress}
        {...contextMenuProps((anchor) => onMenu(anchor, "context"))}
        style={{
          flex: 1,
          minHeight: navMetrics.height.session,
          flexDirection: "row",
          alignItems: "center",
          gap: navMetrics.space.sm,
          paddingHorizontal: navMetrics.space.sm,
        }}
      >
        {hoisted ? <Avatar avatar={bot.avatar} size={16} /> : null}
        {chat.provider ? (
          <ProviderIcon
            provider={chat.provider}
            hostId={hostId}
            size={14}
            color={colors.foregroundMuted}
          />
        ) : (
          <Icon name="Bot" size={14} color={colors.foregroundMuted} />
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            numberOfLines={1}
            style={{
              fontSize: navMetrics.font.body,
              fontWeight: selected ? "600" : "400",
              color: selected ? palette.blue : colors.foreground,
            }}
          >
            {title}
          </Text>
          {hoisted ? (
            <Text
              numberOfLines={1}
              style={{ fontSize: ui(12), lineHeight: 16, color: colors.foregroundMuted }}
            >
              {bot.name}
            </Text>
          ) : null}
        </View>
      </NavButton>
      {actionsVisible ? null : state === "idle" ? (
        <RowAge
          value={chatActivityAt(chat)}
          color={colors.foregroundMuted}
          label={(age) => tr("Last activity: {{age}}", { age })}
        />
      ) : (
        // 未读（绿点）/ 运行中 / 待授权 / 出错时，行尾只显示状态点，不再显示时间；
        // 已读（idle）不显示灰点，只保留最后操作时间。
        <View style={{ paddingHorizontal: navMetrics.space.xs }}>
          <SessionStatusDot
            state={state}
            colors={{
              running: palette.running,
              permission: palette.permission,
              error: palette.error,
              finished: colors.statusSuccess ?? "#3fb950",
              idle: colors.foregroundMuted,
            }}
          />
        </View>
      )}
      {actionsVisible && onTogglePin ? (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={pinLabel}
          {...tooltip(pinLabel, "bottom")}
          onPress={onTogglePin}
          style={chatActionStyle}
        >
          <PinGlyph color={pinned ? palette.blue : colors.foregroundMuted} />
        </NavButton>
      ) : null}
      {actionsVisible && onArchive ? (
        <NavButton
          ref={archiveRef}
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("Archive chat")}
          {...tooltip(tr("Archive chat"), "bottom")}
          onPress={() =>
            void measureAnchor(archiveRef).then((anchor) => anchor && onArchive(anchor))
          }
          style={chatActionStyle}
        >
          <Icon name="Archive" size={15} color={colors.foregroundMuted} />
        </NavButton>
      ) : null}
      {showKebab ? (
        <NavButton
          ref={kebabRef}
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={tr("Chat actions")}
          {...tooltip(tr("Chat actions"), "bottom")}
          onPress={() =>
            void measureAnchor(kebabRef).then((anchor) => anchor && onMenu(anchor, "kebab"))
          }
          style={chatActionStyle}
        >
          <Icon name="MoreHorizontal" size={15} color={colors.foregroundMuted} />
        </NavButton>
      ) : null}
      <EntryColorBorder color={markColor} radius={navMetrics.radius.row} />
    </View>
  );
});

/** Paseo's SidebarGroupToggleRow. */
function ShowMoreRow({
  colors,
  expanded,
  onPress,
}: {
  colors: Colors;
  expanded: boolean;
  onPress(): void;
}) {
  const tr = useT();
  const { hovered, hoverProps } = useHover();
  const label = expanded ? tr("Show less") : tr("Show more");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded }}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => [
        {
          minHeight: 36,
          marginBottom: 2,
          paddingVertical: 8,
          paddingLeft: 8,
          paddingRight: 12,
          borderRadius: 8,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          backgroundColor: pressed ? colors.surface2 : hovered ? colors.surface1 : "transparent",
        },
        noSelect,
      ]}
    >
      {({ pressed }) => (
        <>
          <View
            style={{
              width: 16,
              height: 16,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Icon
              name={expanded ? "ChevronUp" : "ChevronDown"}
              size={14}
              color={hovered || pressed ? colors.foreground : colors.foregroundMuted}
            />
          </View>
          <Text
            numberOfLines={1}
            style={{
              minWidth: 0,
              flexShrink: 1,
              fontSize: ui(14),
              color: hovered || pressed ? colors.foreground : colors.foregroundMuted,
            }}
          >
            {label}
          </Text>
        </>
      )}
    </Pressable>
  );
}

function KebabButton({
  colors,
  buttonRef,
  label,
  onPress,
}: {
  colors: Colors;
  buttonRef: RefObject<View | null>;
  label: string;
  onPress(): void;
}) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityLabel={label}
      {...tooltip(label, "bottom")}
      hitSlop={8}
      onPress={onPress}
      {...hoverProps}
      style={{
        width: 24,
        height: 24,
        borderRadius: 6,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        backgroundColor: hovered ? colors.surface2 : "transparent",
      }}
    >
      <Icon
        name="MoreVertical"
        size={14}
        color={hovered ? colors.foreground : colors.foregroundMuted}
      />
    </Pressable>
  );
}

// ------------------------------------------------------------------ status glyphs

function Dot({ color }: { color: string }) {
  return <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />;
}

/**
 * Lucide CircleAlert at 12pt with a surface0 stroke and statusDotWarning fill, as Paseo
 * draws needs-input: an amber disc with the "!" knocked out.
 */
function NeedsInputGlyph({ colors, tokens }: { colors: Colors; tokens: NativeTokens }) {
  return (
    <View style={{ width: 12, height: 12, alignItems: "center", justifyContent: "center" }}>
      <View
        style={{
          width: 11,
          height: 11,
          borderRadius: 5.5,
          backgroundColor: colors.surface0,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View
          style={{
            width: 9,
            height: 9,
            borderRadius: 4.5,
            backgroundColor: tokens.statusDotWarning,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <View
            style={{ width: 1, height: 3, borderRadius: 0.5, backgroundColor: colors.surface0 }}
          />
          <View
            style={{
              width: 1,
              height: 1,
              marginTop: 1,
              borderRadius: 0.5,
              backgroundColor: colors.surface0,
            }}
          />
        </View>
      </View>
    </View>
  );
}

// Paseo's project status badge (project-leading-visual.tsx): a 12pt shell at -4 on the
// icon's bottom-right corner, filled with the row's own background so it reads as a hole.
const BADGE_SIZE = 12;
const BADGE_OFFSET = -4;
const RING_FRAME = 14;

function StatusBadge({
  colors,
  tokens,
  bucket,
  backdrop,
}: {
  colors: Colors;
  tokens: NativeTokens;
  bucket: ChatBucket;
  backdrop: string;
}) {
  const { locale } = useI18n();
  if (bucket === "done") return null;
  if (bucket === "running") {
    const offset = BADGE_OFFSET - (RING_FRAME - BADGE_SIZE) / 2;
    return (
      <View
        accessibilityLabel={translate(locale, BUCKET_LABELS[bucket])}
        style={{ position: "absolute", right: offset, bottom: offset }}
      >
        <StatusRing color={tokens.statusDotRunning} backdrop={backdrop} />
      </View>
    );
  }
  return (
    <View
      accessibilityLabel={translate(locale, BUCKET_LABELS[bucket])}
      style={{
        position: "absolute",
        right: BADGE_OFFSET,
        bottom: BADGE_OFFSET,
        width: BADGE_SIZE,
        height: BADGE_SIZE,
        borderRadius: BADGE_SIZE / 2,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        backgroundColor: backdrop,
      }}
    >
      {bucket === "needs_input" ? (
        <NeedsInputGlyph colors={colors} tokens={tokens} />
      ) : (
        <Dot color={bucket === "failed" ? tokens.statusDotDanger : tokens.statusDotSuccess} />
      )}
    </View>
  );
}

// One clock for every ring (status-ring/clock.ts): every ring reads the same value, so
// rings that mount mid-turn land in phase with the ones already turning.
const RING_PERIOD_MS = 900;
const SIDEBAR_ANIMATIONS_STYLE_ID = "pbot-sidebar-animations";
const SIDEBAR_ANIMATIONS_CSS = `
@keyframes pbot-ring-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes pbot-skeleton-pulse {
  0%, 100% { opacity: 0.4; }
  50% { opacity: 0.8; }
}
[data-pbot-ring-spin] {
  animation: pbot-ring-spin ${RING_PERIOD_MS}ms steps(24, end) infinite;
}
[data-pbot-skeleton-pulse] {
  animation: pbot-skeleton-pulse 2000ms ease-in-out infinite;
}
[${PAGE_HIDDEN_ANIMATION_ATTR}] [data-pbot-ring-spin],
[${PAGE_HIDDEN_ANIMATION_ATTR}] [data-pbot-skeleton-pulse] {
  animation-play-state: paused;
}
@media (prefers-reduced-motion: reduce) {
  [data-pbot-ring-spin],
  [data-pbot-skeleton-pulse] {
    animation: none;
  }
}`;

function ensureSidebarAnimations(): void {
  ensureStyle(SIDEBAR_ANIMATIONS_STYLE_ID, SIDEBAR_ANIMATIONS_CSS);
  ensureAnimationVisibilitySync();
}

const ringProgress = new Animated.Value(0);
const ringRotation = ringProgress.interpolate({
  inputRange: [0, 1],
  outputRange: ["0deg", "360deg"],
});
let ringUsers = 0;
let ringLoop: Animated.CompositeAnimation | null = null;

function useRingClock(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    ringUsers += 1;
    if (!ringLoop) {
      ringProgress.setValue(0);
      ringLoop = Animated.loop(
        Animated.timing(ringProgress, {
          toValue: 1,
          duration: RING_PERIOD_MS,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      );
      ringLoop.start();
    }
    return () => {
      ringUsers -= 1;
      if (ringUsers === 0 && ringLoop) {
        ringLoop.stop();
        ringLoop = null;
      }
    };
  }, [enabled]);
  return ringRotation;
}

/**
 * Paseo's StatusRing: a 6pt dot inside a 12pt ring (1.5 stroke, track at 0.3) with a
 * quarter arc at 0.9 turning every 900ms, in a 14pt frame that knocks out `backdrop`.
 */
function StatusRing({ color, backdrop }: { color: string; backdrop?: string }) {
  const isWeb = Platform.OS === "web";
  const rotate = useRingClock(!isWeb);
  useEffect(() => {
    if (isWeb) ensureSidebarAnimations();
  }, [isWeb]);
  const circle = { width: 12, height: 12, borderRadius: 6, borderWidth: 1.5 } as const;
  return (
    <View
      style={{
        width: RING_FRAME,
        height: RING_FRAME,
        borderRadius: RING_FRAME / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: backdrop,
      }}
    >
      <View style={{ ...circle, position: "absolute", borderColor: color, opacity: 0.3 }} />
      {isWeb ? (
        <View
          {...({ dataSet: { pbotRingSpin: "" } } as object)}
          style={{ position: "absolute", width: 12, height: 12 }}
        >
          <View
            style={{ ...circle, borderColor: "transparent", borderTopColor: color, opacity: 0.9 }}
          />
        </View>
      ) : (
        <Animated.View
          style={{ position: "absolute", width: 12, height: 12, transform: [{ rotate }] }}
        >
          <View
            style={{ ...circle, borderColor: "transparent", borderTopColor: color, opacity: 0.9 }}
          />
        </Animated.View>
      )}
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
    </View>
  );
}

// ------------------------------------------------------------------ skeleton

/** Paseo's SidebarAgentListSkeleton rows, pulsing 0.4–0.8 over a second each way. */
function SkeletonRows({ colors }: { colors: Colors }) {
  const tr = useT();
  const isWeb = Platform.OS === "web";
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (isWeb) {
      ensureSidebarAnimations();
      return;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1000, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1000, useNativeDriver: true }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [isWeb, pulse]);
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.4, 0.8] });
  const webPulseProps = isWeb ? ({ dataSet: { pbotSkeletonPulse: "" } } as object) : {};
  return (
    <View accessibilityLabel={tr("Loading chats")} style={{ gap: 4 }}>
      {[1, 0.7].map((rowOpacity) => (
        <View
          key={rowOpacity}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingVertical: 8,
            paddingHorizontal: 12,
            marginLeft: 4,
            opacity: rowOpacity,
          }}
        >
          {isWeb ? (
            <>
              <View
                {...webPulseProps}
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: colors.surface2,
                }}
              />
              <View
                {...webPulseProps}
                style={{
                  flex: 1,
                  height: 12,
                  borderRadius: 2,
                  backgroundColor: colors.surface2,
                }}
              />
            </>
          ) : (
            <>
              <Animated.View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: colors.surface2,
                  opacity,
                }}
              />
              <Animated.View
                style={{
                  flex: 1,
                  height: 12,
                  borderRadius: 2,
                  backgroundColor: colors.surface2,
                  opacity,
                }}
              />
            </>
          )}
        </View>
      ))}
    </View>
  );
}
