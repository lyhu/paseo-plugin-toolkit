import { z } from "zod";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { paseoHome } from "../models/storage";
import { createRevisionedJsonStore } from "../storage/revisioned-json";
import {
  defaultWorkbenchState,
  LEGACY_FAVORITES_GROUP_NAME,
  OUTDATED_CLIENT_ERROR,
  preferencesSchema,
  workbenchStateSchema,
  readWorkbenchState,
  saveWorkbenchPreferences,
  saveWorkbenchMemory,
  removeWorkbenchMemory,
} from "../../shared/workbench/state";
const legacyPreferences = z.looseObject({
  tabs: z.array(z.looseObject({ id: z.string(), kind: z.string() })).max(100),
  favorites: z.array(z.string()).max(5000),
});

// 仅在读取存档时转换，避免旧客户端写入缺少置顶字段的偏好覆盖现有置顶。
export function migrateFavorites(value: unknown) {
  if (!value || typeof value !== "object" || !("favorites" in value)) return value;
  const legacy = legacyPreferences.safeParse(value);
  if (!legacy.success) return value;
  const { favorites, tabs, ...rest } = legacy.data;
  const index = tabs.findIndex((tab) => tab.kind === "favorites");
  const groups = tabs.filter((tab) => tab.kind !== "favorites");
  if (favorites.length) {
    let id = tabs[index]?.id ?? "favorites";
    for (let i = 2; groups.some((tab) => tab.id === id); i++) id = "favorites-" + i;
    groups.splice(Math.max(0, index), 0, {
      ...tabs[index],
      id,
      kind: "manual",
      name: LEGACY_FAVORITES_GROUP_NAME,
      projectIds: favorites,
    });
  }
  return { ...rest, tabs: groups };
}

export function createWorkbenchStateStore(home = paseoHome()) {
  return createRevisionedJsonStore({
    filename: join(home, "toolkit", "workbench", "state.json"),
    schema: workbenchStateSchema.extend({
      preferences: z.preprocess(
        migrateFavorites,
        preferencesSchema.extend({
          pinnedWorkspaces: preferencesSchema.shape.pinnedWorkspaces.default([]),
        }),
      ),
    }),
    create: defaultWorkbenchState,
    concurrencyError: "工作台已在其他设备更新，请刷新后重试。",
  });
}
export function registerWorkbenchState(server: PluginServerContext) {
  const store = createWorkbenchStateStore();
  server.handle(readWorkbenchState, () => store.read());
  server.handle(saveWorkbenchPreferences, ({ revision, preferences }) => {
    const parsed = preferencesSchema.safeParse(preferences);
    if (!parsed.success) throw new Error(OUTDATED_CLIENT_ERROR);
    return store.update(revision, (state) => ({ ...state, preferences: parsed.data }));
  });
  server.handle(saveWorkbenchMemory, ({ revision, id, ...memory }) =>
    store.update(revision, (state) => {
      if (id && !state.memories.some((m) => m.id === id))
        throw new Error("记忆不存在，请刷新后重试。");
      const next = { ...memory, id: id ?? randomUUID(), updatedAt: new Date().toISOString() };
      return { ...state, memories: [next, ...state.memories.filter((m) => m.id !== id)] };
    }),
  );
  server.handle(removeWorkbenchMemory, ({ revision, id }) =>
    store.update(revision, (state) => ({
      ...state,
      memories: state.memories.filter((m) => m.id !== id),
    })),
  );
  return store;
}
