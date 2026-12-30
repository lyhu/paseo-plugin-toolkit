import type { PaseoApi } from "../platform/paseo/types";

type WorkspaceCreateOptions = Parameters<PaseoApi["workspaces"]["create"]>[0];
export type NewWorkspaceSource = WorkspaceCreateOptions["source"];

/** 来源工作区中决定新工作区放在哪里的字段（取自 `workspaces.ref(id).refresh()`）。 */
export interface SourceWorkspaceDescriptor {
  projectId: string | null;
  projectKind?: "git" | "non_git" | "directory" | null;
  projectRootPath?: string | null;
  workspaceDirectory?: string;
}

/**
 * 「分叉到新工作区」的创建来源，按原生新建工作区界面的默认值直接创建，不再弹出设置：
 * - Git 项目：从来源目录所在仓库切出新的 worktree（默认分支起点、Paseo 自动命名）；
 * - 其他项目：不能建 worktree，与原生「本地」隔离一样在同一目录新建工作区；
 * - 不属于任何项目：交给宿主分配独立目录，与原生分叉到无项目的新工作区一致。
 */
export function newWorkspaceSource(
  workspace: SourceWorkspaceDescriptor,
  agentCwd: string,
): NewWorkspaceSource | undefined {
  if (!workspace.projectId) return { kind: "managed_directory" };
  const directory =
    workspace.workspaceDirectory?.trim() || agentCwd.trim() || workspace.projectRootPath?.trim();
  if (workspace.projectKind === "git") {
    return {
      kind: "worktree",
      projectId: workspace.projectId,
      ...(directory ? { cwd: directory } : {}),
    };
  }
  if (!directory) return undefined;
  return { kind: "directory", path: directory, projectId: workspace.projectId };
}
