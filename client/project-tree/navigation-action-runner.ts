import { getPaseoClient, type PluginClientContext } from "@getpaseo/plugin/client";
import {
  archiveTitle,
  deleteSession,
  renameTitle,
  startTitle,
} from "../../shared/session-title/contracts";
import { validManualTitle } from "../../shared/session-title/title";
import { tr } from "../i18n";
import { sessionActionError } from "../session-title/sessions";
import {
  createGroupTabs,
  deleteGroupTabs,
  hideProjectPreferenceUpdate,
  renameGroupTabs,
} from "../workbench/groups";
import type { WorkbenchModel } from "../workbench/types";
import { workspaceKey, type LiveState } from "./agent-state";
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
      confirmArchive?: boolean;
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
  | "delete-group"
  | "archive-workspace"
  | "archive-session"
  | "delete-session";

export interface ActionRunnerContext {
  model: Pick<WorkbenchModel, "editable" | "preferences" | "savePreferences" | "refresh">;
  client: Pick<PluginClientContext, "rpc">;
  configurationHost?: string;
  setPinned(key: string, pinned: boolean, aliases?: readonly string[]): void;
  onGroupDeleted(groupId: string): void;
  refreshCatalog(): void;
}

export function formatActionError(cause: unknown): string {
  return sessionActionError(cause instanceof Error ? cause.message : String(cause));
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
  if (target.kind === "session") return 400;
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
  const trimmed = draft.trim();
  if (step === "new-group") return trimmed.length > 0 && trimmed.length <= 120;
  if (target.kind === "project") return trimmed.length <= 200;
  if (!trimmed.length) return false;
  if (target.kind === "session") return validManualTitle(draft);
  return trimmed.length <= (target.kind === "group" ? 120 : 200);
}

export function renameValidationMessage(
  target: NavigationMenuTarget,
  step: MenuStep,
  draft: string,
): string {
  const trimmed = draft.trim();
  if (step === "new-group") {
    if (!trimmed) return tr("请输入分组名称");
    if (trimmed.length > 120) return tr("分组名称不能超过 120 个字符");
    return "";
  }
  if (target.kind === "project") {
    return trimmed.length > 200 ? tr("项目名称不能超过 200 个字符") : "";
  }
  if (!trimmed) {
    if (target.kind === "group") return tr("请输入分组名称");
    if (target.kind === "workspace") return tr("请输入工作区名称");
    return tr("请输入会话标题");
  }
  if (target.kind === "session" && !validManualTitle(draft)) {
    return tr("会话标题格式无效或过长");
  }
  const limit = target.kind === "group" ? 120 : 200;
  if (trimmed.length > limit) {
    return tr("名称不能超过 {0} 个字符", { "0": limit });
  }
  return "";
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

export async function executeConfirmation(
  target: NavigationMenuTarget,
  step: MenuStep,
  pinned: boolean,
  ctx: ActionRunnerContext,
): Promise<void> {
  if (step === "remove-project" && target.kind === "project") {
    const projectIds = target.projectIds ?? [];
    // 按 ADR-0001：移除项目时同步取消该项目下工作区的置顶（及旧版项目键/别名置顶）。
    const pinnedKeysToRemove = [
      ...(target.workspaceKeys ?? []),
      target.pinKey,
      ...(target.aliases ?? []),
    ];
    await ctx.model.savePreferences(
      hideProjectPreferenceUpdate(ctx.model.preferences, projectIds, pinnedKeysToRemove),
    );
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
    if (pinned) ctx.setPinned(targetPinKey(target), false);
    ctx.refreshCatalog();
    return;
  }
  if (step === "archive-session" && target.kind === "session") {
    if (isOnConfigurationHost(target.hostId, ctx.configurationHost)) {
      const result = await ctx.client.rpc(archiveTitle, { agentId: target.agentId });
      if (!result.archived) throw new Error(tr("会话归档未完成，请检查连接后重试。"));
    } else {
      // 非配置 Host 会话直接走原生 Paseo SDK 归档，绝不把远端 agentId 错发到配置 Host。
      const result = await getPaseoClient(target.hostId).agents.ref(target.agentId).archive();
      if (!result?.archivedAt) throw new Error(tr("会话归档未完成，请检查连接后重试。"));
    }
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
