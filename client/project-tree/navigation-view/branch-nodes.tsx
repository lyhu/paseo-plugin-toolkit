import { Text, View } from "react-native";
import type { ProjectRef } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { CatalogWorkspace } from "../../workbench/catalog";
import type { WorkbenchProject } from "../../workbench/types";
import type { Branch } from "../navigation";
import type { Filters } from "../navigation-search";
import type { LiveAgent } from "../../ui/sidebar/agent-state";
import { NavButton, navMetrics } from "../../ui/sidebar/style";
import { groupLabel } from "../../workbench/groups";
import { tr } from "../../platform/i18n";
import { eventMenuAnchor } from "../menu-anchor";
import type { NavigationMenuTarget } from "../navigation-actions";
import { sortWorkspaces, type NavigationOptions } from "../navigation-sort";
import { projectEntryMarkKeys } from "../../../shared/entry-marks/contracts";
import {
  CHEVRON,
  guideStyle,
  HOVER_ONLY_ACTIONS,
  Pill,
  pinnedFoldKey,
  ProjectLine,
  rowActionStyle,
  type SortTarget,
  StatusDot,
} from "./rows";
import { renderWorkspaceNode, type WorkspaceRenderContext } from "./workspace-nodes";

/** 分支、项目标签与空项目占位节点渲染所需的上下文集合。 */
export interface BranchRenderContext extends WorkspaceRenderContext {
  colors: { foreground: string; foregroundMuted: string; surface2: string };
  filters: Filters;
  filtering: boolean;
  navOptions: NavigationOptions;
  matchedProjectIds: Set<string>;
  pinnedProjectIds: Set<string>;
  folded: Set<string>;
  workspacesByProject: Map<string, CatalogWorkspace[]>;
  treeWorkspaces: (id: string) => CatalogWorkspace[];
  allPinned: (id: string) => boolean;
  branchAgents: (ids: readonly string[], includePinned?: boolean) => LiveAgent[];
  hostPillLabel: (ids: readonly string[]) => string;
  projectRefFor: (
    project: WorkbenchProject | undefined,
    requireOnline?: boolean,
  ) => ProjectRef | undefined;
  projectTarget: (
    project: Branch,
    ids: readonly string[],
    displayName: string,
  ) => Extract<NavigationMenuTarget, { kind: "project" }>;
  projectIcon: (project: WorkbenchProject | undefined, name: string) => React.ReactNode;
  projectPinButton: (branch: Branch | undefined, rowActive: boolean) => React.ReactNode;
  newWorkspaceTarget: (ids: readonly string[]) => ProjectRef | undefined;
  openEmptyProject: (project: WorkbenchProject) => void;
  toggleCollapsed: (key: string, temporary?: boolean) => void;
  projectCollapsed: (projectId: string) => boolean;
  toggleProject: (projectId: string) => void;
  setPickerGroup: (groupId: string | null) => void;
  startSort: (target: SortTarget) => void;
  sortGroupsItem: { label: string; icon: string; run: () => void };
  groups: { id: string }[];
  saveGroupOrder: (ids: string[]) => Promise<void>;
  shiftItems: (
    ids: string[],
    id: string,
    save: (order: string[]) => Promise<void>,
    labels?: readonly [string, string],
  ) => NonNullable<Extract<NavigationMenuTarget, { kind: "group" }>["groupItems"]>;
}

/** Host / 分组视图下可折叠的项目子行标签。 */
function renderProjectLabel(
  ctx: BranchRenderContext,
  project: WorkbenchProject,
  scope: string,
  options: { collapsed: boolean; workspaceCount: number; onToggle: () => void },
) {
  const {
    colors,
    palette,
    navigation,
    projectBranches,
    menuRow,
    projectTarget,
    hostPillLabel,
    groupInScope,
    shiftProjectItems,
    newWorkspaceTarget,
    collapsedDot,
    branchAgents,
    projectPinButton,
    projectIcon,
    openMenu,
    webContextMenu,
    openLongPressMenu,
  } = ctx;
  const branch = projectBranches.byId.get(project.id);
  if (!branch) return null;
  const target = {
    ...projectTarget(branch, [project.id], project.name),
    removalScope: hostPillLabel([project.id]),
    fromGroup: groupInScope(scope)?.id,
    groupItems: shiftProjectItems(scope, project.id),
  };
  const row = JSON.stringify(["project", scope, project.id]);
  const { collapsed, workspaceCount, onToggle } = options;
  const newWorkspace = newWorkspaceTarget([project.id]);
  return (
    <ProjectLine
      palette={palette}
      menuOpen={menuRow === row}
      markKeys={projectEntryMarkKeys(branch.key, branch.aliases)}
      trailing={(rowActive) => (
        <>
          {collapsed ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 2,
                paddingRight: 2,
              }}
            >
              <Text style={{ color: colors.foregroundMuted, fontSize: navMetrics.font.meta }}>
                {workspaceCount}
              </Text>
              {collapsedDot(branchAgents([project.id]))}
            </View>
          ) : null}
          <View style={{ paddingRight: navMetrics.space.xs, maxWidth: "40%" }}>
            <Pill colors={colors} label={hostPillLabel([project.id])} maxWidth="100%" />
          </View>
          {projectPinButton(branch, rowActive)}
          {rowActive || !HOVER_ONLY_ACTIONS ? (
            <NavButton
              palette={palette}
              accessibilityRole="button"
              accessibilityLabel={tr("新建工作区：{0}", { "0": project.name })}
              disabled={!newWorkspace}
              onPress={() => newWorkspace && navigation.openProject(newWorkspace)}
              style={{ ...rowActionStyle, opacity: newWorkspace ? 1 : 0.4 }}
            >
              <Icon name="Plus" size={15} color={colors.foregroundMuted} />
            </NavButton>
          ) : null}
          {rowActive || !HOVER_ONLY_ACTIONS ? (
            <NavButton
              palette={palette}
              accessibilityRole="button"
              accessibilityLabel={tr("更多操作：{0}", { "0": project.name })}
              onPress={(event) => openMenu({ ...target, anchor: eventMenuAnchor(event) }, row)}
              style={rowActionStyle}
            >
              <Icon name="Ellipsis" size={15} color={colors.foregroundMuted} />
            </NavButton>
          ) : null}
        </>
      )}
    >
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={tr("展开/折叠：{0}", { "0": project.name })}
        accessibilityState={{ expanded: !collapsed }}
        onPress={onToggle}
        style={{
          width: CHEVRON,
          height: navMetrics.height.action,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon
          name={collapsed ? "ChevronRight" : "ChevronDown"}
          size={13}
          color={colors.foregroundMuted}
        />
      </NavButton>
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={project.name}
        accessibilityHint={tr("点按折叠或展开，右键或长按打开操作菜单")}
        accessibilityState={{ expanded: !collapsed }}
        {...webContextMenu(target, row)}
        onLongPress={(event) => openLongPressMenu(event, target, row)}
        onPress={onToggle}
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: navMetrics.space.sm,
          minHeight: navMetrics.height.header,
        }}
      >
        {projectIcon(project, project.name)}
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            color: colors.foreground,
            fontSize: navMetrics.font.body,
            fontWeight: "600",
          }}
        >
          {project.name}
        </Text>
      </NavButton>
    </ProjectLine>
  );
}

/** 暂无工作区的项目占位行。 */
function renderEmptyProject(
  ctx: BranchRenderContext,
  project: WorkbenchProject,
  branchKey: string,
  projectMode: boolean,
) {
  const {
    colors,
    palette,
    hostMap,
    projectRefFor,
    projectBranches,
    projectTarget,
    groupInScope,
    shiftProjectItems,
    menuRow,
    openLongPressMenu,
    openEmptyProject,
    webContextMenu,
  } = ctx;
  const instance = project.instances[0];
  const host = instance ? hostMap.get(instance.serverId) : undefined;
  const hostLabel = host?.label || instance?.serverId || "";
  const enabled = Boolean(projectRefFor(project));
  const emptyBranch = projectBranches.byId.get(project.id);
  const emptyTarget = emptyBranch
    ? {
        ...projectTarget(emptyBranch, [project.id], project.name),
        removalScope: hostLabel,
        fromGroup: groupInScope(branchKey)?.id,
        groupItems: shiftProjectItems(branchKey, project.id),
      }
    : undefined;
  const emptyRow = JSON.stringify(["empty", branchKey, project.id]);
  // 空项目占位优先复用项目分支键（与 projectTarget.pinKey 一致），缺失时回退到单项目键。
  const emptyMarkKeys = emptyBranch
    ? projectEntryMarkKeys(emptyBranch.key, emptyBranch.aliases)
    : projectEntryMarkKeys(JSON.stringify(["project", "single", project.id]));
  return (
    <ProjectLine
      key={JSON.stringify([branchKey, project.id])}
      palette={palette}
      menuOpen={menuRow === emptyRow}
      markKeys={emptyMarkKeys}
      trailing={(rowActive) =>
        emptyTarget && (rowActive || !HOVER_ONLY_ACTIONS) ? (
          <NavButton
            palette={palette}
            accessibilityRole="button"
            accessibilityLabel={tr("更多操作：{0}", { "0": `${project.name} · ${hostLabel}` })}
            onPress={(event) => openLongPressMenu(event, emptyTarget, emptyRow)}
            style={rowActionStyle}
          >
            <Icon name="Ellipsis" size={15} color={colors.foregroundMuted} />
          </NavButton>
        ) : null
      }
    >
      <NavButton
        palette={palette}
        accessibilityRole="button"
        accessibilityLabel={`${project.name} · ${hostLabel} · ${tr("暂无工作区")}`}
        accessibilityHint={emptyTarget ? tr("右键或长按打开操作菜单") : undefined}
        disabled={!enabled}
        onPress={() => openEmptyProject(project)}
        {...(emptyTarget ? webContextMenu(emptyTarget, emptyRow) : {})}
        onLongPress={
          emptyTarget ? (event) => openLongPressMenu(event, emptyTarget, emptyRow) : undefined
        }
        delayLongPress={450}
        style={{
          flex: 1,
          minHeight: navMetrics.height.row,
          flexDirection: "row",
          alignItems: "center",
          gap: navMetrics.space.sm,
          paddingLeft: navMetrics.space.sm,
          paddingRight: navMetrics.space.sm,
          opacity: enabled ? 1 : 0.5,
        }}
      >
        <StatusDot color={colors.foregroundMuted} />
        <Text
          numberOfLines={1}
          style={{ flex: 1, color: colors.foreground, fontSize: navMetrics.font.body }}
        >
          {projectMode ? hostLabel : project.name + " · " + hostLabel}
          <Text style={{ color: colors.foregroundMuted }}>{" · " + tr("暂无工作区")}</Text>
        </Text>
      </NavButton>
    </ProjectLine>
  );
}

/** 渲染顶层分支节点（项目视图、Host 视图、分组视图或已置顶项目节点）。 */
export function renderBranchNode(
  ctx: BranchRenderContext,
  branch: Branch,
  pinnedNode = false,
): React.ReactNode {
  const {
    colors,
    palette,
    model,
    mode,
    navigation,
    filters,
    filtering,
    navOptions,
    matchedProjectIds,
    pinnedProjectIds,
    folded,
    workspacesByProject,
    treeWorkspaces,
    allPinned,
    projectBranches,
    projectLookup,
    branchAgents,
    hostPillLabel,
    projectTarget,
    projectIcon,
    projectPinButton,
    newWorkspaceTarget,
    collapsedDot,
    menuRow,
    openMenu,
    webContextMenu,
    openLongPressMenu,
    toggleCollapsed,
    projectCollapsed,
    toggleProject,
    setPickerGroup,
    startSort,
    sortGroupsItem,
    groups,
    saveGroupOrder,
    shiftItems,
  } = ctx;

  const matchedIds = filtering ? branch.ids.filter((id) => matchedProjectIds.has(id)) : branch.ids;
  if (filtering && matchedIds.length === 0) return null;
  // 已置顶的项目只在「已置顶」区域出现一次，原位置不再显示；分支内项目全部置顶时整个分支隐藏。
  const visibleIds = pinnedNode ? matchedIds : matchedIds.filter((id) => !pinnedProjectIds.has(id));
  if (visibleIds.length === 0 && matchedIds.length > 0) return null;
  if (
    !pinnedNode &&
    mode === "group" &&
    filters.groupId &&
    branch.key !== JSON.stringify(["group", filters.groupId])
  )
    return null;
  const foldKey = pinnedNode ? pinnedFoldKey(branch.key) : branch.key;
  const scope = pinnedNode ? "pinned" : branch.key;
  const wsOf = (id: string) =>
    pinnedNode ? (workspacesByProject.get(id) ?? []) : treeWorkspaces(id);
  const isCollapsed = folded.has(foldKey);
  const projectMode = pinnedNode || mode === "project" || mode === "name";
  const firstVisibleId = visibleIds[0];
  const projectBranch = pinnedNode
    ? branch
    : projectMode && firstVisibleId
      ? projectBranches.byId.get(firstVisibleId)
      : undefined;
  const firstProject = firstVisibleId ? projectLookup.get(firstVisibleId) : undefined;
  const branchGroup =
    mode === "group" && !pinnedNode
      ? model.preferences.tabs.find((tab) => branch.key === JSON.stringify(["group", tab.id]))
      : undefined;
  const headerTarget: NavigationMenuTarget | undefined = projectBranch
    ? {
        ...projectTarget(projectBranch, branch.ids, branch.label),
        removalScope: hostPillLabel(branch.ids),
      }
    : branchGroup
      ? {
          kind: "group",
          groupId: branchGroup.id,
          name: groupLabel(branchGroup),
          createItems:
            branchGroup.kind === "manual"
              ? [
                  {
                    label: "添加项目…",
                    icon: "FolderPlus",
                    run: () => setPickerGroup(branchGroup.id),
                  },
                ]
              : [],
          groupItems: [
            {
              label: "排序组内项目…",
              icon: "ListOrdered",
              run: () => startSort({ kind: "group-projects", id: branchGroup.id }),
            },
            sortGroupsItem,
            ...shiftItems(
              groups.map((tab) => tab.id),
              branchGroup.id,
              saveGroupOrder,
            ),
          ],
          enabled: model.editable,
          anchor: { x: 0, y: 0 },
        }
      : undefined;
  const headerRow = JSON.stringify(["branch", foldKey]);
  const label = branch.key === JSON.stringify(["group", "ungrouped"]) ? tr("未分组") : branch.label;
  const newWorkspace = projectMode ? newWorkspaceTarget(visibleIds) : undefined;

  const header = (
    <NavButton
      palette={palette}
      accessibilityRole="button"
      accessibilityLabel={branch.label}
      accessibilityState={{ expanded: !isCollapsed }}
      accessibilityHint={headerTarget ? tr("右键或长按打开操作菜单") : undefined}
      onPress={() => toggleCollapsed(foldKey)}
      {...(headerTarget ? webContextMenu(headerTarget, headerRow) : {})}
      onLongPress={
        headerTarget ? (event) => openLongPressMenu(event, headerTarget, headerRow) : undefined
      }
      delayLongPress={450}
      style={{
        flex: 1,
        minWidth: 0,
        flexDirection: "row",
        alignItems: "center",
        minHeight: navMetrics.height.header,
        gap: 6,
        paddingLeft: navMetrics.space.sm,
        paddingRight: navMetrics.space.xs,
        paddingVertical: navMetrics.space.xs,
      }}
    >
      <Icon
        name={isCollapsed ? "ChevronRight" : "ChevronDown"}
        color={colors.foregroundMuted}
        size={14}
      />
      {projectMode ? projectIcon(firstProject, branch.label) : null}
      <Text
        numberOfLines={1}
        style={{
          flex: 1,
          color: colors.foreground,
          fontWeight: "600",
          fontSize: navMetrics.font.body,
        }}
      >
        {label}
      </Text>
    </NavButton>
  );

  return (
    <View
      key={foldKey}
      testID={(pinnedNode ? "pinned-branch-" : "nav-branch-") + branch.key}
      style={{ gap: 2 }}
    >
      <ProjectLine
        palette={palette}
        menuOpen={menuRow === headerRow}
        markKeys={projectEntryMarkKeys(branch.key, branch.aliases)}
        trailing={(rowActive) => (
          <>
            {isCollapsed ? collapsedDot(branchAgents(visibleIds, pinnedNode)) : null}
            {projectMode ? (
              <View style={{ maxWidth: "35%" }}>
                <Pill colors={colors} label={hostPillLabel(visibleIds)} maxWidth="100%" />
              </View>
            ) : (
              <Text
                numberOfLines={1}
                style={{
                  color: colors.foregroundMuted,
                  fontSize: navMetrics.font.meta,
                  paddingRight: navMetrics.space.xs,
                }}
              >
                {tr("{0} 个项目", {
                  "0": visibleIds.filter((id) => !allPinned(id)).length,
                })}
              </Text>
            )}
            {projectMode ? projectPinButton(projectBranch, rowActive) : null}
            {projectMode && (rowActive || !HOVER_ONLY_ACTIONS) ? (
              <NavButton
                palette={palette}
                accessibilityRole="button"
                accessibilityLabel={tr("新建工作区：{0}", { "0": branch.label })}
                disabled={!newWorkspace}
                onPress={() => newWorkspace && navigation.openProject(newWorkspace)}
                style={{ ...rowActionStyle, opacity: newWorkspace ? 1 : 0.4 }}
              >
                <Icon name="Plus" size={15} color={colors.foregroundMuted} />
              </NavButton>
            ) : null}
            {headerTarget && (rowActive || !HOVER_ONLY_ACTIONS) ? (
              <NavButton
                palette={palette}
                accessibilityRole="button"
                accessibilityLabel={tr("更多操作：{0}", { "0": label })}
                onPress={(event) =>
                  openMenu({ ...headerTarget, anchor: eventMenuAnchor(event) }, headerRow)
                }
                style={rowActionStyle}
              >
                <Icon name="Ellipsis" size={15} color={colors.foregroundMuted} />
              </NavButton>
            ) : null}
          </>
        )}
      >
        {header}
      </ProjectLine>
      {!isCollapsed ? (
        <View style={guideStyle(palette, navMetrics.space.sm + 6)}>
          {projectMode || branch.workspacesOnly ? (
            <>
              {/* 同一项目跨 Host 的工作区合并排序；无工作区的实例占位行放在最后。 */}
              {branch.workspacesOnly && !projectMode ? (
                visibleIds.flatMap((id) => {
                  const project = projectLookup.get(id);
                  if (!project) return [];
                  if (allPinned(id)) return [];
                  const workspaces = sortWorkspaces(treeWorkspaces(id), navOptions.workspaceSort);
                  return workspaces.length
                    ? workspaces.map((ws) =>
                        renderWorkspaceNode(ctx, ws, { foldKey: scope, showHost: true }),
                      )
                    : renderEmptyProject(ctx, project, scope, false);
                })
              ) : (
                <>
                  {sortWorkspaces(
                    visibleIds.flatMap((id) => (projectLookup.has(id) ? wsOf(id) : [])),
                    navOptions.workspaceSort,
                  ).map((ws) =>
                    renderWorkspaceNode(ctx, ws, {
                      foldKey: scope,
                      showHost: visibleIds.length > 1,
                    }),
                  )}
                  {visibleIds.map((id) => {
                    const project = projectLookup.get(id);
                    if (!project || (workspacesByProject.get(id) ?? []).length > 0) return null;
                    return renderEmptyProject(ctx, project, scope, projectMode);
                  })}
                </>
              )}
            </>
          ) : null}
          {visibleIds.map((id) => {
            const project = projectLookup.get(id);
            if (!project || projectMode || branch.workspacesOnly || allPinned(project.id))
              return null;
            const workspaces = sortWorkspaces(treeWorkspaces(project.id), navOptions.workspaceSort);
            if (workspaces.length === 0)
              return renderEmptyProject(ctx, project, scope, projectMode);
            const rows = workspaces.map((ws) =>
              renderWorkspaceNode(ctx, ws, { foldKey: scope, showHost: visibleIds.length > 1 }),
            );
            const projectIsCollapsed = projectCollapsed(project.id);
            return (
              <View key={JSON.stringify([branch.key, project.id])} style={{ gap: 2 }}>
                {renderProjectLabel(ctx, project, branch.key, {
                  collapsed: projectIsCollapsed,
                  workspaceCount: workspaces.length,
                  onToggle: () => toggleProject(project.id),
                })}
                {!projectIsCollapsed ? (
                  <View style={guideStyle(palette, navMetrics.space.sm + 8)}>{rows}</View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
