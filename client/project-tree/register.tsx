import {
  getPaseoClient,
  useHosts,
  type PluginClientContext,
  type PluginScreenProps,
  type PluginSidebarItemProps,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { settingsRpc } from "@getpaseo/plugin";
import { SidebarRow, Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { catalogCacheSchema, createCatalog, readHostCatalog } from "./catalog";
import { activeWorkspaceFromLocation, mountProjectSidebar, renderProjectSidebar } from "../web";
import { loadDevicePreferences, readDevicePreference, writeDevicePreference } from "./device";
import { tr, useLocale } from "../i18n";
import { subscribeLocale } from "../chat-view/locale";
import {
  changeProjectTree,
  DEFAULT_PROJECT_TREE_VIEW_NAME,
  readProjectTree,
  projectTreeSettings,
  projectTreeViewName,
} from "../../shared/project-tree/contracts";
import { createWorkbenchSync } from "./sync";
import { registerWorkbench } from "../workbench/register";
import { useWorkbenchModel } from "../workbench/data";
import { groupLabel, projectsInGroup } from "../workbench/groups";
import type { WorkbenchProject } from "../workbench/types";
import { allSidebarSnapshot, groupSidebarSnapshot } from "./group-projection";
import { mountSidebarViewSwitcher } from "./view-switcher";
import { useKnowledgeSpaceHeader } from "../workbench/knowledge-space";
import { ActivitySidebar } from "./activity-sidebar";
import { NavigationView } from "./navigation-view";
import { FOCUS_SEARCH_ACTION } from "./navigation-controls";
import {
  clearNavigationMemoryContext,
  navigationCollapsedKey,
  readSidebarTrial,
  subscribeSidebarTrial,
} from "./navigation-device";

export function registerProjectTree(client: PluginClientContext) {
  const catalog = createCatalog();
  let sourceId: string | null = null;
  const preferenceKey = (key: string) => `${sourceId}.${key}`;
  let cachedTree = catalog.read().tree;
  let cachedCatalogs = catalog.read().catalogs;
  let cacheScheduled = false;
  const removeCache = catalog.subscribe(() => {
    const snapshot = catalog.read();
    if (
      !sourceId ||
      !snapshot.initialized ||
      (snapshot.tree === cachedTree && snapshot.catalogs === cachedCatalogs) ||
      cacheScheduled
    )
      return;
    cacheScheduled = true;
    queueMicrotask(() => {
      cacheScheduled = false;
      if (stopped || !sourceId) return;
      const { tree, catalogs } = catalog.read();
      if (tree === cachedTree && catalogs === cachedCatalogs) return;
      writeDevicePreference(preferenceKey("cache"), JSON.stringify({ tree, catalogs }));
      cachedTree = tree;
      cachedCatalogs = catalogs;
    });
  });
  let mode: "custom" | "native" = "custom";
  const listeners = new Set<() => void>();
  const collapsed = new Set<string>();
  let viewName = DEFAULT_PROJECT_TREE_VIEW_NAME;
  let configuration: Promise<void> | null = null;
  function configureSource(id: string) {
    if (configuration && sourceId === id) return configuration;
    sourceId = id;
    sync.reset();
    collapsed.clear();
    configuration = (async () => {
      await loadDevicePreferences([
        ...["cache", "navigationView", "collapsed"].map(preferenceKey),
        navigationCollapsedKey(id, "expanded-pins"),
      ]);
      if (stopped || sourceId !== id) return;
      mode =
        readDevicePreference(preferenceKey("navigationView")) === "native" ? "native" : "custom";
      let cached: ReturnType<typeof catalogCacheSchema.parse> | undefined;
      try {
        cached = catalogCacheSchema.parse(
          JSON.parse(readDevicePreference(preferenceKey("cache")) ?? "null"),
        );
      } catch {
        /* A fresh device has no catalog yet. */
      }
      try {
        const saved: unknown = JSON.parse(readDevicePreference(preferenceKey("collapsed")) ?? "[]");
        if (Array.isArray(saved))
          for (const key of saved) if (typeof key === "string") collapsed.add(key);
      } catch {
        /* Ignore stale device preferences. */
      }
      catalog.restore(cached);
      for (const listener of listeners) listener();
    })();
    return configuration;
  }
  function selectNavigation(view: "workbench" | "native") {
    mode = view === "native" ? "native" : "custom";
    if (sourceId) writeDevicePreference(preferenceKey("navigationView"), view);
    for (const listener of listeners) listener();
  }
  const subscribeMode = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const cleanups = new Set<() => void>();
  const sync = createWorkbenchSync(catalog, {
    readTree: () => client.rpc(readProjectTree, {}),
    changeTree: (revision, command) => client.rpc(changeProjectTree, { revision, command }),
    readHost: (serverId, demand) => readHostCatalog(getPaseoClient(serverId), serverId, demand),
    sessionDemand: () => new Map(),
  });
  const refreshCatalog = () => sync.refresh();
  function useCatalog(configurationHost: string, demand: boolean | "all" = false) {
    const hosts = useHosts();
    const signature = JSON.stringify(hosts);
    useEffect(() => {
      sync.hosts(hosts);
      let alive = true;
      let release: (() => void) | undefined;
      void configureSource(configurationHost)
        .then(() => {
          if (!alive || stopped) return;
          release = sync.acquire(demand);
        })
        .catch((error: unknown) => {
          if (alive)
            catalog.connection(false, error instanceof Error ? error.message : String(error));
        });
      const stop = () => {
        alive = false;
        release?.();
        cleanups.delete(stop);
      };
      cleanups.add(stop);
      return stop;
      // Host summaries are immutable values; avoid restarting demand for a new array identity.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [signature, configurationHost, demand]);
    return useSyncExternalStore(catalog.subscribe, catalog.read, catalog.read);
  }
  function Sidebar(props: PluginSidebarItemProps) {
    useLocale();
    const snapshot = useCatalog(props.host.id, props.layout.platform === "web");
    const model = useWorkbenchModel(client, props, snapshot, refreshCatalog);
    useKnowledgeSpaceHeader(client, model.ai);
    const latestModel = useRef(model);
    latestModel.current = model;
    const displayBusy = useRef(false);
    const [displayPending, setDisplayPending] = useState(false),
      [displayError, setDisplayError] = useState("");
    const [sidebarScope, setSidebarScope] = useState<"all" | "groups">("all");
    const allExpanded = useRef(new Set<string>());
    const allManuallyCollapsed = useRef(new Set<string>());
    const selectedMode = useSyncExternalStore(
      subscribeMode,
      () => mode,
      () => mode,
    );
    const shell = useRef<View>(null);
    const projectSlot = useRef<View>(null);
    const nonSystemProjects = model.projects.filter((project) => !project.system);
    const projected =
      sidebarScope === "all"
        ? allSidebarSnapshot(snapshot, model.projects)
        : groupSidebarSnapshot(snapshot, model.preferences, model.projects);
    const activeWorkspace = activeWorkspaceFromLocation();
    const activeAllProjectNodeId = (() => {
      if (!activeWorkspace) return null;
      const hostCatalog = snapshot.catalogs[activeWorkspace.serverId];
      const workspace = hostCatalog?.workspaces.find((w) => w.id === activeWorkspace.workspaceId);
      if (!workspace) return null;
      const owner = nonSystemProjects.find((project) =>
        project.instances.some(
          (instance) =>
            instance.serverId === workspace.serverId && instance.projectId === workspace.projectId,
        ),
      );
      return owner ? JSON.stringify(["all-project", owner.id]) : null;
    })();
    const effectiveCollapsed =
      sidebarScope === "all"
        ? new Set(
            projected.tree.nodes
              .filter(
                (node) =>
                  node.kind === "project" &&
                  !allExpanded.current.has(node.id) &&
                  !(
                    node.id === activeAllProjectNodeId && !allManuallyCollapsed.current.has(node.id)
                  ),
              )
              .map((node) => node.id),
          )
        : collapsed;
    const mounted = useRef<ReturnType<typeof mountProjectSidebar> | null>(null);
    const selector = useRef<ReturnType<typeof mountSidebarViewSwitcher> | null>(null);
    const selectorOptions = {
      view: selectedMode === "native" ? ("native" as const) : ("workbench" as const),
      theme: props.theme,
      select: selectNavigation,
    };
    const render = (container: Parameters<typeof renderProjectSidebar>[0]) =>
      renderProjectSidebar(container, {
        snapshot: { ...projected, organizationError: displayError || projected.organizationError },
        theme: props.theme,
        readOnly: true,
        knowledgeSpace: {
          open: () => props.openScreen({ screenId: "workbench", params: { page: "ai" } }),
        },
        scope: {
          active: sidebarScope,
          allCount: nonSystemProjects.length,
          select: (next) => setSidebarScope(next),
        },
        collapsed: effectiveCollapsed,
        viewName: tr("工作台视图"),
        projectSourceId: (id) => projected.projectSources.get(id) ?? id,
        groupDisplay(id) {
          const groupId = projected.groupIds.get(id),
            group = model.preferences.tabs.find((tab) => tab.id === groupId);
          if (!group) return;
          return {
            workspacesOnly: !!group.workspacesOnly,
            disabled: !model.editable || displayPending,
            toggle() {
              if (displayBusy.current) return;
              const current = latestModel.current,
                selected = current.preferences.tabs.find((tab) => tab.id === groupId);
              if (!selected) return;
              displayBusy.current = true;
              setDisplayPending(true);
              setDisplayError("");
              void current
                .savePreferences({
                  tabs: current.preferences.tabs.map((tab) =>
                    tab.id === groupId ? { ...tab, workspacesOnly: !selected.workspacesOnly } : tab,
                  ),
                })
                .catch((error) => setDisplayError(String(error)))
                .finally(() => {
                  displayBusy.current = false;
                  setDisplayPending(false);
                });
            },
          };
        },
        toggle(id) {
          if (sidebarScope === "all") {
            const currentlyCollapsed = effectiveCollapsed.has(id);
            if (currentlyCollapsed) {
              allExpanded.current.add(id);
              allManuallyCollapsed.current.delete(id);
            } else {
              allExpanded.current.delete(id);
              if (id === activeAllProjectNodeId) allManuallyCollapsed.current.add(id);
            }
            mounted.current?.update(render);
            return;
          }
          if (collapsed.has(id)) collapsed.delete(id);
          else collapsed.add(id);
          writeDevicePreference(preferenceKey("collapsed"), JSON.stringify([...collapsed]));
          mounted.current?.update(render);
        },
        open(workspace) {
          props.openScreen({
            screenId: "project-tree",
            params: { serverId: workspace.serverId, workspaceId: workspace.id },
          });
        },
        native() {
          selectNavigation("native");
        },
        renameWorkspace(workspace) {
          props.openScreen({
            screenId: "project-tree",
            params: {
              serverId: workspace.serverId,
              renameWorkspaceId: workspace.id,
              name: workspace.name,
              intent: String(Date.now()),
            },
          });
        },
      });
    useEffect(() => {
      if (props.layout.platform !== "web" || !snapshot.initialized) return;
      const mount = mountProjectSidebar(render, () => ({
          shell: shell.current,
          slot: projectSlot.current,
        })),
        bar = mountSidebarViewSwitcher(selectorOptions);
      mounted.current = mount;
      selector.current = bar;
      const cleanup = () => {
        mount.dispose();
        bar.dispose();
        mounted.current = null;
        selector.current = null;
        cleanups.delete(cleanup);
      };
      cleanups.add(cleanup);
      return cleanup;
    }, [props.layout.platform, snapshot.initialized]);
    const renderRef = useRef(render);
    const selectorRef = useRef(selectorOptions);
    renderRef.current = render;
    selectorRef.current = selectorOptions;
    useEffect(() => {
      mounted.current?.setEnabled(selectedMode === "custom");
      mounted.current?.update(renderRef.current);
      selector.current?.update(selectorRef.current);
    }, [
      selectedMode,
      sidebarScope,
      projected,
      effectiveCollapsed,
      displayError,
      displayPending,
      props.theme,
      model.editable,
      model.preferences,
      viewName,
    ]);
    if (props.layout.platform === "web") {
      if (!snapshot.initialized || selectedMode !== "custom") return null;
      return (
        <View style={{ display: "none" }}>
          <View ref={shell} collapsable={false} style={{ flex: 1, minHeight: 0 }}>
            <ActivitySidebar
              local={props.host}
              theme={props.theme}
              layout={props.layout}
              open={props.openScreen}
            >
              <View ref={projectSlot} collapsable={false} style={{ flex: 1, minHeight: 0 }} />
            </ActivitySidebar>
          </View>
        </View>
      );
    }
    return (
      <SidebarRow
        icon="FolderTree"
        label={tr(selectedMode === "native" ? "原生视图" : "工作台视图")}
        onPress={() => props.openScreen({ screenId: "project-tree" })}
      />
    );
  }
  function WorkspaceRename({
    serverId,
    workspaceId,
    name,
    theme,
  }: {
    serverId: string;
    workspaceId: string;
    name: string;
    theme: PluginScreenProps["theme"];
  }) {
    const [title, setTitle] = useState(name);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const colors = theme.colors;
    const close = () => client.openScreen({ screenId: "project-tree" });
    const save = async () => {
      if (!title.trim() || pending) return;
      setPending(true);
      setError("");
      try {
        const api = getPaseoClient(serverId);
        await api.workspaces.ref(workspaceId).setTitle(title.trim());
        catalog.update(serverId, await readHostCatalog(api, serverId));
        close();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setPending(false);
      }
    };
    return (
      <View style={{ padding: 24, gap: 16, backgroundColor: colors.surface0, flex: 1 }}>
        <Text style={{ color: colors.foreground, fontSize: 20 }}>{tr("重命名 workspace")}</Text>
        <TextInput
          accessibilityLabel={tr("工作区名称")}
          value={title}
          onChangeText={setTitle}
          editable={!pending}
          onSubmitEditing={() => {
            void save();
          }}
          style={{
            color: colors.foreground,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 6,
            padding: 10,
          }}
        />
        {error ? <Text style={{ color: colors.foreground }}>{error}</Text> : null}
        <View style={{ flexDirection: "row", gap: 20 }}>
          <Pressable
            disabled={pending || !title.trim()}
            onPress={() => {
              void save();
            }}
          >
            <Text style={{ color: colors.accent }}>{tr("保存名称")}</Text>
          </Pressable>
          <Pressable disabled={pending} onPress={close}>
            <Text style={{ color: colors.foregroundMuted }}>{tr("取消")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  function Screen(props: PluginScreenProps) {
    useLocale();
    const snapshot = useCatalog(props.host.id);
    const model = useWorkbenchModel(client, props, snapshot, refreshCatalog);
    const selectedMode = useSyncExternalStore(
      subscribeMode,
      () => mode,
      () => mode,
    );
    const [menuGroup, setMenuGroup] = useState<string | null>(null);
    const [displayPending, setDisplayPending] = useState(false);
    const [screenScope, setScreenScope] = useState<"all" | "groups">("all");
    const [closed, setClosed] = useState(new Set<string>());
    const [allOpened, setAllOpened] = useState(new Set<string>());
    const [error, setError] = useState("");
    const nonSystemProjects = model.projects.filter((project) => !project.system);
    const { serverId, workspaceId, agentId } = props.params;
    useEffect(() => {
      try {
        if (serverId && agentId) props.navigation?.openAgent({ serverId, agentId });
        else if (serverId && workspaceId)
          props.navigation?.openWorkspace({ serverId, workspaceId });
      } catch (cause) {
        setError(String(cause));
      }
    }, [serverId, workspaceId, agentId]);
    if (serverId && props.params.renameWorkspaceId)
      return (
        <WorkspaceRename
          key={props.params.intent}
          serverId={serverId}
          workspaceId={props.params.renameWorkspaceId}
          name={props.params.name ?? ""}
          theme={props.theme}
        />
      );
    const colors = props.theme.colors;
    const renderWorkspaces = (project: WorkbenchProject, key: string) =>
      model.workspaces
        .filter((workspace) =>
          project.workspaceRefs
            ? project.workspaceRefs.some(
                (ref) => ref.serverId === workspace.serverId && ref.id === workspace.id,
              )
            : project.instances.some(
                (instance) =>
                  instance.serverId === workspace.serverId &&
                  instance.projectId === workspace.projectId,
              ),
        )
        .map((workspace) => (
          <Pressable
            key={JSON.stringify([key, workspace.serverId, workspace.id])}
            disabled={
              !props.navigation ||
              !model.hosts.some(
                (host) =>
                  host.id === workspace.serverId &&
                  (host.status === "online" || host.status === "connected"),
              )
            }
            onPress={() =>
              props.navigation?.openWorkspace({
                serverId: workspace.serverId,
                workspaceId: workspace.id,
              })
            }
            style={{ padding: 10 }}
          >
            <Text style={{ color: colors.foreground }}>{workspace.name}</Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              {model.hosts.find((host) => host.id === workspace.serverId)?.name}
            </Text>
          </Pressable>
        ));
    const renderProject = (project: WorkbenchProject, key: string) => (
      <View key={key} style={{ gap: 6 }}>
        <Pressable
          onPress={() =>
            setClosed((previous) => {
              const next = new Set(previous);
              if (next.has(key)) next.delete(key);
              else next.add(key);
              return next;
            })
          }
        >
          <Text style={{ color: colors.foreground, fontSize: 16 }}>
            {closed.has(key) ? "›" : "⌄"} {project.name}
          </Text>
        </Pressable>
        {!closed.has(key) && renderWorkspaces(project, key)}
      </View>
    );
    const projects = (
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.surface0 }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
      >
        <View style={{ flexDirection: "row", gap: 6 }}>
          {(
            [
              ["workbench", "工作台视图"],
              ["native", "原生视图"],
            ] as const
          ).map(([view, name]) => (
            <Pressable
              key={view}
              accessibilityRole="button"
              accessibilityLabel={tr(name)}
              onPress={() => selectNavigation(view)}
              style={{
                flex: 1,
                padding: 10,
                borderRadius: 8,
                backgroundColor:
                  (view === "native") === (selectedMode === "native")
                    ? colors.surface2
                    : colors.surface1,
              }}
            >
              <Text style={{ color: colors.foreground }}>{tr(name)}</Text>
            </Pressable>
          ))}
        </View>
        {selectedMode === "custom" && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("知行空间")}
            onPress={() => client.openScreen({ screenId: "workbench", params: { page: "ai" } })}
            style={{ padding: 12, borderRadius: 8, backgroundColor: colors.surface1 }}
          >
            <Text style={{ color: colors.foreground, fontWeight: "600" }}>{tr("知行空间")}</Text>
          </Pressable>
        )}
        {selectedMode === "custom" && (
          <View style={{ flexDirection: "row", gap: 6 }}>
            {(
              [
                ["all", tr("全部项目 {0}", { "0": nonSystemProjects.length })],
                ["groups", tr("分组")],
              ] as const
            ).map(([scopeId, label]) => (
              <Pressable
                key={scopeId}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected: screenScope === scopeId }}
                onPress={() => setScreenScope(scopeId)}
                style={{
                  flex: 1,
                  padding: 8,
                  borderRadius: 8,
                  backgroundColor: screenScope === scopeId ? colors.surface2 : colors.surface1,
                }}
              >
                <Text style={{ color: colors.foreground, textAlign: "center" }}>{label}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {error && <Text style={{ color: colors.statusDanger }}>{error}</Text>}
        {selectedMode === "native"
          ? model.nativeProjects.map((project) => renderProject(project, project.id))
          : screenScope === "all"
            ? nonSystemProjects.map((project) => {
                const key = JSON.stringify(["all-project", project.id]);
                const isActiveOwner = Boolean(
                  serverId &&
                  workspaceId &&
                  model.workspaces.some(
                    (w) =>
                      w.serverId === serverId &&
                      w.id === workspaceId &&
                      project.instances.some(
                        (instance) =>
                          instance.serverId === w.serverId && instance.projectId === w.projectId,
                      ),
                  ),
                );
                const expanded = allOpened.has(key) || (isActiveOwner && !closed.has(key));
                return (
                  <View key={key} style={{ gap: 6 }}>
                    <Pressable
                      onPress={() => {
                        if (expanded) {
                          setAllOpened((previous) => {
                            const next = new Set(previous);
                            next.delete(key);
                            return next;
                          });
                          if (isActiveOwner) {
                            setClosed((previous) => new Set(previous).add(key));
                          }
                        } else {
                          setAllOpened((previous) => new Set(previous).add(key));
                          setClosed((previous) => {
                            const next = new Set(previous);
                            next.delete(key);
                            return next;
                          });
                        }
                      }}
                    >
                      <Text style={{ color: colors.foreground, fontSize: 16 }}>
                        {expanded ? "⌄" : "›"} {project.name}
                      </Text>
                    </Pressable>
                    {expanded && renderWorkspaces(project, key)}
                  </View>
                );
              })
            : model.preferences.tabs
                .filter((group) => group.id !== "all")
                .map((group) => {
                  const key = JSON.stringify(["workbench-group", group.id]);
                  const members = projectsInGroup(model.projects, group);
                  return (
                    <View key={key} style={{ gap: 8 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <Pressable
                          style={{ flex: 1 }}
                          onPress={() =>
                            setClosed((previous) => {
                              const next = new Set(previous);
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            })
                          }
                        >
                          <Text style={{ color: colors.foreground, fontSize: 17 }}>
                            {closed.has(key) ? "›" : "⌄"} {groupLabel(group)} ({members.length})
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityLabel={`${tr("分组操作")} · ${groupLabel(group)}`}
                          onPress={() => setMenuGroup(menuGroup === group.id ? null : group.id)}
                        >
                          <Icon name="MoreHorizontal" size={18} color={colors.foregroundMuted} />
                        </Pressable>
                      </View>
                      {menuGroup === group.id && (
                        <Pressable
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: !!group.workspacesOnly }}
                          disabled={displayPending || !model.editable}
                          style={{ padding: 10, backgroundColor: colors.surface1 }}
                          onPress={() => {
                            setDisplayPending(true);
                            setError("");
                            setMenuGroup(null);
                            void model
                              .savePreferences({
                                tabs: model.preferences.tabs.map((tab) =>
                                  tab.id === group.id
                                    ? { ...tab, workspacesOnly: !group.workspacesOnly }
                                    : tab,
                                ),
                              })
                              .catch((error) => setError(String(error)))
                              .finally(() => setDisplayPending(false));
                          }}
                        >
                          <Text style={{ color: colors.foreground }}>
                            {group.workspacesOnly ? "✓ " : ""}
                            {tr("只显示工作空间")}
                          </Text>
                        </Pressable>
                      )}
                      {!closed.has(key) && (
                        <View style={{ paddingLeft: 14, gap: 10 }}>
                          {members.map((project) =>
                            group.workspacesOnly ? (
                              <View key={project.id}>
                                {renderWorkspaces(project, JSON.stringify([group.id, project.id]))}
                              </View>
                            ) : (
                              renderProject(project, JSON.stringify([group.id, project.id]))
                            ),
                          )}
                        </View>
                      )}
                    </View>
                  );
                })}
      </ScrollView>
    );
    if (selectedMode === "native") return projects;
    return (
      <ActivitySidebar
        layout={props.layout}
        local={props.host}
        navigation={props.navigation}
        theme={props.theme}
        open={(input) => void client.openScreen(input)}
      >
        {projects}
      </ActivitySidebar>
    );
  }
  let configurationHost: string | null = null;
  let configurationLabel = "";
  let trialCleanup: (() => void) | null = null;
  let trialEnabled = false;

  async function resolveConfigurationHost(): Promise<string | null> {
    if (configurationHost) return configurationHost;
    if (sourceId) {
      configurationHost = sourceId;
      return configurationHost;
    }
    try {
      const result = await (
        client as unknown as {
          paseo?: { hosts?: { list(): Promise<{ self?: { serverId?: string; label?: string } }> } };
        }
      ).paseo?.hosts?.list?.();
      if (result?.self?.serverId) {
        configurationHost = result.self.serverId;
        configurationLabel = result.self.label || result.self.serverId;
        return configurationHost;
      }
    } catch {
      /* 未解析时保留旧入口 */
    }
    return null;
  }

  function bindTrialSubscription(hostId: string) {
    if (trialCleanup) return;
    trialEnabled = readSidebarTrial(hostId);
    trialCleanup = subscribeSidebarTrial(hostId, () => {
      const nextTrial = readSidebarTrial(hostId);
      if (nextTrial === trialEnabled) return;
      trialEnabled = nextTrial;
      if (!trialEnabled) clearNavigationMemoryContext(hostId);
      if (enabled && !stopped) void applyRegistrations();
    });
  }

  function BoundView(props: PluginSidebarViewProps) {
    useLocale();
    const hostId = configurationHost!;
    const snapshot = useCatalog(hostId, false);
    const model = useWorkbenchModel(
      client,
      { host: { id: hostId, label: configurationLabel || hostId } },
      snapshot,
      refreshCatalog,
    );
    useKnowledgeSpaceHeader(client, model.ai);
    return (
      <ActivitySidebar
        layout={props.layout}
        local={{ id: hostId, label: configurationLabel || hostId }}
        theme={props.theme}
        open={(input) => {
          void client.openScreen(input);
          props.dismiss();
        }}
      >
        <NavigationView
          {...props}
          configurationHost={hostId}
          model={model}
          snapshot={snapshot}
          client={client}
        />
      </ActivitySidebar>
    );
  }

  const registerCommon = () => [
    registerWorkbench(client, (props) =>
      useWorkbenchModel(client, props, useCatalog(props.host.id, "all"), refreshCatalog),
    ),
    client.addScreen({ id: "project-tree", title: viewName, Component: Screen }),
  ];

  /**
   * 「聚焦侧栏搜索」动作与默认快捷键 Shift+Cmd/Ctrl+S：由已挂载的导航视图通过 useActionHandler 处理，
   * 侧栏未挂载时不做任何事。旧版 Paseo 缺少该能力时静默跳过。
   */
  const registerFocusSearch = () => {
    const cleanups: Array<() => void | Promise<void>> = [];
    if (typeof client.addAction !== "function" || typeof client.addKeybinding !== "function")
      return cleanups;
    try {
      cleanups.push(
        client.addAction({ id: FOCUS_SEARCH_ACTION, title: tr("聚焦侧栏搜索"), context: "global" }),
      );
      cleanups.push(client.addKeybinding({ action: FOCUS_SEARCH_ACTION, combo: "Mod+Shift+S" }));
    } catch {
      /* 快捷键不可用时不影响侧栏 */
    }
    return cleanups;
  };

  const registerSidebar = () => {
    const canUseSdkView =
      trialEnabled && Boolean(configurationHost) && typeof client.addSidebarView === "function";
    if (canUseSdkView) {
      try {
        return [
          client.addSidebarView({
            id: "workbench-navigation",
            title: viewName,
            Component: BoundView,
          }),
          ...registerFocusSearch(),
        ];
      } catch {
        /* 失败时回退旧入口 */
      }
    }
    return [
      client.addSidebarHeaderItem({
        id: "project-tree",
        title: viewName,
        Component: Sidebar,
      }),
    ];
  };

  let registrations: Array<() => void | Promise<void>> = [];
  let registrationChain = Promise.resolve();
  let registrationEpoch = 0;
  let enabled = false;
  let registeredViewName = viewName;
  let registeredTrial = false;
  let stopped = false;
  let settingsTimer: ReturnType<typeof setTimeout> | undefined;

  function applyRegistrations() {
    const epoch = ++registrationEpoch;
    const run = async () => {
      const previous = registrations;
      registrations = [];
      for (const remove of previous) await remove();
      if (stopped || !enabled || epoch !== registrationEpoch) {
        if (!enabled || stopped) registeredTrial = false;
        return;
      }
      registrations = [...registerCommon(), ...registerSidebar()];
      registeredViewName = viewName;
      registeredTrial = trialEnabled;
    };
    const next = registrationChain.then(run, run);
    registrationChain = next;
    return next;
  }

  async function refreshSettings() {
    try {
      const settings = await client.rpc(settingsRpc(projectTreeSettings.id).read, {});
      if (stopped) return;
      const values =
        settings.status === "ready" ? projectTreeSettings.schema.parse(settings.values) : null;
      const next = values?.enabled ?? false;
      const nextViewName = projectTreeViewName(values?.viewName);
      if (values && nextViewName !== viewName) {
        viewName = nextViewName;
        for (const listener of listeners) listener();
      }
      if (next) {
        const hostId = await resolveConfigurationHost();
        if (hostId && !stopped) bindTrialSubscription(hostId);
      }
      if (
        next !== enabled ||
        (enabled && (viewName !== registeredViewName || trialEnabled !== registeredTrial))
      ) {
        enabled = next;
        sync.setEnabled(next);
        await applyRegistrations();
      }
    } catch {
      /* Keep the last view while its configuration Host reconnects. */
    } finally {
      if (!stopped)
        settingsTimer = setTimeout(() => {
          void refreshSettings();
        }, 2000);
    }
  }
  void refreshSettings();
  const localeCleanup = subscribeLocale(() => {
    if (enabled && !stopped) void applyRegistrations();
  });
  return async () => {
    stopped = true;
    sync.dispose();
    clearTimeout(settingsTimer);
    trialCleanup?.();
    trialCleanup = null;
    if (configurationHost) clearNavigationMemoryContext(configurationHost);
    localeCleanup();
    removeCache();
    for (const cleanup of cleanups) cleanup();
    registrationEpoch += 1;
    await registrationChain;
    const previous = registrations;
    registrations = [];
    for (const remove of previous) await remove();
  };
}
