import type { PluginTheme } from "@getpaseo/plugin";
import { useSettings } from "@getpaseo/plugin/client";
import { AgentChat, Icon, ScrollView, copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View, type LayoutRectangle } from "react-native";
import type { toWire } from "../../shared/bots/attachments";
import type { Bot } from "../../shared/bots/bot";
import type { StoredBotChatMeta, StoredChatMessage } from "../../shared/bots/chat-records";
import { toolkitSettings } from "../../shared/settings/plugin";
import { displayTitle } from "../../shared/bots/chat";
import { quoteMessage, type MessageBookmark } from "../../shared/bots/bookmarks";
import { chatTranscript } from "../../shared/bots/transcript";
import { Avatar } from "./Avatar";
import { Composer } from "./chat/Composer";
import { NativeChat } from "./chat/NativeChat";
import { ChatStream } from "./chat/Stream";
import { ArchivedChatBanner } from "./chat/ArchivedChatBanner";
import { storedChatState } from "./chat/stored-chat";
import { BookmarksSheet, useMessageBookmarks } from "./chat/Bookmarks";
import { SessionList, SessionListColumn } from "./chat/SessionList";
import { setSessionListOpen, setSessionListWidth, useSessionList } from "./chat/session-list-store";
import {
  pendingBookmarkReveal,
  requestBookmarkReveal,
  takeBookmarkReveal,
} from "./chat/bookmark-reveal";
import { insertDraftText, useDraftCreationPending, useDraftStore } from "./chat/composer/drafts";
import { composerDraftKey } from "./chat/composer/logic";
import type { BotHost } from "./data";
import { errorText, nativeTokens } from "../ui/native";
import { ui } from "../ui/typography";
import { measureAnchor } from "./ui/Menu";
import { useT } from "./i18n";
import { listenForFind } from "../platform/web";
import type { ChatState } from "./chat/session/useChat";
import { HeaderButton } from "./ui/HeaderButton";
import { tooltip } from "../ui/tooltip";

type Colors = PluginTheme["colors"];

export interface ChatPaneProps {
  theme: PluginTheme;
  bot: Bot;
  host: BotHost;
  chat: ChatState;
  chatId: string | null;
  /** 只读会话（Paseo 列表已不再返回）：`detached` 读 Paseo 时间线，`gone` 读本地正文副本。 */
  archive?: ArchivedChatView | null;
  panelOpen: boolean;
  hostHeader?: boolean;
  layout: { compact: boolean; platform: "ios" | "android" | "web" };
  keyboardOpen: boolean;
  /** Bumps when Paseo's font sizes change, so list rows re-render. */
  typeVersion: number;
  onBack?(): void;
  /** Opens the bot menu anchored to the header's "···" button. */
  onBotMenu(anchor: LayoutRectangle | null): void;
  onTogglePanel(): void;
  /** Creates the chat with its first message. */
  onStart(message: OutgoingMessage): Promise<void>;
  /** Shows another chat of this bot (a routine run's own chat). */
  onOpenChat(chatId: string): void;
  onOpenBotChat?(botId: string, chatId: string): void;
  /** Opens the bot's Model settings from the composer's model menu. */
  onOpenModelSettings?(): void;
}

export interface ArchivedChatView {
  mode: "detached" | "gone";
  chat: StoredBotChatMeta;
  /** `gone` 时的本地正文；读取中为 null。 */
  messages: StoredChatMessage[] | null;
}

export interface OutgoingMessage {
  text: string;
  messageId: string;
  images: { data: string; mimeType: string }[];
  attachments: ReturnType<typeof toWire>["attachments"];
}

export function ChatPane({
  theme,
  bot,
  host,
  chat,
  chatId,
  archive = null,
  panelOpen,
  layout,
  keyboardOpen,
  typeVersion,
  hostHeader = false,
  onBack,
  onBotMenu,
  onTogglePanel,
  onStart,
  onOpenChat,
  onOpenBotChat,
  onOpenModelSettings,
}: ChatPaneProps) {
  const { colors } = theme;
  const tr = useT();
  const display = useSettings(toolkitSettings);
  const foldActivity =
    display.status === "ready" &&
    display.values.compactEnabled &&
    display.values.compactDisplayMode === "folded";
  // 只读会话：已脱离 Paseo 列表时仍读 Paseo 时间线；Paseo 也读不到时改用本地正文副本。
  const readOnly = chatId !== null && archive !== null;
  const goneMessages = archive?.mode === "gone" ? archive.messages : null;
  const storedState = useMemo(
    () => (archive?.mode === "gone" ? storedChatState(goneMessages ?? [], archive.chat) : null),
    [archive?.mode, archive?.chat.id, goneMessages],
  );
  const view = storedState ?? chat;
  const running =
    !readOnly && (chat.agent?.status === "running" || chat.agent?.status === "initializing");
  const empty =
    view.entries.length === 0 &&
    !view.loading &&
    !view.error &&
    (view.agent?.pendingPermissions.length ?? 0) === 0 &&
    !(archive?.mode === "gone" && goneMessages === null);
  const title = chatId ? displayTitle(chat.agent?.title ?? archive?.chat.title) : tr("New chat");
  const canFind = chatId !== null && !empty;
  const toast = useToast();
  const saved = useMessageBookmarks(bot.id, host.key, chatId);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [revealBookmark, setRevealBookmark] = useState(() =>
    pendingBookmarkReveal(host.key, bot.id, chatId),
  );
  useEffect(() => {
    takeBookmarkReveal(host.key, bot.id, chatId);
  }, [host.key, bot.id, chatId]);
  const [findOpen, setFindOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  // 右侧「会话列表」（该机器人全部会话，含已归档）；状态跨会话保留，切换会话后列表仍展开。
  const sessionList = useSessionList();
  const sessionListPane = sessionList.open ? (
    <SessionList
      theme={theme}
      botId={bot.id}
      host={host}
      chatId={chatId}
      compact={layout.compact}
      platform={layout.platform}
      onOpenChat={(id) => {
        // 窄屏上列表覆盖聊天区，打开会话后收起以显示对话。
        if (layout.compact) setSessionListOpen(false);
        if (id !== chatId) onOpenChat(id);
      }}
      onClose={() => setSessionListOpen(false)}
    />
  ) : null;
  const draftStore = useDraftStore();
  const nativeAvailable = chatId !== null && typeof AgentChat === "function" && !readOnly;
  const useNativeChat = nativeAvailable && !findOpen && !historyOpen && !revealBookmark;
  const openFind = () => setFindOpen(true);
  useEffect(() => setFindOpen(false), [chatId]);
  // ⌘F / Ctrl+F finds in the open chat on the desktop.
  useEffect(() => (canFind ? listenForFind(openFind) : undefined), [canFind]);
  const applyDraft = async (text: string) => {
    try {
      await insertDraftText(draftStore, composerDraftKey(host.key, bot.id, chatId), text);
    } catch (error) {
      toast.error(errorText(error));
    }
  };
  const copyStoredTranscript = async () => {
    try {
      await copyText(
        chatTranscript({
          title,
          botName: bot.name,
          entries: view.entries,
          exportedAt: new Date(),
        }),
      );
      toast.show(tr("Transcript copied"), { variant: "success" });
    } catch (error) {
      toast.error(tr("Couldn't copy the transcript: {{error}}", { error: errorText(error) }));
    }
  };
  const openBookmark = (bookmark: MessageBookmark) => {
    setBookmarksOpen(false);
    setFindOpen(false);
    if (bookmark.chatId === chatId) {
      setHistoryOpen(true);
      setRevealBookmark(bookmark);
    } else {
      requestBookmarkReveal(bookmark);
      onOpenChat(bookmark.chatId);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <Header
        colors={colors}
        hostHeader={hostHeader}
        title={title}
        subtitle={bot.name}
        hostBadge={host.isLocal ? null : host.label}
        compact={layout.compact}
        panelOpen={panelOpen}
        onBack={onBack}
        onMenu={onBotMenu}
        onTogglePanel={onTogglePanel}
        onFind={canFind ? (findOpen ? () => setFindOpen(false) : openFind) : undefined}
        onCloseHistory={
          nativeAvailable && (historyOpen || revealBookmark)
            ? () => {
                setHistoryOpen(false);
                setFindOpen(false);
                setRevealBookmark(null);
              }
            : undefined
        }
        onBookmarks={() => setBookmarksOpen(true)}
        sessionListOpen={sessionList.open}
        onToggleSessionList={() => setSessionListOpen(!sessionList.open)}
      />
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          {readOnly && archive ? (
            <ArchivedChatBanner
              theme={theme}
              mode={archive.mode}
              chat={archive.chat}
              onCopyTranscript={
                archive.mode === "gone" && view.entries.length > 0
                  ? () => void copyStoredTranscript()
                  : undefined
              }
            />
          ) : null}
          {useNativeChat ? (
            <NativeChat
              key={chatId}
              agentId={chatId}
              workspaceId={chat.agent?.workspaceId}
              host={host}
              theme={theme}
              running={running}
              sticky={
                layout.platform === "web" &&
                display.status === "ready" &&
                display.values.stickyEnabled
              }
            />
          ) : chatId === null || (empty && !revealBookmark) ? (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{
                flexGrow: 1,
                alignItems: "center",
                justifyContent: "center",
                gap: 12,
                padding: 24,
              }}
            >
              <Avatar avatar={bot.avatar} size={56} />
              <Text style={{ color: colors.foreground, fontSize: ui(18), fontWeight: "500" }}>
                {bot.name}
              </Text>
              {bot.description ? (
                <Text
                  style={{
                    color: colors.foregroundMuted,
                    fontSize: ui(14),
                    textAlign: "center",
                    maxWidth: 420,
                  }}
                >
                  {bot.description}
                </Text>
              ) : null}
              {chatId === null && !(layout.compact && keyboardOpen) ? (
                <DraftExamples
                  colors={colors}
                  bot={bot}
                  host={host}
                  compact={layout.compact}
                  drafts={draftStore}
                  onInsert={applyDraft}
                />
              ) : null}
            </ScrollView>
          ) : (
            <ChatStream
              key={chatId}
              colors={colors}
              chat={view}
              api={archive?.mode === "gone" ? null : host.api}
              agentId={chatId}
              sessionKey={composerDraftKey(host.key, bot.id, chatId)}
              compact={layout.compact}
              foldActivity={foldActivity}
              platform={layout.platform}
              typeVersion={typeVersion}
              onOpenChat={onOpenChat}
              onOpenBotChat={onOpenBotChat}
              voice={bot.voice}
              findOpen={findOpen}
              onCloseFind={() => setFindOpen(false)}
              onUseDraft={(text) => void applyDraft(text)}
              onQuote={(row) => {
                try {
                  void applyDraft(quoteMessage(row.text, row.kind));
                } catch (error) {
                  toast.error(errorText(error));
                }
              }}
              bookmarkedRows={saved.savedRows}
              onBookmark={
                saved.ready
                  ? (row, keep) =>
                      void saved.change(
                        {
                          botId: bot.id,
                          hostId: host.key,
                          chatId,
                          rowKey: row.key,
                          role: row.kind,
                          chatTitle: title.slice(0, 200),
                          messageAt: row.timestamp,
                          createdAt: new Date().toISOString(),
                        },
                        keep,
                      )
                  : undefined
              }
              revealBookmark={revealBookmark}
              onRevealComplete={() => {
                setHistoryOpen(true);
                setRevealBookmark(null);
              }}
              {...(host.isLocal ? { botId: bot.id } : {})}
            />
          )}
          {!useNativeChat && !readOnly && (
            <Composer
              colors={colors}
              bot={bot}
              host={host}
              agentId={chatId}
              agent={chat.agent}
              running={running}
              layout={layout}
              keyboardOpen={keyboardOpen}
              onStart={onStart}
              onOpenModelSettings={onOpenModelSettings}
            />
          )}
        </View>
        {sessionListPane && !layout.compact ? (
          <SessionListColumn
            colors={colors}
            width={sessionList.width}
            onResize={setSessionListWidth}
          >
            {sessionListPane}
          </SessionListColumn>
        ) : null}
        {sessionListPane && layout.compact ? (
          <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}>
            {sessionListPane}
          </View>
        ) : null}
      </View>
      {bookmarksOpen ? (
        <BookmarksSheet
          colors={colors}
          botName={bot.name}
          bookmarks={saved.bookmarks}
          onOpen={openBookmark}
          onRemove={(bookmark) => void saved.change(bookmark, false)}
          onClose={() => setBookmarksOpen(false)}
        />
      ) : null}
    </View>
  );
}

function DraftExamples({
  colors,
  bot,
  host,
  compact,
  drafts,
  onInsert,
}: {
  colors: Colors;
  bot: Bot;
  host: BotHost;
  compact: boolean;
  drafts: ReturnType<typeof useDraftStore>;
  onInsert(text: string): void;
}) {
  const tr = useT();
  const key = composerDraftKey(host.key, bot.id, null);
  if (useDraftCreationPending(drafts, key)) return null;
  const examples = [];
  if (host.isLocal) {
    examples.push({
      label: tr("Project update"),
      text: tr(
        "Summarize the last 24 hours of linked project activity by host and environment. Include manual changes, blockers and pending decisions.",
      ),
    });
    if (bot.fleetAdmin) {
      examples.push({
        label: tr("Fleet overview"),
        text: tr(
          "List the Paseo hosts, their connection status, project copies and responsible bots. Flag missing coverage without changing anything.",
        ),
      });
    } else if (bot.contactBots !== "off") {
      examples.push({
        label: tr("Operations check"),
        text: tr(
          "Check recent reports for host load and disk usage. Ask an available operations bot for a read-only check only if needed. Include collection times and flag missing data.",
        ),
      });
    }
  } else {
    examples.push({
      label: tr("Review a draft"),
      text: tr(
        "Review my draft for unclear claims and missing evidence. Suggest specific edits that preserve my intent.",
      ),
    });
  }
  examples.push({
    label: tr("Make a plan"),
    text: tr(
      "Help me define the goal, then propose prioritized steps and a way to verify each one. Wait for my confirmation before starting.",
    ),
  });
  return (
    <>
      <Text style={{ color: colors.foregroundMuted, fontSize: ui(12), marginTop: 8 }}>
        {tr("Add an example to your draft")}
      </Text>
      <View style={{ flexDirection: "row", justifyContent: "center", flexWrap: "wrap", gap: 8 }}>
        {examples.map(({ label, text }) => (
          <Pressable
            key={label}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={text}
            {...tooltip(text)}
            onPress={() => {
              if (!drafts.isCreationPending(key)) onInsert(text);
            }}
            style={({ pressed }) => ({
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.surface2 : colors.surface1,
              paddingHorizontal: 12,
              minHeight: compact ? 44 : 32,
              justifyContent: "center",
            })}
          >
            <Text style={{ color: colors.foreground, fontSize: ui(13) }}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

// ---------------------------------------------------------------- header

interface HeaderProps {
  colors: Colors;
  title: string;
  subtitle: string;
  /** Host label when the bot runs on another host (Paseo shows it as a badge in the subtitle). */
  hostBadge: string | null;
  compact: boolean;
  panelOpen: boolean;
  hostHeader?: boolean;
  onBack?(): void;
  onMenu(anchor: LayoutRectangle | null): void;
  onTogglePanel(): void;
  /** Opens or closes find in chat; absent while there's nothing to find. */
  onFind?: () => void;
  onCloseHistory?: () => void;
  onBookmarks(): void;
  /** 右侧会话列表是否展开。 */
  sessionListOpen: boolean;
  onToggleSessionList(): void;
}

// Paseo's workspace header (components/headers/screen-header.tsx, workspace-screen.tsx):
// 36 high on desktop with the title (weight 300) and project name inline; 56 on phones
// with the title (weight 400) over a 12pt subtitle row. Icon buttons are 26 (desktop) or
// 32 (phones) with 16pt glyphs; the back arrow is Paseo's BackHeader (ArrowLeft 20, 44pt box).
function Header({
  colors,
  title,
  subtitle,
  hostBadge,
  compact,
  panelOpen,
  onBack,
  onMenu,
  onTogglePanel,
  onFind,
  onCloseHistory,
  onBookmarks,
  sessionListOpen,
  onToggleSessionList,
  hostHeader,
}: HeaderProps) {
  const tr = useT();
  const tokens = nativeTokens(colors);
  const menuButton = useRef<View>(null);
  const openMenu = () => void measureAnchor(menuButton).then(onMenu);
  const separator = (
    <Text style={{ fontSize: ui(12), color: tokens.foregroundExtraMuted }}> · </Text>
  );
  return (
    <View
      style={{
        height: compact ? (hostHeader ? 44 : 56) : 36,
        flexDirection: "row",
        alignItems: "center",
        gap: compact ? 4 : 8,
        paddingHorizontal: compact ? (hostHeader ? 12 : 4) : 12,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        backgroundColor: colors.surface0,
      }}
    >
      {onBack && !hostHeader ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("Back to bots")}
          onPress={onBack}
          style={({ pressed }) => ({
            padding: compact ? 12 : 8,
            borderRadius: 8,
            backgroundColor: pressed ? tokens.interactionHighlight : "transparent",
          })}
        >
          <Icon name="ArrowLeft" size={20} color={colors.foregroundMuted} />
        </Pressable>
      ) : null}
      {compact ? (
        <View style={{ flexShrink: 1, gap: 2 }}>
          <Text
            numberOfLines={1}
            style={{ fontSize: ui(14), fontWeight: "400", color: colors.foreground }}
          >
            {title}
          </Text>
          {hostHeader ? null : (
            <Text numberOfLines={1} style={{ fontSize: ui(12), color: colors.foregroundMuted }}>
              {subtitle}
              {hostBadge ? separator : null}
              {hostBadge}
            </Text>
          )}
        </View>
      ) : (
        <>
          <Text
            numberOfLines={1}
            style={{ flexShrink: 1, fontSize: ui(14), fontWeight: "300", color: colors.foreground }}
          >
            {title}
          </Text>
          {subtitle !== title ? (
            <Text
              numberOfLines={1}
              style={{ flexShrink: 1, fontSize: ui(14), color: colors.foregroundMuted }}
            >
              {subtitle}
              {hostBadge ? ` · ${hostBadge}` : ""}
            </Text>
          ) : null}
        </>
      )}
      {compact ? null : (
        <View ref={menuButton} collapsable={false}>
          <HeaderButton
            colors={colors}
            compact={false}
            icon="Ellipsis"
            label={tr("Bot actions")}
            onPress={openMenu}
          />
        </View>
      )}
      <View style={{ flex: 1 }} />
      {compact ? (
        <View ref={menuButton} collapsable={false}>
          <HeaderButton
            colors={colors}
            compact
            icon="Ellipsis"
            label={tr("Bot actions")}
            onPress={openMenu}
          />
        </View>
      ) : null}
      <HeaderButton
        colors={colors}
        compact={compact}
        icon="MessagesSquare"
        label={tr("Chat list")}
        expanded={sessionListOpen}
        onPress={onToggleSessionList}
      />
      {onFind ? (
        <HeaderButton
          colors={colors}
          compact={compact}
          icon="Search"
          label={tr("Find in chat")}
          onPress={onFind}
        />
      ) : null}
      {onCloseHistory ? (
        <HeaderButton
          colors={colors}
          compact={compact}
          icon="MessageCircle"
          label={tr("Back to conversation")}
          onPress={onCloseHistory}
        />
      ) : null}
      <HeaderButton
        colors={colors}
        compact={compact}
        icon="Bookmark"
        label={tr("Saved messages")}
        onPress={onBookmarks}
      />
      {/* On desktop the open panel owns its close button, so the toggle hides (workspace-explorer-toggle.tsx). */}
      {compact || !panelOpen ? (
        <HeaderButton
          colors={colors}
          compact={compact}
          icon="PanelRight"
          label={tr("Show bot settings")}
          expanded={panelOpen}
          onPress={onTogglePanel}
        />
      ) : null}
    </View>
  );
}
