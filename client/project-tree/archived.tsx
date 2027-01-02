import { useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import type { PaseoAgent } from "../platform/paseo/types";
import {
  getPaseoClient,
  type PluginClientContext,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import { copyText, Icon, ProviderIcon, useToast } from "@getpaseo/plugin/client/ui";
import { deleteSession } from "../../shared/session-title/contracts";
import { sessionEntryMarkKey } from "../../shared/entry-marks/contracts";
import { EntryColorBorder } from "../entry-color/EntryColorBorder";
import { EntryColorPalette } from "../entry-color/EntryColorPalette";
import { useEntryMarkColor } from "../entry-color/store";
import { tr } from "../platform/i18n";
import { sessionActionError } from "../session-title/sessions";
import type { CatalogWorkspace } from "../workbench/catalog";
import { NavButton, navigationPalette, navMetrics } from "../ui/sidebar/style";
import { NavigationDropdown, type DropdownAnchor } from "./navigation-dropdown";
import { eventMenuAnchor } from "./menu-anchor";
import { formatProjectCoordinate } from "./navigation";
import { foldText } from "./navigation-search";

/** 每个工作区默认显示的已归档会话数，其余折叠到「显示更多」。 */
export const ARCHIVED_PER_WORKSPACE = 5;
/** 单台 Host 最多读取的分页数，避免超大历史拖慢侧栏。 */
const MAX_PAGES = 10;

export interface ArchivedSession {
  hostId: string;
  id: string;
  workspaceId: string;
  title: string;
  provider?: string;
  cwd?: string;
  archivedAt: string;
}

export interface ArchivedGroup {
  key: string;
  label: string;
  workspaces: Array<{ key: string; label: string; sessions: ArchivedSession[] }>;
}

type ArchivedAgent = Pick<PaseoAgent, "id" | "archivedAt"> &
  Partial<Pick<PaseoAgent, "workspaceId" | "title" | "provider" | "cwd" | "internal">> & {
    background?: boolean;
  };

/** 读取一台 Host 上的已归档会话（排除内部与后台 Agent），按归档时间倒序。 */
export async function readArchivedSessions(
  hostId: string,
  signal?: AbortSignal,
): Promise<ArchivedSession[]> {
  const api = getPaseoClient(hostId);
  const result: ArchivedSession[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    signal?.throwIfAborted();
    const response = await api.agents.list({
      filter: { includeArchived: true, includeInternal: false },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
      ...(signal ? { signal } : {}),
    });
    for (const { agent } of response.entries as Array<{ agent: ArchivedAgent }>) {
      if (!agent.archivedAt || agent.internal || agent.background || !agent.workspaceId) continue;
      result.push({
        hostId,
        id: agent.id,
        workspaceId: agent.workspaceId,
        title: agent.title || agent.id,
        provider: agent.provider ?? undefined,
        cwd: agent.cwd ?? undefined,
        archivedAt: agent.archivedAt,
      });
    }
    const next = response.pageInfo.nextCursor ?? undefined;
    if (!next || next === cursor) break;
    cursor = next;
  }
  return result.sort(
    (a, b) => Date.parse(b.archivedAt) - Date.parse(a.archivedAt) || a.id.localeCompare(b.id),
  );
}

function basename(path: string | undefined) {
  const parts = (path ?? "").split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1];
}

/**
 * 按「项目 → 工作区」分组。工作区已不在当前目录中（例如已归档的工作区）时，
 * 以会话目录名作为工作区名称，并归入「其他」。
 */
export function groupArchived(
  sessions: readonly ArchivedSession[],
  lookup: (hostId: string, workspaceId: string) => CatalogWorkspace | undefined,
  projectName: (ws: CatalogWorkspace) => string,
): ArchivedGroup[] {
  const groups = new Map<string, ArchivedGroup>();
  for (const session of sessions) {
    const ws = lookup(session.hostId, session.workspaceId);
    const groupLabel = ws ? projectName(ws) : tr("其他");
    const groupKey = ws ? JSON.stringify(["project", groupLabel]) : "other";
    const wsKey = JSON.stringify([session.hostId, session.workspaceId]);
    const wsLabel = ws?.name ?? basename(session.cwd) ?? tr("已归档工作区");
    let group = groups.get(groupKey);
    if (!group) {
      group = { key: groupKey, label: groupLabel, workspaces: [] };
      groups.set(groupKey, group);
    }
    let workspace = group.workspaces.find((entry) => entry.key === wsKey);
    if (!workspace) {
      workspace = { key: wsKey, label: wsLabel, sessions: [] };
      group.workspaces.push(workspace);
    }
    workspace.sessions.push(session);
  }
  return [...groups.values()];
}

type Menu = {
  session: ArchivedSession;
  coordinate: string;
  anchor: DropdownAnchor;
  confirm: boolean;
};

/** 单条已归档会话行：按自身会话键订阅颜色标记并渲染 1px 圆角细边框。 */
function ArchivedSessionRow({
  session,
  colors,
  palette,
  activeMenu,
  onOpenMenu,
}: {
  session: ArchivedSession;
  colors: PluginSurfaceProps["theme"]["colors"];
  palette: ReturnType<typeof navigationPalette>;
  activeMenu: boolean;
  onOpenMenu: (anchor: DropdownAnchor) => void;
}) {
  const markColor = useEntryMarkColor([sessionEntryMarkKey(session.hostId, session.id)]);
  return (
    <View
      style={{
        position: "relative",
        minHeight: navMetrics.height.session,
        flexDirection: "row",
        alignItems: "center",
        gap: navMetrics.space.sm,
        paddingLeft: navMetrics.space.sm,
        borderRadius: navMetrics.radius.row,
        // 菜单打开期间高亮被操作的会话行
        backgroundColor: activeMenu ? palette.hover : "transparent",
      }}
    >
      {session.provider ? (
        <ProviderIcon
          provider={session.provider}
          hostId={session.hostId}
          size={14}
          color={colors.foregroundMuted}
        />
      ) : (
        <Icon name="Bot" size={14} color={colors.foregroundMuted} />
      )}
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: colors.foregroundMuted,
          fontSize: navMetrics.font.body,
        }}
      >
        {session.title}
      </Text>
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={tr("更多：{0}", { "0": session.title })}
        onPress={(event) => onOpenMenu(eventMenuAnchor(event, { x: 320, y: 320 }))}
        style={{
          width: navMetrics.height.action,
          height: navMetrics.height.action - 4,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="Ellipsis" size={15} color={colors.foregroundMuted} />
      </NavButton>
      <EntryColorBorder color={markColor} radius={6} />
    </View>
  );
}

export interface ArchivedSectionProps {
  theme: PluginSurfaceProps["theme"];
  client: PluginClientContext;
  /** 插件配置 Host ID；永久删除仅支持配置 Host 本地守护进程。 */
  configurationHost?: string;
  hostIds: readonly string[];
  hostName(hostId: string): string;
  lookup(hostId: string, workspaceId: string): CatalogWorkspace | undefined;
  projectName(ws: CatalogWorkspace): string;
  isWorkspaceHidden?(hostId: string, workspaceId: string): boolean;
  /** 「搜索包含已归档」开启且正在搜索时传入搜索词：自动展开并只显示标题匹配的会话。 */
  searchText?: string;
}

/**
 * 侧栏底部的「已归档」区域：默认折叠，展开后按项目 → 工作区列出在线 Host 上的已归档会话，
 * 每个会话的快捷菜单提供恢复、复制 agentId、复制坐标与永久删除（二次确认）。
 */
export function ArchivedSection({
  theme,
  client,
  configurationHost,
  hostIds,
  hostName,
  lookup,
  projectName,
  isWorkspaceHidden,
  searchText,
}: ArchivedSectionProps) {
  const colors = theme.colors;
  const palette = navigationPalette(colors.surface0);
  const toast = useToast();
  const [expanded, setExpanded] = useState(false);
  const [sessions, setSessions] = useState<ArchivedSession[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<Menu | null>(null);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const aliveRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const searching = searchText !== undefined && searchText.trim() !== "";
  const open = expanded || searching;
  const hostKey = JSON.stringify(hostIds);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      generation.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const load = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const current = ++generation.current;
    setLoading(true);
    setError(null);
    const settled = await Promise.allSettled(
      hostIds.map((id) => readArchivedSessions(id, controller.signal)),
    );
    if (!aliveRef.current || current !== generation.current || controller.signal.aborted) return;
    const ok = settled.flatMap((entry) => (entry.status === "fulfilled" ? entry.value : []));
    const failed = settled.find((entry) => entry.status === "rejected");
    setSessions(
      ok.sort(
        (a, b) => Date.parse(b.archivedAt) - Date.parse(a.archivedAt) || a.id.localeCompare(b.id),
      ),
    );
    setError(
      failed
        ? tr("加载已归档会话失败：{0}", {
            "0": sessionActionError(String((failed.reason as Error)?.message ?? failed.reason)),
          })
        : null,
    );
    setLoading(false);
  };

  useEffect(() => {
    if (!open) return;
    void load();
    return () => {
      generation.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hostKey]);

  const visible = useMemo(() => {
    if (!sessions) return [];
    const needle = searching ? foldText(searchText!) : "";
    return sessions.filter(
      (session) =>
        !isWorkspaceHidden?.(session.hostId, session.workspaceId) &&
        foldText(session.title).includes(needle),
    );
  }, [sessions, searching, searchText, isWorkspaceHidden]);
  const groups = useMemo(
    () => groupArchived(visible, lookup, projectName),
    [visible, lookup, projectName],
  );

  if (searching && sessions && visible.length === 0 && !loading && !error) return null;

  const canDeleteSession = (session: ArchivedSession) =>
    !configurationHost || session.hostId === configurationHost;

  const run = async (action: () => Promise<void>, success: string) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    try {
      await action();
      if (aliveRef.current) {
        toast.show(success, { variant: "success" });
        setMenu(null);
      }
    } catch (cause) {
      if (aliveRef.current) {
        toast.show(
          tr("操作失败：{0}", {
            "0": sessionActionError(cause instanceof Error ? cause.message : String(cause)),
          }),
          { variant: "error" },
        );
      }
    } finally {
      pendingRef.current = false;
      if (aliveRef.current) setPending(false);
    }
  };
  const drop = (session: ArchivedSession) => {
    if (!aliveRef.current) return;
    setSessions(
      (list) =>
        list?.filter((entry) => !(entry.hostId === session.hostId && entry.id === session.id)) ??
        null,
    );
  };

  const restore = (session: ArchivedSession) =>
    run(async () => {
      await getPaseoClient(session.hostId).agents.ref(session.id).reload();
      drop(session);
    }, tr("已恢复会话"));
  const remove = (session: ArchivedSession) =>
    run(async () => {
      if (!canDeleteSession(session)) {
        throw new Error(tr("仅配置 Host 支持永久删除会话。"));
      }
      const result = await client.rpc(deleteSession, {
        agentId: session.id,
        workspaceId: session.workspaceId,
        previousTitle: session.title,
        confirmed: true,
      });
      if (!result.deleted) throw new Error(tr("永久删除未完成，请重试。"));
      drop(session);
    }, tr("已永久删除"));

  const count = sessions ? visible.length : undefined;
  const header = count === undefined ? tr("已归档") : tr("已归档（{0}）", { "0": count });

  return (
    <View testID="nav-archived" style={{ gap: 2, marginTop: navMetrics.space.sm }}>
      <View
        style={{
          minHeight: navMetrics.height.header,
          flexDirection: "row",
          alignItems: "center",
          paddingRight: navMetrics.space.xs,
        }}
      >
        <NavButton
          palette={palette}
          accessibilityRole="button"
          accessibilityLabel={header}
          accessibilityState={{ expanded: open }}
          onPress={() => setExpanded((value) => !value)}
          style={{
            flex: 1,
            minHeight: navMetrics.height.header,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingLeft: 5,
            paddingRight: navMetrics.space.xs,
          }}
        >
          <Icon
            name={open ? "ChevronDown" : "ChevronRight"}
            color={colors.foregroundMuted}
            size={14}
          />
          <Icon name="Archive" size={16} color={colors.foregroundMuted} />
          <Text style={{ flex: 1, color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}>
            {header}
          </Text>
        </NavButton>
        {open && !loading ? (
          <NavButton
            palette={palette}
            accessibilityRole="button"
            accessibilityLabel={tr("刷新")}
            onPress={() => void load()}
            style={{
              width: navMetrics.height.action - 4,
              height: navMetrics.height.action - 4,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="RefreshCw" size={13} color={colors.foregroundMuted} />
          </NavButton>
        ) : null}
      </View>

      {open ? (
        <View style={{ marginLeft: navMetrics.indent, gap: 2 }}>
          {loading && !sessions ? (
            <Text
              style={{
                color: colors.foregroundMuted,
                fontSize: navMetrics.font.meta,
                paddingLeft: navMetrics.space.sm,
              }}
            >
              {tr("正在加载…")}
            </Text>
          ) : null}
          {error ? (
            <Text
              accessibilityRole="alert"
              style={{
                color: palette.error,
                fontSize: navMetrics.font.meta,
                paddingLeft: navMetrics.space.sm,
              }}
            >
              {error}
            </Text>
          ) : null}
          {sessions && visible.length === 0 && !error ? (
            <Text
              style={{
                color: colors.foregroundMuted,
                fontSize: navMetrics.font.meta,
                paddingLeft: navMetrics.space.sm,
              }}
            >
              {tr("没有已归档的会话")}
            </Text>
          ) : null}
          {groups.map((group) => (
            <View key={group.key} style={{ gap: 2 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.foregroundMuted,
                  fontSize: navMetrics.font.meta,
                  fontWeight: "600",
                  paddingLeft: navMetrics.space.sm,
                  paddingTop: navMetrics.space.xs,
                }}
              >
                {group.label}
              </Text>
              {group.workspaces.map((workspace) => {
                const showAll = searching || more.has(workspace.key);
                const shown = showAll
                  ? workspace.sessions
                  : workspace.sessions.slice(0, ARCHIVED_PER_WORKSPACE);
                const hidden = workspace.sessions.length - shown.length;
                return (
                  <View key={workspace.key} style={{ gap: 1, paddingLeft: navMetrics.space.sm }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        color: colors.foregroundMuted,
                        fontSize: navMetrics.font.meta,
                        paddingLeft: navMetrics.space.sm,
                      }}
                    >
                      {workspace.label}
                    </Text>
                    {shown.map((session) => (
                      <ArchivedSessionRow
                        key={JSON.stringify([session.hostId, session.id])}
                        session={session}
                        colors={colors}
                        palette={palette}
                        activeMenu={
                          menu?.session.hostId === session.hostId && menu.session.id === session.id
                        }
                        onOpenMenu={(anchor) =>
                          setMenu({
                            session,
                            coordinate: `${formatProjectCoordinate(hostName(session.hostId), group.label)}.[workspace:${workspace.label}].[session-agent-id:${session.id}]`,
                            anchor,
                            confirm: false,
                          })
                        }
                      />
                    ))}
                    {hidden > 0 ? (
                      <NavButton
                        palette={palette}
                        accessibilityRole="button"
                        accessibilityLabel={tr("显示更多（{0}）", { "0": hidden })}
                        onPress={() => setMore((set) => new Set(set).add(workspace.key))}
                        style={{
                          minHeight: navMetrics.height.action - 4,
                          justifyContent: "center",
                          paddingLeft: navMetrics.space.sm,
                        }}
                      >
                        <Text style={{ color: palette.blue, fontSize: navMetrics.font.meta }}>
                          {tr("显示更多（{0}）", { "0": hidden })}
                        </Text>
                      </NavButton>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      ) : null}

      <NavigationDropdown
        anchor={menu?.anchor ?? null}
        title={menu ? tr("会话操作") : ""}
        theme={theme}
        onClose={() => setMenu(null)}
        footer={
          menu && !menu.confirm ? (
            <EntryColorPalette
              colors={colors}
              keys={[sessionEntryMarkKey(menu.session.hostId, menu.session.id)]}
              divider={false}
              onSelected={() => setMenu(null)}
            />
          ) : undefined
        }
        sections={
          !menu
            ? []
            : menu.confirm
              ? [
                  {
                    key: "confirm",
                    title: tr("永久删除后无法恢复"),
                    items: [
                      {
                        key: "delete",
                        label: tr("确认永久删除"),
                        disabled: pending,
                        onPress: () => void remove(menu.session),
                      },
                      {
                        key: "cancel",
                        label: tr("取消"),
                        onPress: () => setMenu({ ...menu, confirm: false }),
                      },
                    ],
                  },
                ]
              : [
                  {
                    key: "actions",
                    items: [
                      {
                        key: "restore",
                        label: tr("恢复会话"),
                        disabled: pending,
                        onPress: () => void restore(menu.session),
                      },
                      {
                        key: "copy",
                        label: tr("复制 agentId"),
                        onPress: () =>
                          void run(() => copyText(menu.session.id), tr("已复制 agentId")),
                      },
                      {
                        key: "copy-coordinate",
                        label: tr("复制坐标"),
                        disabled: pending,
                        onPress: () =>
                          void run(() => copyText(menu.coordinate), tr("已复制到剪贴板。")),
                      },
                      {
                        key: "delete",
                        label: canDeleteSession(menu.session)
                          ? tr("永久删除")
                          : tr("永久删除（仅配置 Host）"),
                        disabled: pending || !canDeleteSession(menu.session),
                        onPress: () => setMenu({ ...menu, confirm: true }),
                      },
                    ],
                  },
                ]
        }
      />
    </View>
  );
}
