import type { CatalogSnapshot, CatalogWorkspace } from "../workbench/catalog";
import type { Directory } from "./navigation";
import {
  countLiveStates,
  type LiveAgent,
  type LiveState,
  workspaceKey,
} from "../ui/sidebar/agent-state";
import { groupLabel, projectsInGroup } from "../workbench/groups";
import type { WorkbenchPreferences, WorkbenchProject } from "../workbench/types";

export interface Filters {
  text: string;
  hosts: string[];
  groupId: string | null;
  connection: "all" | "online" | "offline";
  /** 状态多选；"none" 表示「无 Agent」的工作区。为空时不按状态过滤。 */
  states: Array<LiveState | "none">;
  /** Provider 多选，按会话的 Provider 过滤。为空时不过滤。 */
  providers: string[];
  /** 仅显示未读（已完成且等待查看）的会话。 */
  unreadOnly: boolean;
}

export interface SearchInput {
  directory: Directory;
  snapshot: CatalogSnapshot;
  preferences: WorkbenchPreferences;
  agents: ReadonlyMap<string, LiveAgent>;
  readyHosts: ReadonlySet<string>;
  /** 输入仅含当前快照已确认的记录，允许分页期间展示，空列表仍须等待完整目录。 */
  confirmedOnly?: boolean;
}

export interface Hit {
  kind: "project" | "workspace" | "agent";
  hostId: string;
  id: string;
  projectKey: string;
}

export interface SearchOutput {
  hits: Hit[];
  counts: Record<LiveState, number>;
  matchedProjectIds: Set<string>;
  workspacesByProject: Map<string, CatalogWorkspace[]>;
  agentsByWorkspace: Map<string, LiveAgent[]>;
  revealAgents: Set<string>;
}

export const clearFilters = (): Filters => ({
  text: "",
  hosts: [],
  groupId: null,
  connection: "all",
  states: [],
  providers: [],
  unreadOnly: false,
});

/** 兼容旧版内存上下文中的单选 state 字段。 */
export function normalizeFilters(value: Partial<Filters> & { state?: LiveState | "none" | null }) {
  const base = clearFilters();
  return {
    ...base,
    ...value,
    states: value.states ?? (value.state ? [value.state] : []),
    providers: value.providers ?? [],
    unreadOnly: value.unreadOnly ?? false,
  } satisfies Filters as Filters;
}

export function foldText(value: string): string {
  return value.normalize("NFKC").trim().toLocaleLowerCase();
}

export function searchNavigation(input: SearchInput, filters: Filters): SearchOutput {
  const { directory, snapshot, preferences, agents, readyHosts } = input;
  const terms = foldText(filters.text).split(/\s+/).filter(Boolean);

  const hostStatus = new Map<string, string>();
  const hostLabel = new Map<string, string>();
  for (const host of snapshot.hosts) {
    hostStatus.set(host.serverId, host.status);
    hostLabel.set(host.serverId, host.label || host.serverId);
  }

  // 收集每个项目所属的所有组名，以及 groupId 筛选集合
  const projectGroupNames = new Map<string, string[]>();
  let allowedByGroup: Set<string> | null = null;

  for (const tab of preferences.tabs) {
    if (tab.id === "all") continue;
    const members = projectsInGroup(directory.projects, tab);
    const memberIds = new Set(members.map((p) => p.id));
    for (const id of memberIds) {
      const list = projectGroupNames.get(id) ?? [];
      const localized = groupLabel(tab);
      list.push(tab.name);
      if (localized !== tab.name) list.push(localized);
      projectGroupNames.set(id, list);
    }
    if (filters.groupId && tab.id === filters.groupId) {
      allowedByGroup = memberIds;
    }
  }
  if (filters.groupId === "ungrouped") {
    allowedByGroup = new Set(
      directory.projects.filter((p) => !projectGroupNames.has(p.id)).map((p) => p.id),
    );
  } else if (filters.groupId && !allowedByGroup) {
    allowedByGroup = new Set();
  }

  // 按工作区索引可见 Agent
  const agentsByWorkspace = new Map<string, LiveAgent[]>();
  for (const agent of agents.values()) {
    if (
      (!input.confirmedOnly && !readyHosts.has(agent.hostId)) ||
      hostStatus.get(agent.hostId) !== "online"
    )
      continue;
    const key = workspaceKey(agent.hostId, agent.workspaceId);
    const list = agentsByWorkspace.get(key) ?? [];
    list.push(agent);
    agentsByWorkspace.set(key, list);
  }

  // 按项目索引工作区
  const workspacesByProject = new Map<string, CatalogWorkspace[]>();
  for (const catalog of Object.values(snapshot.catalogs)) {
    for (const ws of catalog.workspaces) {
      const pKey = JSON.stringify([ws.serverId, ws.projectId]);
      const list = workspacesByProject.get(pKey) ?? [];
      list.push(ws);
      workspacesByProject.set(pKey, list);
    }
  }

  const hostFilterSet = filters.hosts.length > 0 ? new Set(filters.hosts) : null;
  const liveStates = new Set(
    filters.states.filter((state): state is LiveState => state !== "none"),
  );
  // 未读筛选与「无 Agent」互斥：此时不应展示没有会话的工作区。
  const wantNone = filters.states.includes("none") && !filters.unreadOnly;
  const unreadConflictsWithNone =
    filters.unreadOnly && filters.states.includes("none") && liveStates.size === 0;
  const providerSet = filters.providers.length > 0 ? new Set(filters.providers) : null;
  // 状态（不含「无 Agent」）、Provider 或未读条件会直接作用到会话上。
  const agentFilter = liveStates.size > 0 || providerSet !== null || filters.unreadOnly;
  const agentPasses = (agent: LiveAgent) =>
    !unreadConflictsWithNone &&
    (!filters.unreadOnly || agent.state === "finished") &&
    (liveStates.size === 0 || liveStates.has(agent.state)) &&
    (!providerSet || providerSet.has(agent.provider ?? ""));

  // 保持浏览顺序
  const projectById = new Map<string, WorkbenchProject>(directory.projects.map((p) => [p.id, p]));
  const orderedProjects: WorkbenchProject[] = [];
  const seenProjects = new Set<string>();
  for (const branch of directory.branches) {
    for (const id of branch.ids) {
      if (seenProjects.has(id)) continue;
      const project = projectById.get(id);
      if (!project) continue;
      seenProjects.add(id);
      orderedProjects.push(project);
    }
  }
  for (const project of directory.projects) {
    if (!seenProjects.has(project.id)) orderedProjects.push(project);
  }

  const matchedAgentsForCounts = new Map<string, LiveAgent>();
  const matchedProjectIds = new Set<string>();
  const hits: Hit[] = [];
  const visibleWorkspaces = new Map<string, CatalogWorkspace[]>();
  const visibleAgents = new Map<string, LiveAgent[]>();
  const revealAgents = new Set<string>();

  for (const project of orderedProjects) {
    const instance = project.instances[0];
    if (!instance) continue;
    const hostId = instance.serverId;
    const isOnline = hostStatus.get(hostId) === "online";

    if (hostFilterSet && !hostFilterSet.has(hostId)) continue;
    if (allowedByGroup && !allowedByGroup.has(project.id)) continue;
    if (filters.connection === "online" && !isOnline) continue;
    if (filters.connection === "offline" && isOnline) continue;

    const hasTerms = terms.length > 0;
    const baseFields = hasTerms
      ? [
          project.name,
          instance.path,
          hostId,
          hostLabel.get(hostId) ?? "",
          ...(projectGroupNames.get(project.id) ?? []),
        ].map(foldText)
      : [];

    const workspaces = workspacesByProject.get(project.id) ?? [];

    if (workspaces.length === 0) {
      if (hasTerms) {
        const missing = terms.filter((t) => !baseFields.some((f) => f.includes(t)));
        if (missing.length > 0) continue;
      }
      if (filters.states.length > 0 || providerSet || filters.unreadOnly) continue;
      matchedProjectIds.add(project.id);
      hits.push({ kind: "project", hostId, id: instance.projectId, projectKey: project.id });
      continue;
    }

    for (const ws of workspaces) {
      const wsAgents = agentsByWorkspace.get(workspaceKey(hostId, ws.id)) ?? [];
      let missing: string[] = [];
      if (hasTerms) {
        const wsFields = [
          ...baseFields,
          foldText(ws.name),
          foldText(ws.cwd ?? ""),
          foldText(ws.currentBranch ?? ""),
        ];
        missing = terms.filter((t) => !wsFields.some((f) => f.includes(t)));
      }
      const matchedAgents =
        missing.length === 0
          ? wsAgents
          : wsAgents.filter((agent) =>
              missing.every((t) => foldText(agent.title ?? "").includes(t)),
            );

      const matches = missing.length === 0 || matchedAgents.length > 0;
      if (!matches) continue;

      // 除 state 外的条件均通过，计入去重 Agent 数
      for (const agent of matchedAgents) {
        matchedAgentsForCounts.set(JSON.stringify([agent.hostId, agent.id]), agent);
      }

      const key = workspaceKey(hostId, ws.id);
      const showAgents = missing.length > 0 || agentFilter;
      const shown = agentFilter ? matchedAgents.filter(agentPasses) : matchedAgents;
      const noneMatch =
        wantNone && isOnline && readyHosts.has(hostId) && !wsAgents.length && !missing.length;
      if (wantNone || agentFilter) {
        if (!(noneMatch || (agentFilter && shown.length > 0))) continue;
      } else if (showAgents && !shown.length) continue;

      // 父节点用于恢复原来的目录路径，不重复计入命中数量。
      const siblings = visibleWorkspaces.get(project.id) ?? [];
      siblings.push(ws);
      visibleWorkspaces.set(project.id, siblings);
      visibleAgents.set(key, shown);
      matchedProjectIds.add(project.id);
      if (showAgents && shown.length) {
        revealAgents.add(key);
        for (const agent of shown)
          hits.push({ kind: "agent", hostId, id: agent.id, projectKey: project.id });
      } else if (terms.length || wantNone) {
        hits.push({ kind: "workspace", hostId, id: ws.id, projectKey: project.id });
      } else if (siblings.length === 1) {
        hits.push({ kind: "project", hostId, id: instance.projectId, projectKey: project.id });
      }
    }
  }

  return {
    hits,
    counts: countLiveStates(matchedAgentsForCounts.values()),
    matchedProjectIds,
    workspacesByProject: visibleWorkspaces,
    agentsByWorkspace: visibleAgents,
    revealAgents,
  };
}
