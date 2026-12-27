import type { Bot } from "../../../shared/bots/bot";

/** 身份页编辑的 Bot 字段：头像、名称、头衔、简介与语音。 */
export const IDENTITY_FIELDS = [
  "avatar",
  "name",
  "title",
  "description",
  "voice",
] as const satisfies readonly (keyof Bot)[];

export type IdentityField = (typeof IDENTITY_FIELDS)[number];
/** 身份页尚未保存的修改：只记录与已保存值不同的字段。 */
export type IdentityEdits = Partial<Pick<Bot, IdentityField>>;

const FIELD_SET: ReadonlySet<string> = new Set(IDENTITY_FIELDS);

export function isIdentityField(field: string): field is IdentityField {
  return FIELD_SET.has(field);
}

/** 字段值相等；头像与语音是只含基本类型的对象，按键浅比较（缺省键等同 undefined）。 */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => left[key] === right[key]);
}

/** 身份页显示的 Bot：已保存值叠加未保存修改。 */
export function draftBot(bot: Bot, edits: IdentityEdits): Bot {
  return Object.keys(edits).length ? { ...bot, ...edits } : bot;
}

/** 合并一次修改；改回与已保存值相同的字段不再算作未保存修改。 */
export function editIdentity(bot: Bot, edits: IdentityEdits, patch: IdentityEdits): IdentityEdits {
  const next: Record<string, unknown> = { ...edits, ...patch };
  for (const field of IDENTITY_FIELDS)
    if (field in next && same(next[field], bot[field])) delete next[field];
  return next as IdentityEdits;
}

/** 点击「保存」时提交给 Bot 的 patch；为空表示没有未保存修改。 */
export function pendingIdentity(bot: Bot, edits: IdentityEdits): IdentityEdits {
  return editIdentity(bot, {}, edits);
}

/** 把一次 patch 拆成身份字段（进入草稿）和其他字段（照常立即提交）。 */
export function splitIdentityPatch(patch: Partial<Bot>): {
  identity: IdentityEdits;
  rest: Partial<Bot>;
} {
  const identity: Record<string, unknown> = {};
  const rest: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(patch))
    (isIdentityField(field) ? identity : rest)[field] = value;
  return { identity: identity as IdentityEdits, rest: rest as Partial<Bot> };
}
