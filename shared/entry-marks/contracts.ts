import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * 条目颜色标记：给项目、工作区、会话与机器人条目设置一种颜色，对应条目以该颜色边框围住作为提醒标记。
 * 所有条目键都包含类型前缀与稳定 ID，并按配置 Host 持久化，跨设备共享。
 */
export const ENTRY_MARK_COLOR_IDS = [
  "blue",
  "violet",
  "pink",
  "coral",
  "orange",
  "yellow",
  "green",
  "teal",
] as const;

export type EntryMarkColor = (typeof ENTRY_MARK_COLOR_IDS)[number];

export const entryMarkColorSchema = z.enum(ENTRY_MARK_COLOR_IDS);

export interface EntryMarkColorMeta {
  id: EntryMarkColor;
  hex: string;
  /** 中文色名，经 `tr()` 翻译为英文。 */
  label: string;
}

/** 调色板顺序与色值：与参考图的浅色圆点一致，在深色与浅色主题下都有足够辨识度。 */
export const ENTRY_MARK_COLORS = [
  { id: "blue", hex: "#6EA8FE", label: "蓝色" },
  { id: "violet", hex: "#B197FC", label: "紫色" },
  { id: "pink", hex: "#F783AC", label: "粉色" },
  { id: "coral", hex: "#FA8072", label: "珊瑚红" },
  { id: "orange", hex: "#FFA94D", label: "橙色" },
  { id: "yellow", hex: "#FFE066", label: "黄色" },
  { id: "green", hex: "#8CE99A", label: "绿色" },
  { id: "teal", hex: "#66D9E8", label: "青色" },
] as const satisfies readonly EntryMarkColorMeta[];

const COLOR_META = new Map<string, EntryMarkColorMeta>(
  ENTRY_MARK_COLORS.map((color) => [color.id, color]),
);

export function isEntryMarkColor(value: unknown): value is EntryMarkColor {
  return typeof value === "string" && COLOR_META.has(value);
}

export function entryMarkColorMeta(
  color: EntryMarkColor | null | undefined,
): EntryMarkColorMeta | undefined {
  return color ? COLOR_META.get(color) : undefined;
}

/** 条目颜色标记文档：`marks` 的键为带类型前缀的稳定条目键，值为颜色 ID。 */
export const entryMarkSettings = defineSettings({
  id: "entry-marks",
  scope: "host",
  version: 1,
  schema: z.object({
    marks: z.record(z.string().min(1).max(512), entryMarkColorSchema).default({}),
  }),
  migrate: (values) => values,
});

export type EntryMarkSettingsValues = z.output<typeof entryMarkSettings.schema>;
export type EntryMarks = Readonly<Record<string, EntryMarkColor>>;

const keyOf = (parts: readonly string[]) => JSON.stringify(parts);

/**
 * 项目以分支键标识（可能是关联键或单 Host 键）。设置标记时写入当前键，读取时按当前键优先、
 * 历史别名兜底的顺序匹配，Host 上下线或关联关系变化后标记仍然生效。
 */
export function projectEntryMarkKey(projectKey: string): string {
  return keyOf(["project", projectKey]);
}

export function projectEntryMarkKeys(
  projectKey: string,
  aliases?: readonly string[],
): readonly string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const candidate of [projectKey, ...(aliases ?? [])]) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    keys.push(projectEntryMarkKey(candidate));
  }
  return keys;
}

export function workspaceEntryMarkKey(hostId: string, workspaceId: string): string {
  return keyOf(["workspace", hostId, workspaceId]);
}

/** 会话 ID 在 Host 内唯一，包含 Host ID 以区分多 Host。 */
export function sessionEntryMarkKey(hostId: string, agentId: string): string {
  return keyOf(["session", hostId, agentId]);
}

export function botEntryMarkKey(hostId: string, botId: string): string {
  return keyOf(["bot", hostId, botId]);
}

/** 按键顺序查找第一个有效颜色：调用方把当前主键放在最前，别名依次排在后面。 */
export function findEntryMarkColor(
  marks: EntryMarks,
  keys: readonly string[],
): EntryMarkColor | undefined {
  for (const key of keys) {
    const value = marks[key];
    if (isEntryMarkColor(value)) return value;
  }
  return undefined;
}

/** 写入或清除标记：先清除该条目的所有键（含项目别名），再按主键写入新颜色；`null` 表示清除。 */
export function applyEntryMarkColor(
  marks: EntryMarks,
  keys: readonly string[],
  color: EntryMarkColor | null,
): Record<string, EntryMarkColor> {
  const next: Record<string, EntryMarkColor> = { ...marks };
  for (const key of keys) delete next[key];
  if (color && keys.length > 0) next[keys[0]!] = color;
  return next;
}
