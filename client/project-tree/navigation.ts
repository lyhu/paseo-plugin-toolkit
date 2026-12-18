import type { CatalogProject, CatalogSnapshot, CatalogWorkspace } from "./catalog";
import { orderedHosts } from "../workbench/host-order";
import { projectsInGroup } from "../workbench/groups";
import type { WorkbenchPreferences, WorkbenchProject } from "../workbench/types";

export type Mode = "project" | "host" | "name" | "group";

export interface Branch {
  key: string;
  label: string;
  ids: string[];
  workspacesOnly: boolean;
}

export interface Directory {
  projects: WorkbenchProject[];
  branches: Branch[];
}

export type Browse = (
  snapshot: CatalogSnapshot,
  projects: WorkbenchProject[],
  preferences: WorkbenchPreferences,
  mode: Mode,
) => Directory;

const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function projectHostId(project: WorkbenchProject): string {
  return project.instances[0]?.serverId ?? "";
}

function projectPath(project: WorkbenchProject): string {
  return project.instances[0]?.path ?? "";
}

function activityTime(project: WorkbenchProject): number {
  return Date.parse(project.lastActivityAt ?? "") || 0;
}

function buildHostRank(snapshot: CatalogSnapshot, preferences: WorkbenchPreferences): Map<string, number> {
  const ordered = orderedHosts(
    snapshot.hosts.map((host) => ({ ...host, id: host.serverId })),
    preferences.hostOrder,
  );
  return new Map(ordered.map((host, index) => [host.serverId, index]));
}

function compareByActivity(
  a: WorkbenchProject,
  b: WorkbenchProject,
  hostRank: Map<string, number>,
): number {
  const diff = activityTime(b) - activityTime(a);
  if (diff !== 0) return diff;
  const nameDiff = nameCollator.compare(a.name, b.name);
  if (nameDiff !== 0) return nameDiff;
  const hostDiff = (hostRank.get(projectHostId(a)) ?? Number.MAX_SAFE_INTEGER) -
    (hostRank.get(projectHostId(b)) ?? Number.MAX_SAFE_INTEGER);
  if (hostDiff !== 0) return hostDiff;
  return a.id.localeCompare(b.id);
}

function compareByName(
  a: WorkbenchProject,
  b: WorkbenchProject,
  hostRank: Map<string, number>,
): number {
  const nameDiff = nameCollator.compare(a.name, b.name);
  if (nameDiff !== 0) return nameDiff;
  const hostDiff = (hostRank.get(projectHostId(a)) ?? Number.MAX_SAFE_INTEGER) -
    (hostRank.get(projectHostId(b)) ?? Number.MAX_SAFE_INTEGER);
  if (hostDiff !== 0) return hostDiff;
  const pathDiff = projectPath(a).localeCompare(projectPath(b));
  if (pathDiff !== 0) return pathDiff;
  return a.id.localeCompare(b.id);
}

function collectCatalogProjects(snapshot: CatalogSnapshot): Map<string, CatalogProject> {
  const map = new Map<string, CatalogProject>();
  for (const catalog of Object.values(snapshot.catalogs)) {
    for (const project of catalog.projects) {
      map.set(JSON.stringify([project.serverId, project.projectId]), project);
    }
  }
  return map;
}

export const browse: Browse = (snapshot, projects, preferences, mode) => {
  const visibleProjects = projects.filter((project) => !project.system);
  const hostRank = buildHostRank(snapshot, preferences);

  if (mode === "project") {
    const catalogProjects = collectCatalogProjects(snapshot);
    const perHostKeyCount = new Map<string, number>();
    const conflictingKeys = new Set<string>();

    for (const project of catalogProjects.values()) {
      const trimmed = project.key?.trim() ?? "";
      if (!trimmed) continue;
      const hostKey = JSON.stringify([project.serverId, trimmed]);
      const count = (perHostKeyCount.get(hostKey) ?? 0) + 1;
      perHostKeyCount.set(hostKey, count);
      if (count > 1) conflictingKeys.add(trimmed);
    }

    const grouped = new Map<string, { label: string; items: WorkbenchProject[] }>();
    for (const project of visibleProjects) {
      const rawKey = catalogProjects.get(project.id)?.key?.trim() ?? "";
      const nativeGroup = project.nativeGroup;
      const safeToGroup =
        Boolean(rawKey) &&
        !conflictingKeys.has(rawKey) &&
        Boolean(nativeGroup) &&
        nativeGroup!.viewKey === rawKey &&
        nativeGroup!.members.length > 1;

      const branchKey = safeToGroup
        ? JSON.stringify(["project", "linked", nativeGroup!.viewKey])
        : JSON.stringify(["project", "single", project.id]);

      const entry = grouped.get(branchKey) ?? { label: project.name, items: [] };
      entry.items.push(project);
      grouped.set(branchKey, entry);
    }

    const branches: Branch[] = [...grouped.entries()]
      .map(([key, entry]) => {
        const sortedItems = [...entry.items].sort((a, b) => {
          const hostDiff =
            (hostRank.get(projectHostId(a)) ?? Number.MAX_SAFE_INTEGER) -
            (hostRank.get(projectHostId(b)) ?? Number.MAX_SAFE_INTEGER);
          if (hostDiff !== 0) return hostDiff;
          return a.id.localeCompare(b.id);
        });
        const latest = sortedItems.reduce((max, item) => Math.max(max, activityTime(item)), 0);
        return {
          key,
          label: entry.label,
          ids: sortedItems.map((item) => item.id),
          workspacesOnly: false,
          latest,
          firstHostRank: hostRank.get(projectHostId(sortedItems[0]!)) ?? Number.MAX_SAFE_INTEGER,
        };
      })
      .sort((a, b) => {
        const diff = b.latest - a.latest;
        if (diff !== 0) return diff;
        const nameDiff = nameCollator.compare(a.label, b.label);
        if (nameDiff !== 0) return nameDiff;
        if (a.firstHostRank !== b.firstHostRank) return a.firstHostRank - b.firstHostRank;
        return a.key.localeCompare(b.key);
      })
      .map(({ key, label, ids, workspacesOnly }) => ({ key, label, ids, workspacesOnly }));

    return { projects: visibleProjects, branches };
  }

  if (mode === "host") {
    const ordered = orderedHosts(
      snapshot.hosts.map((host) => ({ ...host, id: host.serverId })),
      preferences.hostOrder,
    );
    const byHost = new Map<string, WorkbenchProject[]>();
    for (const project of visibleProjects) {
      const serverId = projectHostId(project);
      const list = byHost.get(serverId) ?? [];
      list.push(project);
      byHost.set(serverId, list);
    }
    const branches: Branch[] = ordered.map((host) => {
      const items = [...(byHost.get(host.serverId) ?? [])].sort((a, b) =>
        compareByActivity(a, b, hostRank),
      );
      return {
        key: JSON.stringify(["host", host.serverId]),
        label: host.label || host.serverId,
        ids: items.map((item) => item.id),
        workspacesOnly: false,
      };
    });
    return { projects: visibleProjects, branches };
  }

  if (mode === "name") {
    const sorted = [...visibleProjects].sort((a, b) => compareByName(a, b, hostRank));
    const branches: Branch[] = sorted.map((project) => ({
      key: JSON.stringify(["name", project.id]),
      label: project.name,
      ids: [project.id],
      workspacesOnly: false,
    }));
    return { projects: visibleProjects, branches };
  }

  // mode === "group"
  const branches: Branch[] = [];
  const groupedIds = new Set<string>();
  for (const tab of preferences.tabs) {
    if (tab.id === "all") continue;
    const items = projectsInGroup(visibleProjects, preferences, tab);
    if (tab.kind !== "favorites") {
      for (const item of items) groupedIds.add(item.id);
    }
    branches.push({
      key: JSON.stringify(["group", tab.id]),
      label: tab.name,
      ids: items.map((item) => item.id),
      workspacesOnly: Boolean(tab.workspacesOnly),
    });
  }
  const ungrouped = visibleProjects
    .filter((project) => !groupedIds.has(project.id))
    .sort((a, b) => compareByActivity(a, b, hostRank));
  if (ungrouped.length > 0) {
    branches.push({
      key: JSON.stringify(["group", "ungrouped"]),
      label: "未分组",
      ids: ungrouped.map((item) => item.id),
      workspacesOnly: false,
    });
  }

  return { projects: visibleProjects, branches };
};

function pathSegments(cwd?: string): string[] {
  if (!cwd) return [];
  return cwd.split(/[/\\]+/).filter(Boolean);
}

/**
 * 为全目录内同一 Host 下的同名工作区生成最短路径消歧提示；
 * 若路径段完全相同仍冲突，则附短 ID。
 */
export function workspaceHints(snapshot: CatalogSnapshot): Map<string, string> {
  const hints = new Map<string, string>();
  const byHostAndName = new Map<string, CatalogWorkspace[]>();

  for (const catalog of Object.values(snapshot.catalogs)) {
    for (const workspace of catalog.workspaces) {
      const groupKey = JSON.stringify([workspace.serverId, workspace.name]);
      const list = byHostAndName.get(groupKey) ?? [];
      list.push(workspace);
      byHostAndName.set(groupKey, list);
    }
  }

  for (const group of byHostAndName.values()) {
    if (group.length <= 1) continue;
    const entries = group.map((workspace) => ({
      workspace,
      key: JSON.stringify([workspace.serverId, workspace.id]),
      segments: pathSegments(workspace.cwd),
    }));
    const maxDepth = entries.reduce((max, entry) => Math.max(max, entry.segments.length), 0);

    let resolvedDepth = 0;
    for (let depth = 1; depth <= maxDepth; depth += 1) {
      const seen = new Set<string>();
      let unique = true;
      for (const entry of entries) {
        const suffix = entry.segments.slice(-depth).join("/");
        if (!suffix || seen.has(suffix)) {
          unique = false;
          break;
        }
        seen.add(suffix);
      }
      if (unique) {
        resolvedDepth = depth;
        break;
      }
    }

    if (resolvedDepth > 0) {
      for (const entry of entries) {
        hints.set(entry.key, entry.segments.slice(-resolvedDepth).join("/"));
      }
    } else {
      for (const entry of entries) {
        const base = entry.segments.slice(-2).join("/") || entry.workspace.name;
        const shortId = entry.workspace.id.slice(0, 6);
        hints.set(entry.key, `${base} · ${shortId}`);
      }
    }
  }

  return hints;
}
