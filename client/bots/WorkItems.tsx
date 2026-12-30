import type { PluginTheme } from "@getpaseo/plugin";
import { useHosts, useRpc } from "@getpaseo/plugin/client";
import { SettingsSelect } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { isBotLocal, type Bot } from "../../shared/bots/bot";
import { foldText, redactSecrets } from "../../shared/bots/activity";
import { taskGetRpc } from "../../shared/bots/rpc/tasks";
import { WORK_GROUPS, workGroup, type WorkItem } from "../../shared/bots/work-items";
import { translate, useI18n, useT } from "./i18n";
import { formatRelativeTime } from "./i18n/format";
import { Button, SearchField, StatusBadge } from "./panel/controls";
import { ui } from "../ui/typography";

type Colors = PluginTheme["colors"];

export interface WorkNavigation {
  onOpen(chat: { botId: string; agentId: string }): void;
  onOpenRemote?(target: { serverId: string; agentId: string }): void;
  onOpenProjects?(bot: Bot): void;
}

const STATES: Record<WorkItem["state"], string> = {
  pending: "Pending",
  unknown: "Unconfirmed",
  dispatched: "Dispatched",
  running: "Running",
  needs_input: "Needs input",
  done: "Finished",
  failed: "Failed",
  host_offline: "Host offline",
  interrupted: "Interrupted",
  stopped: "Stopped",
  lost: "Agent not found",
  attention: "Unread result",
  ready: "Ready to dispatch",
  "waiting-gate": "Waiting for decision",
  completed: "Awaiting acceptance",
  accepted: "Accepted",
  blocked: "Blocked",
  cancelled: "Cancelled",
};

const PAGE_SIZE = 30;

export function WorkItems({
  colors,
  bots,
  items,
  complete,
  compact,
  hostId,
  onOpen,
  onOpenRemote,
  onOpenProjects,
}: WorkNavigation & {
  colors: Colors;
  bots: readonly Bot[];
  items: WorkItem[];
  complete: boolean;
  compact: boolean;
  hostId?: string;
}) {
  const tr = useT();
  const { locale } = useI18n();
  const hosts = useHosts();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const [group, setGroup] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState<string | null>(null);
  const local = bots.filter(isBotLocal);
  const names = new Map(
    local.map((bot) => [
      bot.id,
      local.some((other) => other.id !== bot.id && other.name === bot.name)
        ? bot.name + " · " + bot.id
        : bot.name,
    ]),
  );
  const label = (id: string) => names.get(id) || id;
  const activeBot = names.has(selected) ? selected : "";
  const groups = {
    action: tr("Needs attention"),
    active: tr("In progress"),
    review: tr("Ready to review"),
    finished: tr("Closed"),
  };
  const reachable = (remote: NonNullable<WorkItem["remote"]>) =>
    remote.serverId === hostId ||
    hosts.some((host) => host.serverId === remote.serverId && host.status === "online");
  const approval = (item: WorkItem) =>
    complete && item.state === "needs_input" && item.remote && reachable(item.remote)
      ? item.remote.requestId
      : null;
  const stateLabel = (item: WorkItem) =>
    item.remote && item.state === "needs_input"
      ? approval(item)
        ? tr("Awaiting approval")
        : tr("Unconfirmed")
      : translate(locale, STATES[item.state]);
  const kinds = { handoff: tr("Bot handoff"), task: tr("Task"), dispatch: tr("Remote agent") };
  const words = query.toLowerCase().match(/\S+/g) ?? [];
  const matches = items.filter((item) => {
    if (activeBot && item.botId !== activeBot && item.origin?.botId !== activeBot) return false;
    if (!words.length) return true;
    const remote = item.remote;
    const text = [
      item.title,
      item.detail,
      item.id,
      item.botId,
      label(item.botId),
      item.agentId,
      item.origin?.botId,
      item.origin && label(item.origin.botId),
      item.origin?.agentId,
      kinds[item.kind],
      stateLabel(item),
      remote?.location,
      remote?.serverId,
      remote?.agentId,
      approval(item),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const filtered = group ? matches.filter((item) => workGroup(item) === group) : matches;
  const meta = { color: colors.foregroundMuted, fontSize: ui(12) };
  const action = (text: string, onPress: () => void, secondary = false) => (
    <Button
      colors={colors}
      label={text}
      onPress={onPress}
      size="xs"
      variant={secondary ? "ghost" : "secondary"}
      style={compact ? { minHeight: 44 } : undefined}
    />
  );
  if (!items.length)
    return complete ? (
      <Text style={meta}>
        {tr("Bot handoffs, project dispatches and orchestration tasks will appear here.")}
      </Text>
    ) : null;
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <View style={{ flexGrow: 2, flexShrink: 1, flexBasis: 320 }}>
          <SearchField
            colors={colors}
            placeholder={tr("Find work by title, host, environment or ID")}
            value={query}
            onChangeText={(value) => {
              setQuery(value);
              setLimit(PAGE_SIZE);
            }}
          />
        </View>
        {local.length > 1 ? (
          <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 270 }}>
            <SettingsSelect
              label={tr("Filter by bot")}
              value={activeBot}
              options={[
                { label: tr("All bots"), value: "" },
                ...local.map((bot) => ({
                  label: label(bot.id),
                  value: bot.id,
                })),
              ]}
              onValueChange={(value) => {
                setSelected(value);
                setLimit(PAGE_SIZE);
              }}
            />
          </View>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", gap: 4, flexWrap: "wrap" }}>
        {(["", ...WORK_GROUPS] as const).map((key) => {
          const count = key
            ? matches.filter((item) => workGroup(item) === key).length
            : matches.length;
          return (
            <Button
              key={key}
              colors={colors}
              size="xs"
              label={(key ? groups[key] : tr("All")) + " " + count}
              variant={group === key ? "default" : "ghost"}
              style={compact ? { minHeight: 44, paddingHorizontal: 6 } : undefined}
              onPress={() => {
                setGroup(key);
                setLimit(PAGE_SIZE);
              }}
            />
          );
        })}
      </View>
      {!filtered.length ? <Text style={meta}>{tr("No matches")}</Text> : null}
      {filtered.slice(0, limit).map((item) => {
        const { origin, agentId, remote, botId } = item;
        const bot = local.find((entry) => entry.id === botId);
        const requestId = approval(item);
        const owner =
          origin && origin.botId !== botId
            ? label(origin.botId) + " → " + label(botId)
            : label(botId);
        const state = stateLabel(item);
        const variant =
          item.state === "failed"
            ? "error"
            : workGroup(item) === "action"
              ? "warning"
              : item.state === "accepted" || item.state === "done"
                ? "success"
                : "muted";
        return (
          <View
            key={item.kind + ":" + item.id}
            style={{
              gap: 6,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 12,
              padding: 12,
            }}
          >
            <View
              style={{
                flexDirection: compact ? "column-reverse" : "row",
                alignItems: compact ? "flex-start" : "center",
                gap: 8,
              }}
            >
              <Text
                style={{
                  flex: compact ? undefined : 1,
                  color: colors.foreground,
                  fontSize: ui(14),
                  fontWeight: "500",
                }}
                numberOfLines={2}
              >
                {item.title}
              </Text>
              <StatusBadge colors={colors} label={state} variant={variant} />
            </View>
            <Text style={meta}>
              {[kinds[item.kind], owner, formatRelativeTime(item.updatedAt, locale)].join(" · ")}
            </Text>
            {item.detail ? (
              <Text style={meta} numberOfLines={3}>
                {item.detail}
              </Text>
            ) : null}
            {item.kind === "task" ? (
              <Text selectable style={meta}>
                {item.id}
              </Text>
            ) : null}
            {remote ? (
              <>
                <Text selectable style={meta}>
                  {remote.location} · {item.id}
                </Text>
                {requestId ? (
                  <Text selectable style={{ ...meta, color: colors.statusWarning }}>
                    {tr("Approve on the target host · {{id}}", { id: requestId })}
                  </Text>
                ) : null}
                {remote.orphaned ? (
                  <Text style={{ ...meta, color: colors.statusWarning }}>
                    {tr("Report could not reach the original chat")}
                  </Text>
                ) : null}
                {remote.agentId && !reachable(remote) && item.state !== "host_offline" ? (
                  <Text style={meta}>{tr("This device is not connected to the target host.")}</Text>
                ) : null}
              </>
            ) : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {origin && names.has(origin.botId)
                ? action(tr("Original chat"), () => onOpen(origin))
                : null}
              {agentId && bot ? action(tr("Worker chat"), () => onOpen({ botId, agentId })) : null}
              {item.kind === "task"
                ? action(expanded === item.id ? tr("Hide details") : tr("Task details"), () =>
                    setExpanded(expanded === item.id ? null : item.id),
                  )
                : null}
              {remote?.agentId &&
              reachable(remote) &&
              onOpenRemote &&
              item.state !== "host_offline" &&
              item.state !== "lost"
                ? action(tr("Remote session"), () =>
                    onOpenRemote({ serverId: remote.serverId, agentId: remote.agentId! }),
                  )
                : null}
              {remote && bot && onOpenProjects
                ? action(tr("Bot projects"), () => onOpenProjects(bot), true)
                : null}
            </View>
            {item.kind === "task" && expanded === item.id ? (
              <TaskDetails colors={colors} hostId={hostId} item={item} />
            ) : null}
          </View>
        );
      })}
      {filtered.length > limit ? (
        <Button
          colors={colors}
          label={tr("Show more")}
          onPress={() => setLimit(limit + PAGE_SIZE)}
        />
      ) : null}
    </View>
  );
}

// 仅在用户展开时读取该任务，不轮询回执，也不改变协调器的验收与已读状态。
function TaskDetails({
  colors,
  hostId,
  item,
}: {
  colors: Colors;
  hostId?: string;
  item: WorkItem;
}) {
  const tr = useT();
  const load = useRpc(taskGetRpc);
  const query = useQuery({
    queryKey: ["paseo-bots", "task", hostId, item.id, item.updatedAt],
    queryFn: () => load({ taskId: item.id }),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const task = query.data?.task;
  const style = { fontSize: ui(12), color: colors.foregroundMuted };
  if (query.isLoading) return <Text style={style}>{tr("Loading…")}</Text>;
  if (!task || task.taskId !== item.id || task.targetBotId !== item.botId)
    return <Text style={style}>{tr("Task details unavailable")}</Text>;
  const evidence =
    task.acceptance?.evidence.map((entry) => entry.text) ?? task.result?.evidence ?? [];
  const lines = [
    tr("Attempts: {{count}}", { count: task.attempts.length }),
    task.dependsOn.length && tr("Depends on: {{ids}}", { ids: task.dependsOn.join(", ") }),
    task.result?.files.length && tr("Files: {{files}}", { files: task.result.files.join(", ") }),
    evidence.length && tr("Evidence: {{text}}", { text: evidence.join(" · ") }),
    task.acceptance?.note,
  ];
  return (
    <Text selectable style={style}>
      {lines
        .filter(Boolean)
        .map((line) => foldText(redactSecrets(String(line)), 900))
        .join("\n")}
    </Text>
  );
}
