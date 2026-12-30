import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View, type ViewToken } from "react-native";
import { isWorkingPhase as busyPhase, listTitles } from "../../../shared/session-title/contracts";
import { displayTitle } from "../../../shared/bots/chat";
import { useLocale } from "../../platform/i18n";
import { Field, Label, Surface } from "../../ui/primitives";
import { canHover, formatSessionTime, sessionTime } from "../../session-title/sessions";
import { sortPinnedFirst, useSessionPins } from "../../session-title/pins";
import { SessionRow, type NamingStatus, type SessionRowContext } from "../../session-title/row";
import { startVisibleInterval } from "../../platform/web/visibility";
import { botSessionListQuery, useStoredChatLister, type BotHost } from "../data";
import { errorText } from "../../ui/native";
import type { PaseoAgent } from "../../platform/paseo/types";
import type { SessionChat } from "../chat-directory";
import { useT } from "../i18n";
import { ResizeHandle } from "../ui/Columns";
import { dismissArchiveUndo, runArchiveUndo, useSessionList } from "./session-list-store";

type Colors = PluginTheme["colors"];
type Filter = "all" | "active" | "archived";

export interface SessionListProps {
  theme: PluginTheme;
  botId: string;
  host: BotHost;
  /** 当前打开的会话，对应行高亮。 */
  chatId: string | null;
  compact: boolean;
  platform: "ios" | "android" | "web";
  onOpenChat(chatId: string): void;
  onClose(): void;
}

/**
 * 机器人对话页右侧的「会话列表」：展示该机器人的全部会话（进行中与已归档）。
 * 筛选、搜索与会话行复用工作区「会话列表」（生成标题、置顶、复制标题、重新命名、永久删除）；
 * 刚归档的会话在顶部提供几秒「撤销归档」。
 */
export function SessionList({
  theme,
  botId,
  host,
  chatId,
  compact,
  platform,
  onOpenChat,
  onClose,
}: SessionListProps) {
  const tr = useT();
  const locale = useLocale();
  const { colors } = theme;
  const cache = useQueryClient();
  const readStored = useStoredChatLister();
  const query = useQuery(botSessionListQuery(host, botId, readStored));
  const chats = query.data ?? [];
  const [now, setNow] = useState(Date.now);
  useEffect(() => startVisibleInterval(() => setNow(Date.now()), 30000), []);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const store = useSessionList();
  const undo =
    store.undo && store.undo.botId === botId && store.undo.hostKey === host.key ? store.undo : null;

  // 插件 RPC 只发往本机 Host；其他 Host 上的机器人不提供命名状态与标题操作。
  const rpc = host.isLocal;
  const listStatus = useRpc(listTitles);
  const workspaceIds = useMemo(
    () => [...new Set(chats.flatMap((chat) => (chat.workspaceId ? [chat.workspaceId] : [])))],
    [chats],
  );
  const statusKey = (workspaceId: string) => [
    "toolkit",
    "session-naming-status",
    host.key,
    workspaceId,
  ];
  const statuses = useQueries({
    queries: workspaceIds.map((workspaceId) => ({
      queryKey: statusKey(workspaceId),
      queryFn: async (): Promise<NamingStatus[]> => listStatus({ workspaceId }),
      enabled: rpc,
      refetchInterval: (current: { state: { data?: NamingStatus[] } }) =>
        current.state.data?.some((entry) => busyPhase(entry.phase)) ? 1000 : 15000,
      refetchIntervalInBackground: false,
    })),
  });
  const statusById = new Map(
    statuses.flatMap((result) => result.data ?? []).map((entry) => [entry.agentId, entry]),
  );
  const statusFailed = statuses.some((result) => result.isError);

  const pins = useSessionPins();
  const pinned = useMemo(() => new Set(pins.pins), [pins.pins]);
  const hoverable = useMemo(() => canHover(platform), [platform]);
  const [visible, setVisible] = useState<Set<string>>(new Set());
  const viewable = useRef(({ viewableItems }: { viewableItems: ViewToken<PaseoAgent>[] }) =>
    setVisible(new Set(viewableItems.map(({ item }) => item.id))),
  ).current;

  const needle = search.trim().toLocaleLowerCase();
  const sessions = sortPinnedFirst(
    chats.filter(
      (chat) =>
        (filter === "all" ||
          (Boolean(chat.archivedAt) || Boolean((chat as SessionChat).archivePresence)) ===
            (filter === "archived")) &&
        `${chat.title ?? ""} ${chat.id}`.toLocaleLowerCase().includes(needle),
    ),
    pins.pins,
  );

  const refreshStatuses = () => {
    for (const workspaceId of workspaceIds)
      void cache.invalidateQueries({ queryKey: statusKey(workspaceId) });
  };
  const refresh = () => {
    void query.refetch();
    refreshStatuses();
    void cache.invalidateQueries({ queryKey: ["toolkit", "session-turns", host.key] });
  };
  const changed = () => {
    // 同时刷新左侧会话目录，标题变化在两处保持一致。
    void cache.invalidateQueries({ queryKey: ["paseo-bots", "chats", host.key, botId] });
    refreshStatuses();
  };
  const filters = [
    ["all", tr("All")],
    ["active", tr("In progress")],
    ["archived", tr("Archived")],
  ] as const;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <Surface theme={theme} compact={compact}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Text
            numberOfLines={1}
            style={{ color: colors.foreground, fontSize: 14, fontWeight: "500", flexShrink: 1 }}
          >
            {tr("Chat list ({{count}})", { count: sessions.length })}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginLeft: "auto" }}>
            {filters.map(([value, label]) => (
              <FilterButton
                key={value}
                colors={colors}
                label={label}
                selected={filter === value}
                onPress={() => setFilter(value)}
              />
            ))}
            <FilterButton colors={colors} label={tr("Refresh")} onPress={refresh} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("Close")}
              onPress={onClose}
              style={({ pressed }) => ({
                width: 28,
                height: 28,
                borderRadius: 6,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: pressed ? colors.surface2 : "transparent",
              })}
            >
              <Icon name="X" size={15} color={colors.foregroundMuted} />
            </Pressable>
          </View>
        </View>
        {undo ? (
          <View
            testID="toolkit-bot-session-undo"
            accessibilityLiveRegion="polite"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingLeft: 12,
              paddingRight: 6,
              paddingVertical: 6,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.accent,
              backgroundColor: colors.surface2,
            }}
          >
            <Icon name="Archive" size={14} color={colors.foregroundMuted} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13 }}>
                {tr("Archived “{{title}}”", { title: displayTitle(undo.title) })}
              </Text>
              {undo.error ? (
                <Text numberOfLines={2} style={{ color: colors.statusDanger, fontSize: 12 }}>
                  {tr("Couldn't unarchive: {{error}}", { error: undo.error })}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={undo.pending}
              onPress={() => void runArchiveUndo(errorText)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: pressed ? colors.surface1 : "transparent",
                opacity: undo.pending ? 0.6 : 1,
              })}
            >
              {undo.pending ? <ActivityIndicator size="small" color={colors.accent} /> : null}
              <Text style={{ color: colors.accent, fontSize: 13, fontWeight: "600" }}>
                {undo.pending ? tr("Unarchiving...") : tr("Undo archive")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("Close")}
              disabled={undo.pending}
              onPress={dismissArchiveUndo}
              style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="X" size={13} color={colors.foregroundMuted} />
            </Pressable>
          </View>
        ) : null}
        <Field value={search} onChangeText={setSearch} placeholder={tr("Search chats")} />
        {!host.api ? <Label error>{tr("Host is not connected")}</Label> : null}
        {query.isError ? (
          <Label error>{tr("Couldn't load chats. Refresh to try again.")}</Label>
        ) : null}
        {statusFailed ? (
          <Label error>{tr("Couldn't load naming status. Refresh to try again.")}</Label>
        ) : null}
        {pins.failed ? (
          <Label error>{tr("Couldn't save pins. Refresh and try again.")}</Label>
        ) : null}
        {!rpc ? (
          <Label muted>
            {tr("This bot runs on another host. Title tools work only for bots on this host.")}
          </Label>
        ) : null}
      </Surface>
      <FlatList
        data={sessions}
        keyExtractor={(agent) => agent.id}
        initialNumToRender={12}
        maxToRenderPerBatch={6}
        windowSize={5}
        onViewableItemsChanged={viewable}
        contentContainerStyle={{ paddingHorizontal: compact ? 10 : 16, paddingBottom: 16 }}
        ListEmptyComponent={
          <Text style={{ color: colors.foregroundMuted, padding: 12 }}>
            {query.isPending && host.api
              ? tr("Loading chats…")
              : needle || filter !== "all"
                ? tr("No matching chats")
                : tr("No chats yet")}
          </Text>
        }
        renderItem={({ item, index }) => {
          const workspaceId = item.workspaceId ?? null;
          // 账本里、Paseo 列表已不再返回的会话只读：只保留置顶、打开与复制标题。
          const presence = (item as SessionChat).archivePresence;
          const context: SessionRowContext = {
            theme,
            hostId: host.key,
            workspaceId,
            canOpen: true,
            rpc: rpc && !presence,
            onChanged: changed,
            ...(presence
              ? { statusLabel: presence === "gone" ? tr("Local copy") : tr("Detached") }
              : {}),
          };
          return (
            <SessionRow
              key={`${host.key}:${item.id}`}
              agent={item}
              index={index}
              context={context}
              time={formatSessionTime(sessionTime(item), now, locale)}
              status={statusById.get(item.id)}
              started={(job) => {
                if (workspaceId)
                  cache.setQueryData<NamingStatus[]>(statusKey(workspaceId), (old = []) => [
                    ...old.filter((entry) => entry.agentId !== item.id),
                    {
                      agentId: item.id,
                      at: job.at ?? new Date().toISOString(),
                      phase: job.phase,
                      jobId: job.id,
                      feedback: job.feedback,
                      source: job.source,
                    },
                  ]);
                refreshStatuses();
              }}
              current={chatId === item.id}
              visible={visible.has(item.id) || (!visible.size && index < 12)}
              open={() => onOpenChat(item.id)}
              hoverable={hoverable}
              pinned={pinned.has(item.id)}
              pinDisabled={!pins.ready || pins.busy}
              setPinned={(value) => void pins.setPinned(item.id, value)}
            />
          );
        }}
      />
    </View>
  );
}

/** 与工作区「会话列表」顶部的筛选 / 刷新按钮同款。 */
function FilterButton({
  colors,
  label,
  selected,
  onPress,
}: {
  colors: Colors;
  label: string;
  selected?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={{
        paddingHorizontal: 7,
        paddingVertical: 7,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.border,
        backgroundColor: selected ? colors.surface2 : "transparent",
      }}
    >
      <Text style={{ color: selected ? colors.accent : colors.foregroundMuted, fontSize: 12 }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** 桌面端右侧栏：左边框 + 可拖动宽度，与 Bot 设置面板一致。 */
export function SessionListColumn({
  colors,
  width,
  onResize,
  children,
}: {
  colors: Colors;
  width: number;
  onResize(width: number): void;
  children: ReactNode;
}) {
  return (
    <View
      style={{
        width,
        flexShrink: 0,
        borderLeftWidth: 1,
        borderLeftColor: colors.border,
        backgroundColor: colors.surface0,
      }}
    >
      {children}
      <ResizeHandle side="left" width={width} onResize={onResize} onCommit={onResize} />
    </View>
  );
}
