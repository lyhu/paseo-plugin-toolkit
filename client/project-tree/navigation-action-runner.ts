import { getPaseoClient, type PluginClientContext } from "@getpaseo/plugin/client";
import {
  archiveTitle,
  deleteSession,
  renameTitle,
  startTitle,
} from "../../shared/session-title/contracts";
import { MANUAL_TITLE_LIMIT, validManualTitle } from "../../shared/session-title/title";
import { tr } from "../platform/i18n";
import { sessionActionError } from "../session-title/sessions";
import { showSessionArchiveUndo } from "../session-title/archive-undo";
import { unarchiveSession } from "../session-title/unarchive";
import { createGroupTabs, deleteGroupTabs, renameGroupTabs } from "../workbench/groups";
import type { WorkbenchModel } from "../workbench/types";
import { workspaceKey, type LiveState } from "../ui/sidebar/agent-state";
import type { MenuAnchor } from "./menu-anchor";

export type NavigationMenuAnchor = MenuAnchor;

export interface GroupMenuItem {
  label: string;
  icon: string;
  run(): void | Promise<void>;
}

export type NavigationMenuTarget = {
  groupItems?: GroupMenuItem[];
  projectIds?: string[];
  fromGroup?: string;
} & (
  | {
      kind: "project";
      coordinate: string;
      pinKey: string;
      /** 项目的全部历史分支键，用于匹配和清理置顶、隐藏与名称记录。 */
      aliases?: string[];
      /** 该项目下的所有工作区键（[hostId, workspaceId]），移除项目时用于同步取消置顶。 */
      workspaceKeys?: string[];
      name: string;
      /** 项目根目录的绝对路径；多 Host 关联项目取首个有路径的实例。 */
      path?: string;
      /** 各 Host 实例的项目根目录；「在 Finder 中显示」只取本机 daemon 上的路径。 */
      hostPaths?: ReadonlyArray<{ hostId: string; path: string }>;
      /** Paseo 原生项目名；自定义名称清空或与它相同时移除覆盖记录。 */
      originalName?: string;
      removalScope?: string;
      enabled: boolean;
      anchor: NavigationMenuAnchor;
    }
  | {
      kind: "group-tools";
      name: string;
      enabled: boolean;
      anchor: NavigationMenuAnchor;
    }
  | {
      kind: "group";
      groupId: string;
      name: string;
      enabled: boolean;
      anchor: NavigationMenuAnchor;
      /** 菜单顶部与「新建分组」同组的新建项（手动分组的「添加项目…」）。 */
      createItems?: ReadonlyArray<GroupMenuItem>;
    }
  | {
      kind: "workspace";
      coordinate: string;
      confirmArchive?: boolean;
      hostId: string;
      workspaceId: string;
      name: string;
      cwd?: string;
      enabled: boolean;
      anchor: NavigationMenuAnchor;
      /** 菜单顶部的新建项（新建 Agent 会话、新建终端等），由侧栏按平台与能力生成。 */
      createItems?: ReadonlyArray<{ label: string; icon: string; run(): void | Promise<void> }>;
    }
  | {
      kind: "session";
      coordinate: string;
      hostId: string;
      workspaceId: string;
      agentId: string;
      title?: string;
      state: LiveState;
      enabled: boolean;
      busy: boolean;
      anchor: NavigationMenuAnchor;
    }
);

export type MenuStep =
  | "menu"
  | "rename"
  | "new-group"
  | "membership"
  | "remove-project"
  | "force-remove-project"
  | "delete-group"
  | "archive-workspace"
  | "delete-session";

export interface ActionRunnerContext {
  model: Pick<
    WorkbenchModel,
    "editable" | "preferences" | "savePreferences" | "updatePinned" | "refresh"
  >;
  client: Pick<PluginClientContext, "rpc">;
  configurationHost?: string;
  setPinned(key: string, pinned: boolean, aliases?: readonly string[]): void;
  onGroupDeleted(groupId: string): void;
  refreshCatalog(): void;
  /** 归档后展示右侧「会话列表」，确保列表顶部的撤销提示可见。 */
  openSessionList?(workspaceId: string): void;
}

export function formatActionError(cause: unknown): string {
  return sessionActionError(cause instanceof Error ? cause.message : String(cause));
}

/** Paseo 原生移除项目被工作区警告拦下（ProjectRemoveBlockedError 的跨包结构判断）。 */
export function isProjectRemoveBlocked(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    Array.isArray((cause as { blocked?: unknown }).blocked)
  );
}

interface ProjectRemoveResultLike {
  status?: "removed" | "blocked";
  blocked?: unknown;
}

function projectRemoveBlockedError(blocked: unknown): Error {
  const entries = Array.isArray(blocked) ? blocked : [];
  const warnings = entries.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const list = (entry as { warnings?: unknown }).warnings;
    return Array.isArray(list)
      ? list.flatMap((warning) => {
          if (typeof warning === "string") return [warning];
          if (typeof warning !== "object" || warning === null) return [];
          const message = (warning as { message?: unknown }).message;
          return typeof message === "string" && message ? [message] : [];
        })
      : [];
  });
  return Object.assign(
    new Error(
      warnings.length
        ? tr("仍有工作区未通过移除检查：{0}", { "0": warnings.join("；") })
        : tr("仍有工作区未通过移除检查，项目未被移除。"),
    ),
    { blocked: entries },
  );
}

function causeMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * 未全部完成的项目移除：汇总各 Host 的失败原因，附带尚未移除的实例（`remainingProjectIds`）。
 * 只要有一台 Host 被工作区警告拦下就保留 `blocked`，让界面进入强制移除确认。
 */
function projectRemoveIncompleteError(
  causes: readonly unknown[],
  remainingProjectIds: string[],
  removedCount: number,
): Error {
  const blocked = causes.flatMap((cause) =>
    isProjectRemoveBlocked(cause) ? (cause as { blocked: unknown[] }).blocked : [],
  );
  const detail = [...new Set(causes.map(causeMessage).filter(Boolean))].join("；");
  const message =
    removedCount > 0
      ? tr("已从 {0} 台 Host 移除，其余 Host 未完成：{1}", { "0": removedCount, "1": detail })
      : detail;
  return Object.assign(new Error(message), {
    remainingProjectIds,
    ...(causes.some(isProjectRemoveBlocked) ? { blocked } : {}),
  });
}

/** 项目移除未全部完成时尚未移除的实例；其他错误返回 null。 */
export function projectRemoveRemaining(cause: unknown): string[] | null {
  const remaining = (cause as { remainingProjectIds?: unknown } | null)?.remainingProjectIds;
  return Array.isArray(remaining) && remaining.every((id) => typeof id === "string")
    ? (remaining as string[])
    : null;
}

export function isOnConfigurationHost(hostId: string, configurationHost?: string): boolean {
  return !configurationHost || hostId === configurationHost;
}

export function sessionUsesPluginRpcReason(
  target: NavigationMenuTarget,
  configurationHost?: string,
): string {
  if (target.kind !== "session") return "";
  if (isOnConfigurationHost(target.hostId, configurationHost)) return "";
  return tr("仅配置 Host 支持此会话操作");
}

export function renameMaxLength(target: NavigationMenuTarget, step: MenuStep): number {
  if (step === "new-group" || target.kind === "group") return 120;
  if (target.kind === "session") return MANUAL_TITLE_LIMIT;
  return 200;
}

/**
 * 校验重命名 / 新建分组输入。
 * 必须优先判断 `step === "new-group"`，避免从项目菜单打开新建分组时套用「项目可留空」规则。
 */
export function isRenameDraftValid(
  target: NavigationMenuTarget,
  step: MenuStep,
  draft: string,
): boolean {
  return !renameValidationMessage(target, step, draft);
}

export function renameValidationMessage(
  target: NavigationMenuTarget,
  step: MenuStep,
  draft: string,
): string {
  const group = step === "new-group" || target.kind === "group";
  const session = !group && target.kind === "session";
  const trimmed = draft.trim();
  if (!trimmed) {
    if (group) return tr("请输入分组名称");
    if (target.kind === "project") return "";
    return tr(session ? "请输入会话标题" : "请输入工作区名称");
  }
  const limit = renameMaxLength(target, step);
  if ((session ? draft : trimmed).length > limit)
    return tr("名称不能超过 {0} 个字符", { "0": limit });
  return session && !validManualTitle(draft) ? tr("会话标题格式无效或过长") : "";
}

export function targetLabel(target: NavigationMenuTarget): string {
  if (target.kind === "session") return target.title || tr("未命名会话");
  return target.name;
}

export function targetPinKey(target: NavigationMenuTarget): string {
  if (target.kind === "project") return target.pinKey;
  if (target.kind === "workspace") return workspaceKey(target.hostId, target.workspaceId);
  return "";
}

export function targetPinAliases(target: NavigationMenuTarget): string[] {
  const key = targetPinKey(target);
  return target.kind === "project" ? (target.aliases ?? [key]) : [key];
}

export function unavailableReason(target: NavigationMenuTarget): string {
  if (!target.enabled) {
    return target.kind === "group" || target.kind === "project" || target.kind === "group-tools"
      ? tr("配置 Host 当前不可编辑，请等待恢复连接。")
      : tr("当前 Host 离线，暂不可操作");
  }
  if (target.kind === "session" && target.busy) return tr("请等待会话执行完成后再操作");
  return "";
}

export async function executeRenameOrNewGroup(
  target: NavigationMenuTarget,
  step: MenuStep,
  draft: string,
  ctx: ActionRunnerContext,
): Promise<void> {
  const name = draft.trim();
  const projectIds = target.projectIds ?? [];
  if (step === "new-group") {
    await ctx.model.savePreferences({
      tabs: createGroupTabs(ctx.model.preferences.tabs, name, projectIds),
    });
    return;
  }
  if (target.kind === "project") {
    const aliases = targetPinAliases(target);
    const projectNames = Object.fromEntries(
      Object.entries(ctx.model.preferences.projectNames ?? {}).filter(
        ([entry]) => !aliases.includes(entry),
      ),
    );
    if (name && name !== target.originalName) projectNames[target.pinKey] = name;
    await ctx.model.savePreferences({ projectNames });
    return;
  }
  if (target.kind === "group") {
    await ctx.model.savePreferences({
      tabs: renameGroupTabs(ctx.model.preferences.tabs, target.groupId, name),
    });
    return;
  }
  if (target.kind === "workspace") {
    await getPaseoClient(target.hostId).workspaces.ref(target.workspaceId).setTitle(name);
    ctx.refreshCatalog();
    return;
  }
  if (target.kind === "session") {
    if (!isOnConfigurationHost(target.hostId, ctx.configurationHost)) {
      throw new Error(tr("仅配置 Host 支持重命名会话。"));
    }
    await ctx.client.rpc(renameTitle, {
      agentId: target.agentId,
      workspaceId: target.workspaceId,
      previousTitle: target.title ?? null,
      title: name,
    });
    ctx.refreshCatalog();
  }
}

export async function executeGenerateTitle(
  target: Extract<NavigationMenuTarget, { kind: "session" }>,
  ctx: ActionRunnerContext,
): Promise<void> {
  if (!isOnConfigurationHost(target.hostId, ctx.configurationHost)) {
    throw new Error(tr("仅配置 Host 支持生成会话标题。"));
  }
  await ctx.client.rpc(startTitle, {
    agentId: target.agentId,
    workspaceId: target.workspaceId,
    expectedTitle: target.title ?? null,
  });
  ctx.refreshCatalog();
}

/**
 * 直接归档会话，不再弹确认：归档后刷新目录，并在「会话列表」顶部提供约 8 秒「撤销归档」。
 * 归档失败时抛错，由调用方提示原因。
 */
export async function archiveSession(
  target: Extract<NavigationMenuTarget, { kind: "session" }>,
  ctx: ActionRunnerContext,
): Promise<void> {
  if (isOnConfigurationHost(target.hostId, ctx.configurationHost)) {
    const result = await ctx.client.rpc(archiveTitle, { agentId: target.agentId });
    if (!result.archived) throw new Error(tr("会话归档未完成，请检查连接后重试。"));
  } else {
    // 非配置 Host 会话直接走原生 Paseo SDK 归档，绝不把远端 agentId 错发到配置 Host。
    const result = await getPaseoClient(target.hostId).agents.ref(target.agentId).archive();
    if (!result?.archivedAt) throw new Error(tr("会话归档未完成，请检查连接后重试。"));
  }
  ctx.refreshCatalog();
  showSessionArchiveUndo({
    hostId: target.hostId,
    workspaceId: target.workspaceId,
    agentId: target.agentId,
    title: target.title ?? null,
    undo: async () => {
      await unarchiveSession(target.hostId, target.agentId);
      ctx.refreshCatalog();
    },
  });
  // 只有本插件的 Host 才有对应的右侧「会话列表」面板；远端会话仍需展示撤销条目，
  // 但不能用本地工作区布局误开同名工作区。
  if (isOnConfigurationHost(target.hostId, ctx.configurationHost)) {
    ctx.openSessionList?.(target.workspaceId);
  }
}

export async function executeConfirmation(
  target: NavigationMenuTarget,
  step: MenuStep,
  pinned: boolean,
  ctx: ActionRunnerContext,
): Promise<void> {
  if ((step === "remove-project" || step === "force-remove-project") && target.kind === "project") {
    const projectIds = target.projectIds ?? [];
    const instances = projectIds.flatMap((id) => {
      try {
        const parsed: unknown = JSON.parse(id);
        return Array.isArray(parsed) &&
          typeof parsed[0] === "string" &&
          typeof parsed[1] === "string"
          ? [{ id, serverId: parsed[0], projectId: parsed[1] }]
          : [];
      } catch {
        return [];
      }
    });
    if (instances.length === 0) throw new Error(tr("找不到可移除的项目实例。"));
    // 真正调用 Paseo 原生移除：项目会从宿主注销，其工作区随之归档。先不加 force，
    // 有警告时把阻塞错误交给界面，由用户明确确认后再强制移除。
    const force = step === "force-remove-project";
    const results = await Promise.allSettled(
      instances.map(async ({ serverId, projectId }) => {
        const api = getPaseoClient(serverId) as unknown as {
          projects?: {
            remove?: (
              projectId: string,
              options?: { force?: boolean },
            ) => Promise<ProjectRemoveResultLike>;
          };
        };
        const remove = api.projects?.remove;
        if (typeof remove !== "function") {
          throw new Error(tr("当前 Paseo 版本不支持移除项目，请升级到 0.23.0 或更高版本。"));
        }
        const result = await remove.call(
          api.projects,
          projectId,
          force ? { force: true } : undefined,
        );
        if (result?.status === "blocked") throw projectRemoveBlockedError(result.blocked);
        return result;
      }),
    );
    ctx.refreshCatalog();
    const failed = results.flatMap((result, index) =>
      result.status === "rejected" ? [{ id: instances[index]!.id, reason: result.reason }] : [],
    );
    // 部分 Host 已移除时只保留未完成的实例，重试或强制移除不再对已移除的 Host 重复调用；
    // 项目仍在其他 Host 上展示，置顶等全部移除后再取消。
    if (failed.length > 0) {
      throw projectRemoveIncompleteError(
        failed.map((entry) => entry.reason),
        failed.map((entry) => entry.id),
        instances.length - failed.length,
      );
    }
    // 移除成功后同步取消该项目下工作区的置顶及项目键/别名置顶。
    const pinnedKeysToRemove = [
      ...(target.workspaceKeys ?? []),
      target.pinKey,
      ...(target.aliases ?? []),
    ];
    if (ctx.model.updatePinned) {
      const drop = new Set(pinnedKeysToRemove);
      await ctx.model.updatePinned((pins) => pins.filter((key) => !drop.has(key)));
      return;
    }
    const drop = new Set(pinnedKeysToRemove);
    const nextPins = ctx.model.preferences.pinnedWorkspaces.filter((key) => !drop.has(key));
    if (nextPins.length !== ctx.model.preferences.pinnedWorkspaces.length) {
      await ctx.model.savePreferences({ pinnedWorkspaces: nextPins });
    }
    return;
  }
  if (step === "delete-group" && target.kind === "group") {
    await ctx.model.savePreferences({
      tabs: deleteGroupTabs(ctx.model.preferences.tabs, target.groupId),
    });
    ctx.onGroupDeleted(target.groupId);
    return;
  }
  if (step === "archive-workspace" && target.kind === "workspace") {
    await getPaseoClient(target.hostId).workspaces.ref(target.workspaceId).archive();
    if (ctx.model.updatePinned)
      await ctx.model.updatePinned((pins) => pins.filter((key) => key !== targetPinKey(target)));
    else if (pinned) ctx.setPinned(targetPinKey(target), false);
    ctx.refreshCatalog();
    return;
  }
  if (step === "delete-session" && target.kind === "session") {
    if (!isOnConfigurationHost(target.hostId, ctx.configurationHost)) {
      throw new Error(tr("仅配置 Host 支持永久删除会话。"));
    }
    const result = await ctx.client.rpc(deleteSession, {
      agentId: target.agentId,
      workspaceId: target.workspaceId,
      previousTitle: target.title ?? null,
      confirmed: true,
    });
    if (!result.deleted) throw new Error(tr("永久删除未完成，请重试。"));
    ctx.refreshCatalog();
  }
}
