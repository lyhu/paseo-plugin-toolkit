import {
  getPaseoClient,
  useHosts,
  usePaseo,
  useSettings,
  useWorkspaces,
  type PluginClientContext,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import {
  Component,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Pressable, Text, View } from "react-native";
import { BOT_LABEL, botSettings } from "../../shared/bots/bot";
import { observeAgents } from "../agent-directory";
import { bucket, isVisibleSidebarAgent, workspaceKey } from "./agent-state";
import { toolkitSettings } from "../../shared/settings/plugin";
import { subscribeActivityTabs } from "../activity-tabs/registry";
import type { ActivityContribution, ActivityViewProps } from "../activity-tabs/sdk";
import { BotsSurface } from "../bots/BotsSurface";
import { attachBotSidebar } from "../bots/sidebar-state";
import { tr } from "../i18n";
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

export type { ActivityContribution } from "../activity-tabs/sdk";

type Props = Pick<PluginScreenProps, "theme" | "layout" | "navigation"> & {
  local: PluginScreenProps["host"];
  open: PluginScreenProps["openScreen"];
  dismiss?: ActivityViewProps["dismiss"];
  client?: PluginClientContext;
  children: ReactNode;
};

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
  const workspaces = useWorkspaces({
    where: (workspace) =>
      !workspace.background && !workspace.archivingAt && workspace.projectId !== null,
  });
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
  useEffect(() => {
    const totals = { bots: 0, projects: 0 };
    setCounts({ ...totals });
    const visible = new Set(JSON.parse(visibleWorkspaces) as string[]);
    const activeBotIds = new Set(JSON.parse(activeBots) as string[]);
    function watch(api: ReturnType<typeof getPaseoClient>, hostId: string) {
      const unread = new Map<string, keyof typeof totals>();
      function update(id: string, next?: keyof typeof totals) {
        const previous = unread.get(id);
        if (previous === next) return;
        if (previous) totals[previous]--;
        if (next) {
          unread.set(id, next);
          totals[next]++;
        } else unread.delete(id);
        setCounts({ ...totals });
      }
      return observeAgents(api, {
        upsert(agent) {
          if (agent.archivedAt || bucket(agent) !== "finished") return update(agent.id);
          const botId = agent.labels?.[BOT_LABEL];
          if (botId) return update(agent.id, activeBotIds.has(botId) ? "bots" : undefined);
          update(
            agent.id,
            isVisibleSidebarAgent(agent) &&
              !!agent.workspaceId &&
              visible.has(workspaceKey(hostId, agent.workspaceId))
              ? "projects"
              : undefined,
          );
        },
        remove: (id) => update(id),
        reset() {
          for (const category of unread.values()) totals[category]--;
          unread.clear();
          setCounts({ ...totals });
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
    return () => stops.forEach((stop) => stop());
  }, [activeBots, local, localId, remoteIds, visibleWorkspaces]);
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

  function select(id: string) {
    if (!visible.includes(id)) return;
    if (!editable && id === selected) return;
    save({
      ...preferences,
      preferred: id,
      hidden: preferences.hidden.includes(id)
        ? preferences.hidden.filter((hidden) => hidden !== id)
        : preferences.hidden,
    });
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
        onSelect={select}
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
          onSelect={select}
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
