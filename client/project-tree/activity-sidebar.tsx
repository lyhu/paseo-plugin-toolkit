import {
  getPaseoClient,
  useHosts,
  usePaseo,
  useSettings,
  useWorkspaces,
  type PluginClientContext,
  type PluginScreenProps,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import {
  Component,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Pressable, Text, View } from "react-native";
import { BOT_LABEL, botSettings } from "../../shared/bots/bot";
import { newUuid } from "../../shared/bots/uuid";
import { observeAgents } from "../platform/paseo/agent-directory";
import { bucket, isVisibleSidebarAgent, workspaceKey } from "../ui/sidebar/agent-state";
import { toolkitSettings } from "../../shared/settings/plugin";
import { subscribeActivityTabs } from "../activity-tabs/registry";
import {
  hydrateActivityRoutes,
  parseActivityRoutes,
  planBotsRestore,
  planProjectsRestore,
  readActivityRouteState,
  rememberActivityRoute,
  requestActivityLocate,
  resolveActivityOwner,
  subscribeActivityRoutes,
  useActivityRouteState,
  workspaceRecency,
} from "../activity-tabs/routes";
import type {
  ActivityContribution,
  ActivitySelectEvent,
  ActivityViewProps,
} from "../activity-tabs/sdk";
import { BotsSurface } from "../bots/BotsSurface";
import { attachBotSidebar, useBotSidebar } from "../bots/sidebar-state";
import { tr } from "../platform/i18n";
import { ShortcutEditor, useActivityShortcuts } from "./activity-shortcuts";
import { ActivityCommands } from "./activity-commands";
import {
  activityLayout,
  migrateActivities,
  moveActivity,
  parseActivityLayout,
  toggleActivity,
  type ActivityPreferences,
} from "./activity-layout";
import { ActivityRail, type ActivityRailItem } from "./activity-rail";
import { loadDevicePreferences, readDevicePreference, writeDevicePreference } from "./device";
import {
  readActivitySyncEnabled,
  subscribeNavigationDevice,
  takeActivitySyncHint,
} from "./navigation-device";

export type { ActivityContribution } from "../activity-tabs/sdk";

type Props = Pick<PluginScreenProps, "theme" | "layout" | "navigation"> & {
  local: PluginScreenProps["host"];
  open: PluginScreenProps["openScreen"];
  dismiss?: ActivityViewProps["dismiss"];
  client?: PluginClientContext;
  /** 新版侧栏视图提供的右侧当前工作区；缺少时不联动右侧。 */
  active?: PluginSidebarViewProps["active"];
  /** 新版侧栏视图提供的导航，用于恢复项目页签的工作区。 */
  sidebarNavigation?: Pick<PluginSidebarViewProps["navigation"], "openWorkspace">;
  children: ReactNode;
};

/** 项目树目录不展示后台、正在归档和未归属项目的工作区。 */
function listedWorkspace(workspace: {
  background: boolean;
  archivingAt: string | null;
  projectId: string | null;
}) {
  return !workspace.background && !workspace.archivingAt && workspace.projectId !== null;
}

// 恢复发起后的一小段时间内，右侧可能短暂经过其他归属，不能触发反向联动。
const RESTORE_SETTLE_MS = 2000;

function typingIn(root: unknown): boolean {
  const focused = (globalThis as { document?: { activeElement?: { tagName?: string } | null } })
    .document?.activeElement;
  if (!focused || !/^(INPUT|TEXTAREA)$/.test(focused.tagName ?? "")) return false;
  const node = root as { contains?: (other: unknown) => boolean } | null;
  return Boolean(node?.contains?.(focused));
}

function selectOnlyKey() {
  const platform = (globalThis as { navigator?: { platform?: string } }).navigator?.platform ?? "";
  return /mac/i.test(platform) ? "⌥" : "Alt";
}

class ExtensionPanel extends Component<
  ActivityViewProps & { component: ActivityContribution["Component"] },
  { failed: boolean; previous: ActivityContribution["Component"] }
> {
  state = { failed: false, previous: this.props.component };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: ExtensionPanel["props"], state: ExtensionPanel["state"]) {
    return state.previous === props.component ? null : { previous: props.component, failed: false };
  }

  render() {
    const { component: Panel, ...props } = this.props;
    const { colors } = props.theme;
    if (!this.state.failed)
      return (
        <Suspense
          fallback={<Text style={{ color: colors.foregroundMuted }}>{tr("正在加载…")}</Text>}
        >
          <Panel {...props} />
        </Suspense>
      );
    return (
      <View style={{ padding: 16, gap: 12 }}>
        <Text style={{ color: colors.foreground }}>{tr("此活动页签加载失败。")}</Text>
        <Pressable accessibilityRole="button" onPress={() => this.setState({ failed: false })}>
          <Text style={{ color: colors.accent }}>{tr("重试")}</Text>
        </Pressable>
      </View>
    );
  }
}

export function ActivitySidebar(props: Props) {
  const editable = props.dismiss !== undefined && props.layout.platform === "web";
  return (
    <Sidebar key={JSON.stringify([props.local.id, editable])} {...props} editable={editable} />
  );
}

function useUnreadCounts(localId: string) {
  const local = usePaseo();
  const hosts = useHosts();
  const botConfig = useSettings(botSettings);
  const activeBots = JSON.stringify(
    botConfig.status === "ready"
      ? (botConfig.values.bots ?? [])
          .filter((bot) => !bot.archived)
          .map((bot) => bot.id)
          .sort()
      : [],
  );
  // 项目树目录不展示后台、正在归档和未归属项目的工作区，项目角标也不应计入其中的会话。
  const workspaces = useWorkspaces({ where: listedWorkspace });
  const visibleWorkspaces = JSON.stringify(
    workspaces.map((workspace) => workspaceKey(workspace.hostId, workspace.id)).sort(),
  );
  const remoteIds = JSON.stringify(
    hosts
      .filter((host) => host.status === "online" && host.serverId !== localId)
      .map((host) => host.serverId)
      .sort(),
  );
  const [counts, setCounts] = useState({ bots: 0, projects: 0 });
  const visibleRef = useRef(new Set<string>());
  const activeBotsRef = useRef(new Set<string>());
  const recomputeRef = useRef<() => void>(() => {});
  visibleRef.current = new Set(JSON.parse(visibleWorkspaces) as string[]);
  activeBotsRef.current = new Set(JSON.parse(activeBots) as string[]);

  // 工作区列表或活跃机器人集合变更时，仅在内存重算未读计数，不再摧毁并重建全 Host observeAgents 订阅。
  useEffect(() => {
    recomputeRef.current();
  }, [activeBots, visibleWorkspaces]);

  useEffect(() => {
    const snapshots = new Map<
      string,
      { hostId: string; workspaceId: string | null; botId: string | null; visibleSidebar: boolean }
    >();
    const recompute = () => {
      const visible = visibleRef.current;
      const activeBotIds = activeBotsRef.current;
      let bots = 0;
      let projects = 0;
      for (const entry of snapshots.values()) {
        if (entry.botId) {
          if (activeBotIds.has(entry.botId)) bots += 1;
        } else if (
          entry.visibleSidebar &&
          entry.workspaceId &&
          visible.has(workspaceKey(entry.hostId, entry.workspaceId))
        ) {
          projects += 1;
        }
      }
      setCounts((prev) =>
        prev.bots === bots && prev.projects === projects ? prev : { bots, projects },
      );
    };
    recomputeRef.current = recompute;
    setCounts({ bots: 0, projects: 0 });

    function watch(api: ReturnType<typeof getPaseoClient>, hostId: string) {
      const hostKeys = new Set<string>();
      const removeKey = (id: string) => {
        const key = `${hostId}\0${id}`;
        if (hostKeys.delete(key)) {
          snapshots.delete(key);
          recompute();
        }
      };
      return observeAgents(api, {
        upsert(agent) {
          if (agent.archivedAt || bucket(agent) !== "finished") {
            removeKey(agent.id);
            return;
          }
          const key = `${hostId}\0${agent.id}`;
          hostKeys.add(key);
          snapshots.set(key, {
            hostId,
            workspaceId: agent.workspaceId ?? null,
            botId: agent.labels?.[BOT_LABEL] ?? null,
            visibleSidebar: isVisibleSidebarAgent(agent),
          });
          recompute();
        },
        remove: removeKey,
        reset() {
          for (const key of hostKeys) snapshots.delete(key);
          hostKeys.clear();
          recompute();
        },
      });
    }
    const stops = [watch(local, localId)];
    for (const id of JSON.parse(remoteIds) as string[]) {
      let api;
      try {
        api = getPaseoClient(id);
      } catch {
        continue;
      }
      stops.push(watch(api, id));
    }
    return () => {
      recomputeRef.current = () => {};
      stops.forEach((stop) => stop());
    };
  }, [local, localId, remoteIds]);
  return counts;
}

function Sidebar(props: Props & { editable: boolean }) {
  const { dismiss, local, layout, theme, editable, client } = props;
  const canBind =
    editable &&
    typeof client?.addAction === "function" &&
    typeof client.addCommandCenterItem === "function" &&
    typeof client.addKeybinding === "function";
  const bindings = useActivityShortcuts(local.id, canBind);
  const settings = useSettings(toolkitSettings);
  const enabled = settings.status === "ready" && settings.values.botsEnabled;
  const key = JSON.stringify([local.id, "activity"]);
  const layoutKey = JSON.stringify([local.id, "activity-layout.v1"]);
  const read = (): ActivityPreferences => ({
    preferred: readDevicePreference(key) || "projects",
    ...parseActivityLayout(editable ? readDevicePreference(layoutKey) : null),
  });
  const [saved, setSaved] = useState(read);
  const [visited, setVisited] = useState(() => new Set(["projects"]));
  const [tabs, setTabs] = useState<ActivityContribution[]>([]);
  // 发现可能分批到达，旧标识先按当前快照解析，等用户修改偏好再落盘。
  const preferences = migrateActivities(saved, tabs);
  function save(next: ActivityPreferences) {
    writeDevicePreference(key, next.preferred);
    if (editable && (next.hidden !== saved.hidden || next.order !== saved.order)) {
      writeDevicePreference(layoutKey, JSON.stringify({ order: next.order, hidden: next.hidden }));
    }
    setSaved(next);
  }

  const items = new Map<string, ActivityRailItem>(tabs.map((tab) => [tab.id, tab]));
  const unread = useUnreadCounts(local.id);
  if (enabled)
    items.set("bots", {
      id: "bots",
      label: tr("机器人"),
      icon: "Bot",
      badge: unread.bots ? { count: unread.bots } : undefined,
    });
  items.set("projects", {
    id: "projects",
    label: tr("项目"),
    icon: "FolderTree",
    badge: unread.projects ? { count: unread.projects } : undefined,
  });
  const available = [...items.keys()];
  const { ordered, visible, selected } = activityLayout(
    available,
    preferences,
    preferences.preferred,
  );

  // ------------------------------------------------------------ 联动右侧工作区
  const { active, sidebarNavigation, open } = props;
  const toast = useToast();
  const root = useRef<View>(null);
  const hosts = useHosts();
  const workspaces = useWorkspaces({
    where: listedWorkspace,
    orderBy: (a, b) => workspaceRecency(b) - workspaceRecency(a),
  });
  const botConfig = useSettings(botSettings);
  const botSidebar = useBotSidebar(local.id);
  const routeState = useActivityRouteState();
  const subscribeSync = (listener: () => void) => subscribeNavigationDevice(local.id, listener);
  const syncSetting = useSyncExternalStore(
    subscribeSync,
    () => readActivitySyncEnabled(local.id),
    () => readActivitySyncEnabled(local.id),
  );
  // 紧凑布局的侧栏是浮层，导航会关闭浮层；经典侧栏拿不到右侧当前位置。
  const sync =
    editable && !layout.compact && active !== undefined && !!sidebarNavigation && syncSetting;
  const owner = resolveActivityOwner({
    claimed: routeState.claimed,
    extension: tabs.find((tab) => tab.claimed)?.id,
    workspace: active?.workspace ?? null,
    available,
  });
  const expected = useRef<{ id: string; until: number } | null>(null);

  /** 恢复目标页签上次在右侧显示的内容；返回是否发起了导航。 */
  function restore(id: string, reason: ActivitySelectEvent["reason"]): boolean {
    const { routes } = readActivityRouteState();
    if (id === "projects") {
      const target = planProjectsRestore({
        memory: routes.projects,
        workspaces,
        onlineHosts: new Set(
          hosts.filter((host) => host.status === "online").map((host) => host.serverId),
        ),
        localHostId: local.id,
      });
      if (!target || !sidebarNavigation) return false;
      sidebarNavigation.openWorkspace(target);
      requestActivityLocate(local.id);
      return true;
    }
    if (id === "bots") {
      const bots = botConfig.status === "ready" ? (botConfig.values.bots ?? []) : [];
      open(
        planBotsRestore({
          memory: routes.bots,
          bots,
          selection: botSidebar?.selection ?? null,
          newDraftId: newUuid,
        }),
      );
      return true;
    }
    const onSelect = tabs.find((tab) => tab.id === id)?.onSelect;
    if (!onSelect) return false;
    try {
      void Promise.resolve(onSelect({ reason })).catch(() => {});
    } catch {
      // 扩展恢复失败时只保留左侧切换。
    }
    return true;
  }

  /**
   * 用户主动切换页签。右侧不属于目标页签时恢复它上次的内容；`navigate: false` 只切换左侧。
   * 启动、隐藏页签、扩展卸载等自动改选不经过这里，因此不会导航。
   */
  function select(
    id: string,
    {
      navigate = true,
      reason = "command",
    }: { navigate?: boolean; reason?: ActivitySelectEvent["reason"] } = {},
  ) {
    if (!visible.includes(id)) return;
    if (!editable && id === selected) return;
    save({
      ...preferences,
      preferred: id,
      hidden: preferences.hidden.includes(id)
        ? preferences.hidden.filter((hidden) => hidden !== id)
        : preferences.hidden,
    });
    if (!sync || !navigate || owner === id) return;
    if (!restore(id, reason)) return;
    expected.current = { id, until: Date.now() + RESTORE_SETTLE_MS };
    if (takeActivitySyncHint(local.id)) {
      toast?.show?.(
        tr("已切换到该页签上次的内容。按住 {0} 点击页签可仅切换导航，可在 Toolkit 设置中关闭。", {
          "0": selectOnlyKey(),
        }),
        { durationMs: 6000 },
      );
    }
  }

  function toggle(id: string) {
    const next = toggleActivity(available, preferences, id);
    if (next === preferences) return;
    const preferred =
      id === preferences.preferred && next.hidden.includes(id)
        ? activityLayout(available, next).selected
        : preferences.preferred;
    save({ ...next, preferred });
  }

  useEffect(() => {
    if (layout.platform === "web") return;
    let cancelled = false;
    void loadDevicePreferences([key])
      .then(() => {
        if (!cancelled) setSaved(read());
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [key]);

  useEffect(() => {
    if (enabled) return attachBotSidebar(local.id);
  }, [enabled, local.id]);

  // 记忆按窗口保存在内存中，持久化仅用于冷启动。
  const routesKey = JSON.stringify([local.id, "activity-routes.v1"]);
  useEffect(() => {
    if (!editable) return;
    try {
      hydrateActivityRoutes(parseActivityRoutes(readDevicePreference(routesKey)));
    } catch {
      /* 设备存储不可用时只使用内存记忆 */
    }
    let last = JSON.stringify(readActivityRouteState().routes);
    return subscribeActivityRoutes(() => {
      const next = JSON.stringify(readActivityRouteState().routes);
      if (next === last) return;
      last = next;
      try {
        writeDevicePreference(routesKey, next);
      } catch {
        /* 设备存储不可用时保留内存记忆 */
      }
    });
  }, [editable, routesKey]);

  // 项目只记到工作区一级，打开工作区时 Paseo 会恢复其中上次的页签。
  const activeWorkspace = active?.workspace ?? null;
  const activeWorkspaceKey = activeWorkspace
    ? workspaceKey(activeWorkspace.hostId, activeWorkspace.id)
    : null;
  useEffect(() => {
    if (activeWorkspace)
      rememberActivityRoute("projects", { hostId: activeWorkspace.hostId, id: activeWorkspace.id });
  }, [activeWorkspaceKey]);

  // 反向联动：右侧归属变化的那一刻，左侧跟随到新的归属页签。持续状态和归属未知不触发。
  const previousOwner = useRef(owner);
  useEffect(() => {
    const previous = previousOwner.current;
    previousOwner.current = owner;
    if (!owner || owner === previous) return;
    const pending = expected.current;
    if (pending) {
      if (owner === pending.id || Date.now() > pending.until) expected.current = null;
      else return;
    }
    if (!sync || owner === selected || !visible.includes(owner) || typingIn(root.current)) return;
    save({ ...preferences, preferred: owner });
    if (owner === "projects") requestActivityLocate(local.id);
  }, [owner]);

  // 注册后可以在同一轮同步激活，不能等下一次 React 渲染才识别新标识。
  const activate = useRef<(id: string, current: ActivityContribution[]) => boolean>(() => false);
  useLayoutEffect(() => {
    activate.current = (id, current) => {
      const next = migrateActivities(saved, current);
      if (next.hidden.includes(id)) return false;
      save({ ...next, preferred: id });
      return true;
    };
  });
  useEffect(() => {
    if (!editable || typeof window === "undefined") return;
    let current: ActivityContribution[] = [];
    return subscribeActivityTabs(
      (next) => {
        current = next;
        setTabs(next);
        const present = new Set(["projects", "bots", ...next.map((tab) => tab.id)]);
        setVisited((previous) => new Set([...previous].filter((id) => present.has(id))));
      },
      (id) => activate.current(id, current),
    );
  }, [editable]);

  useEffect(() => {
    if (settings.status === "ready" && !enabled && saved.preferred === "bots") {
      save({ ...saved, preferred: selected });
    }
    setVisited((previous) => (previous.has(selected) ? previous : new Set(previous).add(selected)));
  }, [selected, saved, enabled, settings.status]);

  return (
    <View
      ref={root}
      style={{
        flex: 1,
        minHeight: 0,
        flexDirection: "row",
        backgroundColor: theme.colors.surface0,
      }}
    >
      <ActivityRail
        items={ordered.map((id) => items.get(id)!)}
        visibleIds={visible}
        selectedId={selected}
        theme={theme}
        editable={editable}
        onSelect={(id, options) => select(id, { navigate: options?.navigate, reason: "click" })}
        onSelectOnly={sync ? (id) => select(id, { navigate: false }) : undefined}
        menuFooter={
          canBind
            ? (item) => (
                <ShortcutEditor key={item.id} tab={item} bindings={bindings} theme={theme} />
              )
            : undefined
        }
        onToggle={toggle}
        onMove={(id, target) =>
          save({ ...preferences, ...moveActivity(available, preferences, id, target) })
        }
        onReset={() => save({ preferred: selected, order: [], hidden: [] })}
      />
      {editable && client ? (
        <ActivityCommands
          client={client}
          shortcuts={bindings.shortcuts}
          onShortcutError={bindings.onShortcutError}
          items={visible.map((id) => items.get(id)!)}
          selectedId={selected}
          onSelect={(id) => select(id, { reason: "command" })}
        />
      ) : null}
      {available.map((id) => {
        if (id !== selected && !visited.has(id)) return null;
        const tab = tabs.find((t) => t.id === id);
        return (
          <View
            key={id}
            testID={"view-" + id}
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              display: id === selected ? "flex" : "none",
            }}
          >
            {tab && dismiss ? (
              <ExtensionPanel
                component={tab.Component}
                theme={theme}
                layout={layout}
                dismiss={dismiss}
              />
            ) : id === "bots" ? (
              <BotsSurface
                sidebarOnly
                host={local}
                layout={layout}
                theme={theme}
                navigation={props.navigation}
                params={{}}
                openScreen={props.open}
              />
            ) : (
              props.children
            )}
          </View>
        );
      })}
    </View>
  );
}
