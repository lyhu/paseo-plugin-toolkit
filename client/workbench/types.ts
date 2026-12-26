import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { NativeProjectGroup } from "../project-tree/native-groups";
import type { IndexStatus } from "../../shared/workbench/search";
import type { PersonalAIState } from "../../shared/workbench/ai";

export type SearchScope = "all" | "project" | "workspace" | "session" | "host" | "memory";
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
export interface WorkbenchMemory {
  id: string;
  title: string;
  body: string;
  scope: string;
  confirmed: boolean;
  enabled: boolean;
  source?: string;
  session?: WorkbenchSession;
}
export interface WorkbenchSkill {
  id: string;
  name: string;
  description: string;
  path: string;
  enabled: boolean;
  builtin?: boolean;
  loaded?: boolean;
  content?: string;
}
export interface WorkbenchPlan {
  sourceAgentId?: string;
  provider?: string;
  prompt?: string;
  id: string;
  revision: number;
  title: string;
  kind: string;
  status: string;
  serverId: string;
  path?: string;
  projectId?: string;
  workspaceId?: string;
  error?: string;
  steps?: string[];
  result?: { serverId: string; workspaceId?: string; agentId?: string };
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
  memories: WorkbenchMemory[];
  skills: WorkbenchSkill[];
  plans: WorkbenchPlan[];
  loading: boolean;
  editable: boolean;
  error?: string;
  ai: {
    initialized: boolean;
    root?: string;
    workspaceId?: string;
    serverId: string;
    error?: string;
    referenceProject?: PersonalAIState["referenceProject"];
  };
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
  setAIReference(project?: PersonalAIState["referenceProject"]): Promise<void>;
  saveMemory(input: {
    id?: string;
    title: string;
    body: string;
    scope: string;
    confirmed: boolean;
    enabled: boolean;
    source?: string;
    session?: WorkbenchSession;
  }): Promise<void>;
  removeMemory(id: string): Promise<void>;
  toggleSkill(id: string, enabled: boolean): Promise<void>;
  saveSkill(input: { name: string; slug: string; content: string }): Promise<void>;
  executePlan(id: string, revision: number): Promise<void>;
  cancelPlan(id: string, revision: number): Promise<void>;
  editPlan?(
    plan: WorkbenchPlan,
    update: {
      title: string;
      serverId: string;
      path: string;
      workspaceId?: string;
      prompt?: string;
    },
  ): Promise<void>;
}
export type WorkbenchModelHook = (props: PluginScreenProps) => WorkbenchModel;
