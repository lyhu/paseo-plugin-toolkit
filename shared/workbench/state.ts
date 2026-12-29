import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const id = z.string().trim().min(1).max(500);
const title = z.string().trim().min(1).max(120);
export const preferencesSchema = z.object({
  tabs: z
    .array(
      z.object({
        id,
        name: title,
        kind: z.enum(["host", "manual"]),
        hostId: id.optional(),
        projectIds: z.array(id).max(5000).optional(),
        projectOrder: z.array(id).max(5000).optional(),
        workspacesOnly: z.boolean().optional(),
      }),
    )
    .max(101), // 旧版 100 个普通分组已有数据时，仍能容纳迁移产生的分组。
  // 沿用旧字段以兼容快照。工作区用 [Host, 工作区 ID]，项目用三段式项目分支键，顺序混排。
  pinnedWorkspaces: z.array(z.string().min(1).max(2048)).max(5000),
  // 仅插件导航视图生效的项目自定义显示名，键为三段式项目分支键。
  projectNames: z
    .record(z.string().min(1).max(2048), z.string().trim().min(1).max(200))
    .refine((names) => Object.keys(names).length <= 5000, "项目自定义名称最多 5000 条。")
    .optional(),
  // 仅插件导航视图生效的已隐藏项目 ID 列表（最多 5000 条），可在侧栏底部「已隐藏的项目」中恢复或清除失效记录。
  hiddenProjects: z.array(z.string().min(1).max(2048)).max(5000).optional(),
  projectOrder: z.array(z.string().min(1).max(2048)).max(5000).optional(),
  hostOrder: z.array(id).max(5000).optional(),
  scenarioProjects: z.record(z.string().max(40), z.array(id).max(5000)).optional(),
  focusTasks: z.array(z.object({ id, title, done: z.boolean() })).max(500),
});
export const workbenchStateSchema = z.object({
  schemaVersion: z.literal(1),
  revision: z.number().int().nonnegative(),
  preferences: preferencesSchema,
});
export type WorkbenchState = z.infer<typeof workbenchStateSchema>;
export const defaultWorkbenchState = (): WorkbenchState => ({
  schemaVersion: 1,
  revision: 0,
  preferences: {
    tabs: [],
    pinnedWorkspaces: [],
    focusTasks: [],
  },
});
export const readWorkbenchState = defineRpc({
  name: "workbench.state.read",
  input: z.object({}),
  output: workbenchStateSchema,
});
/** 旧版收藏迁移为普通分组时使用的名称；客户端按当前语言显示。 */
export const LEGACY_FAVORITES_GROUP_NAME = "原收藏";
export const OUTDATED_CLIENT_ERROR =
  "当前设备的 Toolkit 插件版本过旧，无法保存工作台设置，请升级插件后重试。";
// 旧客户端仍提交 favorites 字段；允许通过输入校验，再由服务端给出可读的升级提示。
const legacyPreferencesInput = z.looseObject({ favorites: z.array(z.unknown()) });
export const saveWorkbenchPreferences = defineRpc({
  name: "workbench.preferences.save",
  input: z.object({
    revision: z.number().int().nonnegative(),
    preferences: z.union([preferencesSchema, legacyPreferencesInput]),
  }),
  output: workbenchStateSchema,
});
