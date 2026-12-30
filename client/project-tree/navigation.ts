import type { CatalogProject, CatalogSnapshot, CatalogWorkspace } from "../workbench/catalog";
import { orderedHosts } from "../workbench/host-order";
import { groupLabel, nonAllGroups, projectsInGroup } from "../workbench/groups";
import { conflictingProjectKeys } from "../workbench/native-groups";
import type { WorkbenchPreferences, WorkbenchProject } from "../workbench/types";

export type Mode = "project" | "host" | "name" | "group";

export function formatProjectCoordinate(host: string, project: string): string {
  return `[host:${host}].[project:${project}]`;
}

export interface Branch {
  key: string;
  label: string;
  ids: string[];
  workspacesOnly: boolean;
  /** 项目视图分支的全部历史键，用于匹配置顶、隐藏和名称记录。 */
  aliases?: string[];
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

function buildHostRank(
  snapshot: CatalogSnapshot,
  preferences: WorkbenchPreferences,
): Map<string, number> {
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
  const hostDiff =
    (hostRank.get(projectHostId(a)) ?? Number.MAX_SAFE_INTEGER) -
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
  const hostDiff =
    (hostRank.get(projectHostId(a)) ?? Number.MAX_SAFE_INTEGER) -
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

export interface ProjectIdentity {
  /** 当前目录下的项目分支键，用于分组、折叠和新写入的置顶、隐藏与名称。 */
  key: string;
  /**
   * 同一项目可能出现过的全部分支键（含 key）。关联状态随 Host 上下线或项目键冲突变化时，
   * 已保存的置顶、隐藏和名称仍能通过任一别名匹配。
   */
  aliases: string[];
}

const singleProjectKey = (id: string) => JSON.stringify(["project", "single", id]);

function projectIdentities(
  projects: WorkbenchProject[],
  catalogProjects: Map<string, CatalogProject>,
): Map<string, ProjectIdentity> {
  const conflictingKeys = conflictingProjectKeys(catalogProjects.values());

  const own = new Map<string, { key: string; aliases: string[] }>();
  for (const project of projects) {
    const rawKey = catalogProjects.get(project.id)?.key?.trim() ?? "";
    const nativeGroup = project.nativeGroup;
    const single = singleProjectKey(project.id);
    // 存在项目键冲突时无法确定关联键属于哪个项目，暂不使用该别名，冲突解除后自动恢复匹配。
    const linked =
      rawKey && !conflictingKeys.has(rawKey) && nativeGroup && nativeGroup.viewKey === rawKey
        ? JSON.stringify(["project", "linked", nativeGroup.viewKey])
        : undefined;
    // 可关联的项目始终使用关联键，单 Host 项目新增关联 Host 后键保持不变。
    own.set(project.id, {
      key: linked ?? single,
      aliases: linked ? [single, linked] : [single],
    });
  }

  // 同一分支内所有成员的别名合并，任一成员的历史键都代表整个关联项目。
  const branchAliases = new Map<string, Set<string>>();
  for (const { key, aliases } of own.values()) {
    const set = branchAliases.get(key) ?? new Set([key]);
    for (const alias of aliases) set.add(alias);
    branchAliases.set(key, set);
  }
  const identities = new Map<string, ProjectIdentity>();
  for (const [id, { key }] of own) {
    identities.set(id, { key, aliases: [...branchAliases.get(key)!] });
  }
  return identities;
}

/** 在一组已保存的键中查找与项目匹配的记录：优先当前键，其次按别名顺序。 */
export function matchProjectKey(
  identity: ProjectIdentity,
  has: (key: string) => boolean,
): string | undefined {
  return has(identity.key) ? identity.key : identity.aliases.find(has);
}

/** 仅在目录确认后解析旧键。保留原始记录，恢复时按来源逐项删除。 */
export function hiddenProjectRecords(
  snapshot: CatalogSnapshot,
  projects: WorkbenchProject[],
  keys: readonly string[],
  knownIdentities?: Map<string, ProjectIdentity>,
) {
  const records = new Map<string, string>();
  if (!keys.length) return records;
  const identities =
    knownIdentities ?? projectIdentities(projects, collectCatalogProjects(snapshot));
  const legacy = new Map<string, string | null>();
  for (const project of projects) {
    if (project.system) continue;
    const identity = identities.get(project.id)!;
    const host = projectHostId(project);
    const match = snapshot.coverage[host] === "ready" ? project.id : null;
    legacy.set(singleProjectKey(project.id), match);
    legacy.set(
      identity.key,
      legacy.has(identity.key) && legacy.get(identity.key) !== match ? null : match,
    );
  }
  for (const key of keys) records.set(key, legacy.get(key) ?? key);
  return records;
}

export const browse: Browse = (snapshot, projects, preferences, mode) => {
  const nonSystemProjects = projects.filter((project) => !project.system);
  const identities = projectIdentities(nonSystemProjects, collectCatalogProjects(snapshot));
  const customNames = preferences.projectNames ?? {};
  const hidden = new Set(
    hiddenProjectRecords(
      snapshot,
      nonSystemProjects,
      preferences.hiddenProjects ?? [],
      identities,
    ).values(),
  );
  const visibleProjects = nonSystemProjects
    .filter((project) => !hidden.has(project.id))
    .map((project) => {
      const match = matchProjectKey(identities.get(project.id)!, (key) =>
        Boolean(customNames[key]?.trim()),
      );
      const custom = match ? customNames[match]!.trim() : "";
      return custom ? { ...project, name: custom } : project;
    });
  const hostRank = buildHostRank(snapshot, preferences);

  if (mode === "project") {
    const order = new Map([...new Set(preferences.projectOrder)].map((key, index) => [key, index]));
    const rank = (branch: ProjectIdentity) => {
      const key = matchProjectKey(branch, (candidate) => order.has(candidate));
      return key === undefined ? order.size : order.get(key)!;
    };
    const grouped = new Map<string, { label: string; items: WorkbenchProject[] }>();
    for (const project of visibleProjects) {
      const branchKey = identities.get(project.id)!.key;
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
          aliases: identities.get(sortedItems[0]!.id)!.aliases,
          latest,
          firstHostRank: hostRank.get(projectHostId(sortedItems[0]!)) ?? Number.MAX_SAFE_INTEGER,
        };
      })
      .sort((a, b) => {
        const manual = rank(a) - rank(b);
        if (manual !== 0) return manual;
        const diff = b.latest - a.latest;
        if (diff !== 0) return diff;
        const nameDiff = nameCollator.compare(a.label, b.label);
        if (nameDiff !== 0) return nameDiff;
        if (a.firstHostRank !== b.firstHostRank) return a.firstHostRank - b.firstHostRank;
        return a.key.localeCompare(b.key);
      })
      .map(({ key, label, ids, workspacesOnly, aliases }) => ({
        key,
        label,
        ids,
        workspacesOnly,
        aliases,
      }));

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
  for (const tab of nonAllGroups(preferences.tabs)) {
    const items = projectsInGroup(visibleProjects, tab);
    for (const item of items) groupedIds.add(item.id);
    branches.push({
      key: JSON.stringify(["group", tab.id]),
      label: groupLabel(tab),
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
