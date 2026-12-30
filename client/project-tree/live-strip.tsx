import { useState } from "react";
import { Text, View } from "react-native";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import { tr } from "../platform/i18n";
import type { LiveAgent, LiveState } from "../ui/sidebar/agent-state";
import { NavButton, navigationPalette, navMetrics, stateLabels } from "../ui/sidebar/style";
import { sortSessions } from "./navigation-sort";
import { SessionStatusDot, type StatusColors } from "../ui/sidebar/tree-status";

/** 实时状态条展示的状态：需要关注或正在进行的会话；空闲会话不进入状态条。 */
export const LIVE_STRIP_STATES: readonly LiveState[] = [
  "permission",
  "error",
  "running",
  "starting",
  "finished",
];

/** 默认最多展示的条目数，其余折叠到「显示全部」。 */
export const LIVE_STRIP_LIMIT = 5;

/**
 * 选出进入实时状态条的会话：按最近一次用户输入倒序稳定排序，
 * 避免运行中的会话因输出刷新而上下跳动。
 */
export function liveStripAgents(agents: Iterable<LiveAgent>): LiveAgent[] {
  const wanted = new Set(LIVE_STRIP_STATES);
  return sortSessions(
    [...agents].filter((agent) => wanted.has(agent.state)),
    "recent-desc",
  );
}

export interface LiveStripProps {
  theme: PluginSurfaceProps["theme"];
  statusColors: StatusColors;
  agents: readonly LiveAgent[];
  activeAgent?: { hostId: string; id: string } | null;
  workspaceName(agent: LiveAgent): string;
  onOpen(agent: LiveAgent): void;
}

/** 搜索栏下方的实时状态条：列出待确认、异常、运行中、启动中与已完成的会话，点按打开并在树中定位。 */
export function LiveStrip({
  theme,
  statusColors,
  agents,
  activeAgent,
  workspaceName,
  onOpen,
}: LiveStripProps) {
  const colors = theme.colors;
  const palette = navigationPalette(colors.surface0);
  const [expanded, setExpanded] = useState(false);
  if (agents.length === 0) return null;
  const shown = expanded ? agents : agents.slice(0, LIVE_STRIP_LIMIT);
  const overflow = agents.length - LIVE_STRIP_LIMIT;

  return (
    <View
      testID="nav-live-strip"
      accessibilityLabel={tr("实时状态")}
      style={{
        gap: 2,
        paddingBottom: navMetrics.space.xs,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
      }}
    >
      {shown.map((agent) => {
        const title = agent.title || agent.id;
        const wsName = workspaceName(agent);
        const selected = activeAgent?.hostId === agent.hostId && activeAgent.id === agent.id;
        return (
          <NavButton
            key={JSON.stringify([agent.hostId, agent.id])}
            palette={palette}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`${title} · ${tr(stateLabels[agent.state])} · ${wsName}`}
            onPress={() => onOpen(agent)}
            style={{
              minHeight: navMetrics.height.session,
              flexDirection: "row",
              alignItems: "center",
              gap: navMetrics.space.sm,
              paddingHorizontal: navMetrics.space.sm,
              backgroundColor: selected ? palette.selected : "transparent",
            }}
          >
            <View style={{ width: 14, height: 14, flexShrink: 0 }}>
              {agent.provider ? (
                <ProviderIcon
                  provider={agent.provider}
                  hostId={agent.hostId}
                  size={14}
                  color={colors.foregroundMuted}
                />
              ) : (
                <Icon name="Bot" size={14} color={colors.foregroundMuted} />
              )}
            </View>
            <Text
              numberOfLines={1}
              style={{
                flexShrink: 1,
                color: selected ? palette.blue : colors.foreground,
                fontSize: navMetrics.font.body,
                fontWeight: selected ? "600" : "400",
              }}
            >
              {title}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                flex: 1,
                minWidth: 0,
                color: colors.foregroundMuted,
                fontSize: navMetrics.font.meta,
              }}
            >
              {wsName}
            </Text>
            <SessionStatusDot state={agent.state} colors={statusColors} />
          </NavButton>
        );
      })}
      {overflow > 0 ? (
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={expanded ? tr("收起") : tr("显示全部（{0}）", { "0": agents.length })}
          onPress={() => setExpanded((value) => !value)}
          style={{
            minHeight: navMetrics.height.action - 4,
            justifyContent: "center",
            paddingHorizontal: navMetrics.space.sm,
          }}
        >
          <Text style={{ color: palette.blue, fontSize: navMetrics.font.meta }}>
            {expanded ? tr("收起") : tr("显示全部（{0}）", { "0": agents.length })}
          </Text>
        </NavButton>
      ) : null}
    </View>
  );
}
