import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  usePaseo,
  useRpc,
  useWorkspaceLayout,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import type { PaseoAgent } from "../platform/paseo/types";
import { ActivityIndicator, FlatList, Pressable, Text, View, type ViewToken } from "react-native";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { isWorkingPhase as busyPhase, listTitles } from "../../shared/session-title/contracts";
import { tr, useLocale } from "../platform/i18n";
import { Field, Label, Surface } from "../ui/primitives";
import {
  canHover,
  focusedAgentId,
  formatSessionTime,
  readWorkspaceSessions,
  sessionActionError,
  sessionTime,
} from "./sessions";
import { startVisibleInterval } from "../platform/web/visibility";
import { useSessionUndoDock } from "./undo-dock";
import { sortPinnedFirst, useSessionPins } from "./pins";
import { SessionRow, type NamingStatus, type SessionRowContext } from "./row";
import {
  dismissSessionArchiveUndo,
  runSessionArchiveUndo,
  useSessionArchiveUndo,
} from "./archive-undo";

type Filter = "all" | "active" | "archived";
export function SessionTitlePanel(props: PluginWorkspacePanelProps) {
  const locale = useLocale();
  const paseo = usePaseo();
  const cache = useQueryClient();
  const listStatus = useRpc(listTitles);
  const statusKey = ["toolkit", "session-naming-status", props.host.id, props.workspaceId];
  const status = useQuery({
    queryKey: statusKey,
    queryFn: async (): Promise<NamingStatus[]> => listStatus({ workspaceId: props.workspaceId }),
    refetchInterval: (query) =>
      query.state.data?.some((entry) => busyPhase(entry.phase)) ? 2500 : 15000,
    refetchIntervalInBackground: false,
  });
  const [now, setNow] = useState(Date.now);
  useEffect(() => startVisibleInterval(() => setNow(Date.now()), 30000), []);
  const archiveUndo = useSessionArchiveUndo();
  const undo =
    archiveUndo.undo &&
    archiveUndo.undo.hostId === props.host.id &&
    archiveUndo.undo.workspaceId === props.workspaceId
      ? archiveUndo.undo
      : null;
  const refreshAfterUndo = () => {
    void query.refetch();
    void status.refetch();
    void cache.invalidateQueries({
      queryKey: ["toolkit", "session-turns", props.host.id, props.workspaceId],
    });
  };
  const query = useQuery({
    queryKey: ["toolkit", "workspace-sessions", props.host.id, props.workspaceId],
    queryFn: ({ signal }) => readWorkspaceSessions(paseo, props.workspaceId, signal),
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
  });
  useSessionUndoDock(() => {
    void query.refetch();
  });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  // 高亮跟随工作区当前选中的会话标签，同一时间最多一个条目处于高亮状态。
  const current = useWorkspaceLayout(props.workspaceId, focusedAgentId);
  const [visible, setVisible] = useState<Set<string>>(new Set());
  const viewable = useRef(({ viewableItems }: { viewableItems: ViewToken<PaseoAgent>[] }) =>
    setVisible(new Set(viewableItems.map(({ item }) => item.id))),
  ).current;
  const statusById = useMemo(
    () => new Map((status.data ?? []).map((entry) => [entry.agentId, entry])),
    [status.data],
  );
  const pins = useSessionPins();
  const pinned = useMemo(() => new Set(pins.pins), [pins.pins]);
  // 与左侧项目列表一致：可悬停的设备只在悬停 / 聚焦时显示行内操作，触屏与原生端常驻显示。
  const hoverable = useMemo(() => canHover(props.layout.platform), [props.layout.platform]);
  const sessions = sortPinnedFirst(
    (query.data ?? []).filter(
      (agent) =>
        (filter === "all" || Boolean(agent.archivedAt) === (filter === "archived")) &&
        `${agent.title ?? ""} ${agent.id}`
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase()),
    ),
    pins.pins,
  );
  const open = (agentId: string) =>
    props.navigation?.openAgent({ agentId, serverId: props.host.id });
  const rowContext: SessionRowContext = {
    theme: props.theme,
    hostId: props.host.id,
    workspaceId: props.workspaceId,
    canOpen: Boolean(props.navigation),
    onChanged: () => {
      void cache.invalidateQueries({
        queryKey: ["toolkit", "workspace-sessions", props.host.id, props.workspaceId],
      });
      void cache.invalidateQueries({
        queryKey: ["toolkit", "session-naming-status", props.host.id, props.workspaceId],
      });
    },
  };
  return (
    <View style={{ flex: 1, backgroundColor: props.theme.colors.surface0 }}>
      <Surface theme={props.theme} compact={props.layout.compact}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              color: props.theme.colors.foreground,
              fontSize: 14,
              fontWeight: "500",
              flexShrink: 1,
            }}
          >
            {tr("会话列表（{0}）", { "0": sessions.length })}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginLeft: "auto" }}>
            {(
              [
                ["all", "全部"],
                ["active", "进行中"],
                ["archived", "已归档"],
                ["refresh", "刷新"],
              ] as const
            ).map(([value, label]) => (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === value }}
                onPress={() => {
                  if (value !== "refresh") {
                    setFilter(value);
                    return;
                  }
                  void query.refetch();
                  void status.refetch();
                  void cache.invalidateQueries({
                    queryKey: ["toolkit", "session-turns", props.host.id, props.workspaceId],
                  });
                }}
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 7,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor:
                    filter === value ? props.theme.colors.accent : props.theme.colors.border,
                  backgroundColor: filter === value ? props.theme.colors.surface2 : "transparent",
                }}
              >
                <Text
                  style={{
                    color:
                      filter === value
                        ? props.theme.colors.accent
                        : props.theme.colors.foregroundMuted,
                    fontSize: 12,
                  }}
                >
                  {tr(label)}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
        {undo ? (
          <View
            testID="toolkit-session-archive-undo"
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
              borderColor: props.theme.colors.accent,
              backgroundColor: props.theme.colors.surface2,
            }}
          >
            <Icon name="Archive" size={14} color={props.theme.colors.foregroundMuted} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{ color: props.theme.colors.foreground, fontSize: 13 }}
              >
                {tr("已归档「{0}」", { "0": undo.title?.trim() || tr("未命名会话") })}
              </Text>
              {undo.error ? (
                <Text
                  numberOfLines={2}
                  style={{ color: props.theme.colors.statusDanger, fontSize: 12 }}
                >
                  {tr("撤销归档失败：{0}", { "0": undo.error })}
                </Text>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("撤销归档")}
              disabled={undo.pending}
              onPress={() => {
                void runSessionArchiveUndo((error) =>
                  sessionActionError(error instanceof Error ? error.message : String(error)),
                ).then((restored) => {
                  if (restored) refreshAfterUndo();
                });
              }}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 6,
                backgroundColor: pressed ? props.theme.colors.surface1 : "transparent",
                opacity: undo.pending ? 0.6 : 1,
              })}
            >
              {undo.pending ? (
                <ActivityIndicator size="small" color={props.theme.colors.accent} />
              ) : null}
              <Text
                style={{
                  color: props.theme.colors.accent,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                {tr(undo.pending ? "正在撤销归档…" : "撤销归档")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("关闭")}
              disabled={undo.pending}
              onPress={dismissSessionArchiveUndo}
              style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}
            >
              <Icon name="X" size={13} color={props.theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        ) : null}
        <Field value={search} onChangeText={setSearch} placeholder={tr("搜索会话")} />
        {query.isError ? <Label error>{tr("会话列表读取失败，请刷新重试。")}</Label> : null}
        {status.isError ? <Label error>{tr("命名状态读取失败，请刷新重试。")}</Label> : null}
        {pins.failed ? <Label error>{tr("置顶设置保存失败，请刷新后重试。")}</Label> : null}
        {!props.navigation ? (
          <Label error>{tr("当前客户端不支持会话导航，请更新 Paseo。")}</Label>
        ) : null}
      </Surface>
      <View
        testID="toolkit-session-list-undo-dock"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ height: 0 }}
      />
      <FlatList
        data={sessions}
        keyExtractor={(agent) => agent.id}
        initialNumToRender={12}
        maxToRenderPerBatch={6}
        windowSize={5}
        onViewableItemsChanged={viewable}
        contentContainerStyle={{
          paddingHorizontal: props.layout.compact ? 10 : 16,
          paddingBottom: 16,
        }}
        ListEmptyComponent={
          <Text style={{ color: props.theme.colors.foregroundMuted, padding: 12 }}>
            {tr(query.isPending ? "正在读取会话列表…" : "暂无匹配会话")}
          </Text>
        }
        renderItem={({ item, index }) => (
          <SessionRow
            key={`${props.host.id}:${props.workspaceId}:${item.id}`}
            agent={item}
            index={index}
            context={rowContext}
            time={formatSessionTime(sessionTime(item), now, locale)}
            status={statusById.get(item.id)}
            started={(job) => {
              cache.setQueryData<NamingStatus[]>(statusKey, (old = []) => [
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
              void status.refetch();
            }}
            current={current === item.id}
            visible={visible.has(item.id) || (!visible.size && index < 12)}
            open={() => open(item.id)}
            hoverable={hoverable}
            pinned={pinned.has(item.id)}
            pinDisabled={!pins.ready || pins.busy}
            setPinned={(value) => void pins.setPinned(item.id, value)}
          />
        )}
      />
    </View>
  );
}
