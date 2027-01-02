import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import type { Bot } from "../../shared/bots/bot";
import { PENDING_KINDS, type PendingItem, type PendingKind } from "../../shared/bots/pending";
import { pendingListRpc } from "../../shared/bots/rpc/pending";
import { CONTENT_MAX_WIDTH, errorText, nativeTokens, useHover } from "../ui/native";
import { translate, useI18n, useT } from "./i18n";
import { formatRelativeTime } from "./i18n/format";
import { ui } from "../ui/typography";
import { tooltip } from "../ui/tooltip";
import { ControlPlaneView } from "./ControlPlaneView";
import { WorkItems, type WorkNavigation } from "./WorkItems";

type Colors = PluginTheme["colors"];

const KIND_LABELS: Record<PendingKind, string> = {
  permission: "Permission",
  proposal: "Proposal",
  interaction: "Question",
  task: "Tasks needing attention",
  gate: "Decision gates",
};

/** 行图标；Kind 的枚举顺序与分组顺序一致。 */
const KIND_ICONS: Record<
  PendingKind,
  "Shield" | "FileText" | "MessageCircle" | "ListChecks" | "MessageSquare"
> = {
  permission: "Shield",
  proposal: "FileText",
  interaction: "MessageCircle",
  task: "ListChecks",
  gate: "MessageSquare",
};

/** 任务状态文案；未知状态直接显示原值，避免静默吞掉新状态。 */
const TASK_STATUS_LABELS: Record<string, string> = {
  failed: "Failed",
  blocked: "Blocked",
  "waiting-gate": "Waiting for decision",
};

/** 覆盖字段与 Kind 一一对应；coverage 缺少哪类就提示哪类。 */
const COVERAGE_KEYS: Record<
  PendingKind,
  "permissions" | "proposals" | "interactions" | "tasks" | "gates"
> = {
  permission: "permissions",
  proposal: "proposals",
  interaction: "interactions",
  task: "tasks",
  gate: "gates",
};

/** 行内次要文案：任务显示状态，Gate 显示所属任务目标，其余显示类型。 */
function itemMeta(item: PendingItem, botName: string, locale: string): string {
  if (item.kind === "task") {
    const status = item.status
      ? translate(locale, TASK_STATUS_LABELS[item.status] ?? item.status)
      : null;
    return [botName, status, formatRelativeTime(item.createdAt, locale)]
      .filter(Boolean)
      .join(" · ");
  }
  if (item.kind === "gate") {
    // 控制面策略门禁在服务端 detail 里带有英文审批引导，按界面语言本地化。
    const detail = item.detail?.replace(
      "Approve in Control Plane",
      translate(locale, "Approve in Control Plane"),
    );
    return [botName, detail, formatRelativeTime(item.createdAt, locale)]
      .filter(Boolean)
      .join(" · ");
  }
  return [
    botName,
    translate(locale, KIND_LABELS[item.kind]),
    formatRelativeTime(item.createdAt, locale),
  ]
    .filter(Boolean)
    .join(" · ");
}

function itemMetaColor(item: PendingItem, colors: Colors): string {
  if (item.kind !== "task") return colors.foregroundMuted;
  if (item.status === "failed") return colors.statusDanger;
  if (item.status === "blocked") return colors.statusWarning;
  return colors.foregroundMuted;
}

// 只读列表：点击一行回到原聊天，由原卡片完成决定；这里不提供任何决策按钮。
export function PendingScreen({
  colors,
  bots,
  compact,
  hostHeader = false,
  bottomInset,
  hostId,
  visible = true,
  onBack,
  onOpen,
  onOpenRemote,
  onOpenProjects,
}: WorkNavigation & {
  colors: Colors;
  bots: readonly Bot[];
  compact: boolean;
  hostHeader?: boolean;
  /** The home indicator on phones. */
  bottomInset: number;
  hostId?: string;
  visible?: boolean;
  onBack?: () => void;
}) {
  const tokens = nativeTokens(colors);
  const tr = useT();
  const { locale } = useI18n();
  const load = useRpc(pendingListRpc);
  const [tab, setTab] = useState<"inbox" | "work" | "control-plane">("inbox");
  const showWork = tab === "work";
  const showControlPlane = tab === "control-plane";
  const query = useQuery({
    queryKey: ["paseo-bots", "pending", hostId, showWork],
    enabled: visible && !showControlPlane,
    queryFn: () => load(showWork ? { includeWork: true } : {}),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const data = query.data;
  const botName = (botId: string) => bots.find((bot) => bot.id === botId)?.name ?? botId;
  const lastUpdated = query.dataUpdatedAt
    ? new Date(query.dataUpdatedAt).toLocaleTimeString()
    : null;
  const missing = data ? PENDING_KINDS.filter((kind) => !data.coverage[COVERAGE_KEYS[kind]]) : [];
  const count = (() => {
    if (showControlPlane || !data) return undefined;
    return showWork ? data.work?.items.length : data.items.length;
  })();
  const incomplete = missing.map((kind) => translate(locale, KIND_LABELS[kind]));
  if (showWork && data && !data.work?.dispatchesOk) incomplete.push(tr("Remote agents"));
  if (showWork && data && !data.coverage.permissions) incomplete.push(tr("Bot handoffs"));
  const nothingPending = !showWork && !showControlPlane && count === 0 && incomplete.length === 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <View
        style={{
          height: compact ? 56 : 48,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: compact ? 4 : 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
        }}
      >
        {onBack && !hostHeader ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("Back")}
            {...tooltip(tr("Back"), "bottom")}
            onPress={onBack}
            style={({ pressed }) => ({
              padding: 12,
              borderRadius: 8,
              backgroundColor: pressed ? tokens.interactionHighlight : "transparent",
            })}
          >
            <Icon name="ArrowLeft" size={20} color={colors.foregroundMuted} />
          </Pressable>
        ) : null}
        {(
          [
            ["inbox", tr("Inbox")],
            ["work", tr("Work items")],
            ["control-plane", tr("Control plane")],
          ] as const
        ).map(([key, label]) => {
          const selected = tab === key;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setTab(key)}
              style={{
                justifyContent: "center",
                alignSelf: "stretch",
                paddingHorizontal: 8,
                borderBottomWidth: 2,
                borderBottomColor: selected ? colors.accent : "transparent",
              }}
            >
              <Text
                style={{
                  fontSize: ui(14),
                  fontWeight: selected ? "500" : "400",
                  color: selected ? colors.foreground : colors.foregroundMuted,
                }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
        <View style={{ flex: 1 }} />
        {data && count !== undefined ? (
          <Text
            numberOfLines={1}
            style={{ flexShrink: 1, fontSize: ui(12), color: colors.foregroundMuted }}
          >
            {count} {translate(locale, count === 1 ? "item" : "items")}
            {compact
              ? null
              : " · " +
                tr("updated {{when}}", { when: formatRelativeTime(data.generatedAt, locale) })}
          </Text>
        ) : null}
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          padding: compact ? 16 : 24,
          paddingBottom: (compact ? 16 : 24) + bottomInset,
          alignItems: "center",
        }}
      >
        <View style={{ width: "100%", maxWidth: CONTENT_MAX_WIDTH, gap: 16 }}>
          {showControlPlane ? (
            <ControlPlaneView
              colors={colors}
              bots={bots}
              compact={compact}
              hostId={hostId}
              visible={visible}
              onOpen={onOpen}
            />
          ) : null}

          {!showControlPlane &&
          (query.isError || incomplete.length > 0 || (data?.remoteSkipped ?? 0) > 0) ? (
            <View
              style={{ padding: 12, borderRadius: 10, backgroundColor: colors.surface1, gap: 4 }}
            >
              {query.isError ? (
                <Text style={{ fontSize: ui(12), color: colors.statusDanger }}>
                  {tr("Couldn't refresh: {{error}}", { error: errorText(query.error) })}
                  {lastUpdated
                    ? ` ${tr("Showing the last data from {{time}}.", { time: lastUpdated })}`
                    : ""}
                </Text>
              ) : null}
              {incomplete.length > 0 ? (
                <Text style={{ fontSize: ui(12), color: colors.statusWarning }}>
                  {tr("These sources couldn't be read: {{kinds}}. The list is incomplete.", {
                    kinds: incomplete.join(", "),
                  })}
                </Text>
              ) : null}
              {(data?.remoteSkipped ?? 0) > 0 ? (
                <Text style={{ fontSize: ui(12), color: colors.foregroundMuted }}>
                  {showWork
                    ? tr("Only bots running on this host and their dispatches are included.")
                    : data!.remoteSkipped === 1
                      ? tr(
                          "{{count}} bot runs on another host, so its permissions aren't included here.",
                          { count: data!.remoteSkipped },
                        )
                      : tr(
                          "{{count}} bots run on another host, so its permissions aren't included here.",
                          { count: data!.remoteSkipped },
                        )}
                </Text>
              ) : null}
            </View>
          ) : null}

          {!showControlPlane && !data && query.isLoading ? (
            <View style={{ padding: 24, alignItems: "center" }}>
              <ActivityIndicator
                color={colors.foregroundMuted}
                accessibilityLabel={tr("Loading pending work")}
              />
            </View>
          ) : nothingPending ? (
            <View
              style={{
                padding: 24,
                borderRadius: 12,
                backgroundColor: colors.surface1,
                alignItems: "center",
                gap: 8,
              }}
            >
              <Text style={{ fontSize: ui(14), color: colors.foreground }}>
                {tr("Nothing needs you right now")}
              </Text>
              <Text
                style={{
                  fontSize: ui(14),
                  color: colors.foregroundMuted,
                  textAlign: "center",
                  maxWidth: 420,
                }}
              >
                {tr(
                  "Permissions, proposals, questions, tasks and decision gates from your bots will appear here while they wait.",
                )}
              </Text>
            </View>
          ) : null}

          {showWork && data?.work ? (
            <WorkItems
              colors={colors}
              bots={bots}
              compact={compact}
              hostId={hostId}
              items={data.work.items}
              complete={!query.isError && incomplete.length === 0}
              onOpen={onOpen}
              onOpenRemote={onOpenRemote}
              onOpenProjects={onOpenProjects}
            />
          ) : null}
          {!showWork &&
            !showControlPlane &&
            PENDING_KINDS.map((kind) => {
              const items = (data?.items ?? []).filter((item) => item.kind === kind);
              if (items.length === 0) return null;
              return (
                <View key={kind} style={{ gap: 8 }}>
                  <Text
                    style={{ fontSize: ui(12), fontWeight: "500", color: colors.foregroundMuted }}
                  >
                    {translate(locale, KIND_LABELS[kind])}
                  </Text>
                  <View
                    style={{
                      borderRadius: 12,
                      overflow: "hidden",
                      borderWidth: 1,
                      borderColor: colors.border,
                    }}
                  >
                    {items.map((item, index) => (
                      <PendingRow
                        key={`${item.botId}:${item.agentId}:${item.kind}:${item.requestId}`}
                        colors={colors}
                        item={item}
                        botName={botName(item.botId)}
                        locale={locale}
                        divider={index > 0}
                        onPress={() => {
                          // 控制面策略门禁在原聊天里没有可操作卡片，直接切到「控制面」页签审批。
                          if (item.action === "control-plane") {
                            setTab("control-plane");
                            return;
                          }
                          onOpen(item);
                        }}
                      />
                    ))}
                  </View>
                </View>
              );
            })}
        </View>
      </ScrollView>
    </View>
  );
}

function PendingRow({
  colors,
  item,
  botName,
  locale,
  divider,
  onPress,
}: {
  colors: Colors;
  item: PendingItem;
  botName: string;
  locale: string;
  divider: boolean;
  onPress(): void;
}) {
  const { hovered, hoverProps } = useHover();
  const meta = itemMeta(item, botName, locale);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${meta}`}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => ({
        minHeight: 56,
        paddingVertical: 10,
        paddingHorizontal: 12,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        backgroundColor: pressed ? colors.surface2 : hovered ? colors.surface1 : colors.surface0,
        borderTopWidth: divider ? 1 : 0,
        borderTopColor: colors.border,
      })}
    >
      <View
        style={{
          width: 28,
          height: 28,
          borderRadius: 8,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.surface1,
        }}
      >
        <Icon name={KIND_ICONS[item.kind]} size={16} color={colors.foregroundMuted} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ fontSize: ui(14), color: colors.foreground }}>
          {item.title}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: ui(12), color: itemMetaColor(item, colors) }}>
          {meta}
        </Text>
      </View>
      <Icon name="ChevronRight" size={16} color={colors.foregroundMuted} />
    </Pressable>
  );
}
