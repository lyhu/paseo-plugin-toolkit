import type { PluginOpenScreenInput, PluginScreenParams } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";

/**
 * 活动页签联动右侧工作区：记录右侧内容归属哪个活动页签，以及每个页签上次在右侧显示的内容。
 *
 * - 归属（claim）：右侧显示某个页签的内容时由内容自身上报，卸载或不可见时撤销。
 *   内置机器人页面通过本模块上报，扩展页签通过 SDK 的 `claim()` 上报。
 * - 记忆（route）：项目记到工作区一级，机器人记到具体页面。每个窗口以内存为准，
 *   持久化只用于冷启动，避免多个窗口互相覆盖。
 */

export type ProjectRoute = { hostId: string; id: string };
export type ScreenRoute = { screenId: string; params: PluginScreenParams };
export type ActivityRoutes = { projects?: ProjectRoute; bots?: ScreenRoute };
export type ActivityRouteState = { routes: ActivityRoutes; claimed: string | null };

// 一次性参数：草稿标识与自动发送的提示词不能在恢复时重放。
const TRANSIENT_PARAMS = new Set(["draftId", "prompt", "chatTitle"]);

let routes: ActivityRoutes = {};
let claims: { owner: string; token: object }[] = [];
let state: ActivityRouteState = { routes, claimed: null };
const listeners = new Set<() => void>();

function publish() {
  state = { routes, claimed: claims.at(-1)?.owner ?? null };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readActivityRouteState(): ActivityRouteState {
  return state;
}

export function useActivityRouteState(): ActivityRouteState {
  return useSyncExternalStore(subscribe, readActivityRouteState, readActivityRouteState);
}

export function subscribeActivityRoutes(listener: () => void): () => void {
  return subscribe(listener);
}

/** 去掉一次性参数，保证恢复页面不会重复发送或复用已完成的草稿。 */
export function sanitizeScreenRoute(route: ScreenRoute): ScreenRoute {
  const params: PluginScreenParams = {};
  for (const [key, value] of Object.entries(route.params)) {
    if (!TRANSIENT_PARAMS.has(key) && typeof value === "string") params[key] = value;
  }
  return { screenId: route.screenId, params };
}

function sameRoute(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function rememberActivityRoute(kind: "projects", route: ProjectRoute): void;
export function rememberActivityRoute(kind: "bots", route: ScreenRoute): void;
export function rememberActivityRoute(
  kind: keyof ActivityRoutes,
  route: ProjectRoute | ScreenRoute,
): void {
  const next =
    kind === "bots"
      ? sanitizeScreenRoute(route as ScreenRoute)
      : { hostId: (route as ProjectRoute).hostId, id: (route as ProjectRoute).id };
  if (sameRoute(routes[kind], next)) return;
  routes = { ...routes, [kind]: next };
  publish();
}

/**
 * 声明右侧当前显示的是 `owner` 的内容。返回撤销函数，多次调用只撤销一次。
 * 多个声明同时存在时以最后一个为准。
 */
export function claimActivityRoute(owner: string, route?: ScreenRoute): () => void {
  const token = {};
  claims = [...claims, { owner, token }];
  if (owner === "bots" && route) rememberActivityRoute("bots", route);
  publish();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    claims = claims.filter((claim) => claim.token !== token);
    publish();
  };
}

/** 冷启动时补齐持久化的记忆，本窗口已有的记忆优先。 */
export function hydrateActivityRoutes(saved: ActivityRoutes): void {
  const next = { ...saved, ...routes };
  if (sameRoute(next, routes)) return;
  routes = next;
  publish();
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export function parseActivityRoutes(raw: string | null | undefined): ActivityRoutes {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const result: ActivityRoutes = {};
    const projects = value?.projects as Partial<ProjectRoute> | undefined;
    if (projects && text(projects.hostId) && text(projects.id)) {
      result.projects = { hostId: projects.hostId, id: projects.id };
    }
    const bots = value?.bots as Partial<ScreenRoute> | undefined;
    if (bots && text(bots.screenId) && bots.params && typeof bots.params === "object") {
      result.bots = sanitizeScreenRoute({ screenId: bots.screenId, params: bots.params });
    }
    return result;
  } catch {
    return {};
  }
}

/** 仅供测试：重置模块状态。 */
export function resetActivityRoutesForTest(): void {
  routes = {};
  claims = [];
  publish();
}

// ---------------------------------------------------------------- 归属判定

/**
 * 判断右侧内容归属的页签：先看可见内容的声明，再看当前工作区路由；都没有时归属未知。
 * Paseo 显示插件页面时 `active.workspace` 为 `null`。
 */
export function resolveActivityOwner(input: {
  claimed: string | null;
  extension: string | undefined;
  workspace: unknown;
  available: readonly string[];
}): string | null {
  const { claimed, extension, workspace, available } = input;
  if (claimed && available.includes(claimed)) return claimed;
  if (extension && available.includes(extension)) return extension;
  if (workspace && available.includes("projects")) return "projects";
  return null;
}

// ---------------------------------------------------------------- 恢复计划

/** 工作区最近活跃时间，用于按最近活跃排序候选工作区。 */
export function workspaceRecency(workspace: {
  lastPromptAt?: string | null;
  statusEnteredAt?: string | null;
  createdAt?: string | null;
}): number {
  return (
    Date.parse(workspace.lastPromptAt ?? workspace.statusEnteredAt ?? workspace.createdAt ?? "") ||
    0
  );
}

/**
 * 项目页签的恢复目标：记忆中的工作区，失效时取最近活跃的可见工作区。
 * `workspaces` 需按最近活跃降序排列；所在 Host 离线的工作区不作为目标。
 */
export function planProjectsRestore<Workspace extends { hostId: string; id: string }>(input: {
  memory: ProjectRoute | undefined;
  workspaces: readonly Workspace[];
  onlineHosts: ReadonlySet<string>;
  localHostId: string;
}): Workspace | null {
  const { memory, workspaces, onlineHosts, localHostId } = input;
  const reachable = workspaces.filter(
    (workspace) => workspace.hostId === localHostId || onlineHosts.has(workspace.hostId),
  );
  const remembered =
    memory &&
    reachable.find((workspace) => workspace.hostId === memory.hostId && workspace.id === memory.id);
  return remembered || reachable[0] || null;
}

export type RestorableBot = { id: string; name: string; archived?: boolean };

/**
 * 机器人页签的恢复目标：记忆中的页面，其次侧栏最后选中的会话，最后回到机器人首页。
 * 记忆指向已删除或已归档的机器人时视为失效。
 */
export function planBotsRestore(input: {
  memory: ScreenRoute | undefined;
  bots: readonly RestorableBot[];
  selection: { botId: string; chatId: string | null } | null;
  newDraftId: () => string;
}): PluginOpenScreenInput {
  const { memory, bots, selection, newDraftId } = input;
  const live = (id: string | undefined) => bots.find((bot) => bot.id === id && !bot.archived);
  if (memory && (!memory.params.botId || live(memory.params.botId))) {
    const params = { ...memory.params };
    if (memory.screenId === "bot-chat" && !params.chatId) params.draftId = newDraftId();
    return { screenId: memory.screenId, params };
  }
  const bot = selection ? live(selection.botId) : undefined;
  if (selection && bot) {
    return {
      screenId: "bot-chat",
      params: {
        botId: bot.id,
        title: bot.name,
        ...(selection.chatId ? { chatId: selection.chatId } : { draftId: newDraftId() }),
      },
    };
  }
  return { screenId: "bots" };
}

// ---------------------------------------------------------------- 导航树定位

const locateListeners = new Map<string, Set<() => void>>();

/** 请求项目导航树在右侧工作区就绪后定位并滚动到当前工作区。 */
export function requestActivityLocate(hostId: string): void {
  for (const listener of locateListeners.get(hostId) ?? []) listener();
}

export function subscribeActivityLocate(hostId: string, listener: () => void): () => void {
  let set = locateListeners.get(hostId);
  if (!set) {
    set = new Set();
    locateListeners.set(hostId, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) locateListeners.delete(hostId);
  };
}
