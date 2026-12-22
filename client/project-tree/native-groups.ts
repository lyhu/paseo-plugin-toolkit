import type { CatalogProject } from "./catalog";
import { memberKey, type ProjectMember } from "../../shared/project-tree/model";

export interface NativeProjectGroup {
  viewKey: string;
  name: string;
  members: ProjectMember[];
}
/** 统计每台 Host 内各个项目键的出现次数，用于识别键冲突（同一 Host 重复键）。 */
export function countProjectKeysByHost(
  projects: Iterable<Pick<CatalogProject, "serverId" | "key">>,
  options: { trim?: boolean } = {},
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const project of projects) {
    const raw = project.key ?? "";
    const key = options.trim ? raw.trim() : raw;
    if (!key) continue;
    const id = JSON.stringify([project.serverId, key]);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** 返回在任一 Host 内存在重复的项目键集合。 */
export function conflictingProjectKeys(
  projects: Iterable<Pick<CatalogProject, "serverId" | "key">>,
): Set<string> {
  const counts = new Map<string, number>();
  const conflicts = new Set<string>();
  for (const project of projects) {
    const trimmed = project.key?.trim() ?? "";
    if (!trimmed) continue;
    const id = JSON.stringify([project.serverId, trimmed]);
    const next = (counts.get(id) ?? 0) + 1;
    counts.set(id, next);
    if (next > 1) conflicts.add(trimmed);
  }
  return conflicts;
}

/** Mirrors Paseo 0.12's workspace-structure view keys. Keys are opaque, including JSON-shaped keys. */
export function nativeProjectGroups(projects: CatalogProject[]): NativeProjectGroup[] {
  const counts = countProjectKeysByHost(projects);
  const allocated = new Set(projects.flatMap((project) => (project.key ? [project.key] : [])));
  const ambiguous = new Set<string>();
  // A native Host filter can release an opaque key and change placement allocation.
  // Such keys cannot safely identify a native row from the complete catalog.
  for (const project of projects) {
    let candidate = memberKey(project);
    for (let suffix = 0; allocated.has(candidate); suffix += 1) {
      ambiguous.add(candidate);
      candidate = JSON.stringify(["placement", project.serverId, project.projectId, suffix]);
    }
    if (candidate !== memberKey(project)) ambiguous.add(candidate);
  }
  const groups = new Map<string, NativeProjectGroup>();
  for (const project of projects) {
    let viewKey =
      project.key && counts.get(JSON.stringify([project.serverId, project.key])) === 1
        ? project.key
        : null;
    if (viewKey === null) {
      viewKey = memberKey(project);
      for (let suffix = 0; allocated.has(viewKey); suffix += 1)
        viewKey = JSON.stringify(["placement", project.serverId, project.projectId, suffix]);
      allocated.add(viewKey);
    }
    const group = groups.get(viewKey) ?? { viewKey, name: project.name, members: [] };
    group.members.push({ serverId: project.serverId, projectId: project.projectId });
    groups.set(viewKey, group);
  }
  return [...groups.values()].filter((group) => !ambiguous.has(group.viewKey));
}

export function nativeGroupsWithin(groups: NativeProjectGroup[], members: ProjectMember[]) {
  const keys = new Set(members.map(memberKey));
  return groups.filter((group) => group.members.every((member) => keys.has(memberKey(member))));
}
