import {
  getPaseoClient,
  type PluginClientContext,
  type PluginScreenProps,
  type PluginSidebarItemProps,
} from "@getpaseo/plugin/client";
import { Icon, SidebarRow } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { readHostCatalog, type CatalogSnapshot, type createCatalog } from "./catalog";
import { activeWorkspaceFromLocation, mountProjectSidebar, renderProjectSidebar } from "../web";
import { tr, useLocale } from "../i18n";
import { useWorkbenchModel } from "../workbench/data";
import {
  groupLabel,
  nonAllGroups,
  projectsInGroup,
  toggleGroupWorkspacesOnlyTabs,
} from "../workbench/groups";
import type { WorkbenchProject } from "../workbench/types";
import { allSidebarSnapshot, groupSidebarSnapshot } from "./group-projection";
import { mountSidebarViewSwitcher } from "./view-switcher";
import { useKnowledgeSpaceHeader } from "../workbench/knowledge-space";
import { ActivitySidebar } from "./activity-sidebar";

export interface LegacySidebarProps {
  props: PluginSidebarItemProps;
  client: PluginClientContext;
  snapshot: CatalogSnapshot;
  selectedMode: "custom" | "native";
  collapsed: Set<string>;
  viewName: string;
  refreshCatalog: () => Promise<void>;
  selectNavigation: (view: "workbench" | "native") => void;
  persistCollapsed: () => void;
  addCleanup: (cleanup: () => void) => () => void;
}

export function LegacySidebar({
  props,
  client,
  snapshot,
  selectedMode,
  collapsed,
  viewName,
  refreshCatalog,
  selectNavigation,
  persistCollapsed,
  addCleanup,
}: LegacySidebarProps) {
  useLocale();
  const model = useWorkbenchModel(client, props, snapshot, refreshCatalog);
  useKnowledgeSpaceHeader(client, model.ai);
  const latestModel = useRef(model);
  latestModel.current = model;
  const displayBusy = useRef(false);
  const [displayPending, setDisplayPending] = useState(false);
  const [displayError, setDisplayError] = useState("");
  const [sidebarScope, setSidebarScope] = useState<"all" | "groups">("all");
  const allExpanded = useRef(new Set<string>());
  const allManuallyCollapsed = useRef(new Set<string>());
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
        const groupId = projected.groupIds.get(id);
        const group = model.preferences.tabs.find((tab) => tab.id === groupId);
        if (!group || !groupId) return;
        return {
          workspacesOnly: !!group.workspacesOnly,
          disabled: !model.editable || displayPending,
          toggle() {
            if (displayBusy.current) return;
            const current = latestModel.current;
            const tabs = toggleGroupWorkspacesOnlyTabs(current.preferences.tabs, groupId);
            if (!tabs) return;
            displayBusy.current = true;
            setDisplayPending(true);
            setDisplayError("");
            void current
              .savePreferences({ tabs })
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
        persistCollapsed();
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
    }));
    const bar = mountSidebarViewSwitcher(selectorOptions);
    mounted.current = mount;
    selector.current = bar;
    const cleanup = () => {
      mount.dispose();
      bar.dispose();
      mounted.current = null;
      selector.current = null;
    };
    return addCleanup(cleanup);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  client,
  catalog,
  serverId,
  workspaceId,
  name,
  theme,
}: {
  client: PluginClientContext;
  catalog: ReturnType<typeof createCatalog>;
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

export function LegacyProjectTreeScreen({
  props,
  client,
  catalog,
  snapshot,
  selectedMode,
  refreshCatalog,
  selectNavigation,
}: {
  props: PluginScreenProps;
  client: PluginClientContext;
  catalog: ReturnType<typeof createCatalog>;
  snapshot: CatalogSnapshot;
  selectedMode: "custom" | "native";
  refreshCatalog: () => Promise<void>;
  selectNavigation: (view: "workbench" | "native") => void;
}) {
  useLocale();
  const model = useWorkbenchModel(client, props, snapshot, refreshCatalog);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId, workspaceId, agentId]);
  if (serverId && props.params.renameWorkspaceId)
    return (
      <WorkspaceRename
        key={props.params.intent}
        client={client}
        catalog={catalog}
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
          : nonAllGroups(model.preferences.tabs).map((group) => {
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
                        const tabs = toggleGroupWorkspacesOnlyTabs(
                          model.preferences.tabs,
                          group.id,
                        );
                        if (!tabs) return;
                        setDisplayPending(true);
                        setError("");
                        setMenuGroup(null);
                        void model
                          .savePreferences({ tabs })
                          .catch((cause) => setError(String(cause)))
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
