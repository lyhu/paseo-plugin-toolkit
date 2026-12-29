import type { NativeProjectGroup } from "../project-tree/native-groups";
import type { IndexStatus } from "../../shared/workbench/search";

export type SearchScope = "all" | "project" | "workspace" | "session" | "host";
export interface WorkbenchHost {
  id: string;
  name: string;
  status: string;
  error?: string;
}
export interface ProjectInstance {
  serverId: string;
  projectId: string;
  path: string;
  branch?: string;
}
export interface WorkbenchProject {
  id: string;
  name: string;
  instances: ProjectInstance[];
  workspaceCount: number;
  workspaceRefs?: { serverId: string; id: string }[];
  tags?: string[];
  system?: boolean;
  nativeGroup?: NativeProjectGroup;
  lastActivityAt?: string;
}
export interface WorkbenchWorkspace {
  id: string;
  serverId: string;
  projectId: string;
  name: string;
  path: string;
}
export interface WorkbenchSession {
  id: string;
  serverId: string;
  workspaceId: string;
  title: string;
  updatedAt?: string;
}
export interface WorkbenchTab {
  id: string;
  name: string;
  kind: "host" | "manual";
  hostId?: string;
  projectIds?: string[];
  projectOrder?: string[];
  workspacesOnly?: boolean;
}
export interface FocusTask {
  id: string;
  title: string;
  done: boolean;
}
export interface WorkbenchPreferences {
  projectOrder?: string[];
  hostOrder?: string[];
  scenarioProjects?: Record<string, string[]>;
  tabs: WorkbenchTab[];
  pinnedWorkspaces: string[];
  projectNames?: Record<string, string>;
  hiddenProjects?: string[];
  focusTasks: FocusTask[];
}
export interface WorkbenchSearchResult {
  id: string;
  kind: Exclude<SearchScope, "all">;
  title: string;
  detail: string;
  serverId?: string;
  projectId?: string;
  workspaceId?: string;
  agentId?: string;
  stale?: boolean;
}
export interface WorkbenchSearchResponse {
  results: WorkbenchSearchResult[];
  coverage?: string;
}
export interface WorkbenchModel {
  hosts: WorkbenchHost[];
  projects: WorkbenchProject[];
  nativeProjects: WorkbenchProject[];
  workspaces: WorkbenchWorkspace[];
  sessions: WorkbenchSession[];
  preferences: WorkbenchPreferences;
  loading: boolean;
  editable: boolean;
  error?: string;
  refresh(): Promise<void>;
  savePreferences(update: Partial<WorkbenchPreferences>): Promise<void>;
  /**
   * 按顺序保存置顶变更：transform 基于最新已保存的置顶列表计算结果，界面立即显示乐观结果；
   * 遇到修订冲突时读取最新状态并自动重试一次。
   */
  updatePinned?(
    transform: (pins: string[]) => string[],
    hideProjectIds?: readonly string[],
  ): Promise<void>;
  search(query: string, scope: SearchScope | "history"): Promise<WorkbenchSearchResponse>;
  indexSession?(session: WorkbenchSession): Promise<void>;
  cancelIndex?(session?: IndexStatus): Promise<void>;
  clearSearchIndex?(session?: IndexStatus): Promise<void>;
  readIndexStatus?(): Promise<IndexStatus[]>;
}
