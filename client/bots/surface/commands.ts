import { randomSeed } from "../../../shared/bots/avatar";
import type { Bot, BotGroup, BotListUi, BotSettingsValues } from "../../../shared/bots/bot";
import { reorderIds } from "../../workbench/reorder";
import { withoutBot } from "../../../shared/bots/groups";

// Surface 级 Bot / Team 领域变更的纯规则模块（in-process，可脱离 React 树直接单测）。

/** 删除 Bot 时同步清理 settings 中的 bots、history、bookmarks 与 groups 成员关系。 */
export function removeBotSettings(
  values: BotSettingsValues,
  botId: string,
  now: string,
): BotSettingsValues {
  return {
    ...values,
    bots: values.bots.filter((entry) => entry.id !== botId),
    history: values.history.filter((entry) => entry.botId !== botId),
    bookmarks: values.bookmarks?.filter((entry) => entry.botId !== botId),
    groups: withoutBot(values.groups ?? [], botId, now),
  };
}

/** 删除 Bot 时同步清理列表 UI 偏好（折叠状态、置顶会话、会话排序）。 */
export function removeBotListUi(current: BotListUi, botId: string): BotListUi {
  const { [botId]: _order, ...chatOrder } = current.chatOrder;
  return {
    ...current,
    collapsed: current.collapsed.filter((id) => id !== botId),
    pinnedChats: current.pinnedChats.filter((pin) => pin.botId !== botId),
    chatOrder,
  };
}

/** 从 settings 中删除一个团队分组（保留其成员 Bot）。 */
export function deleteTeamSettings(values: BotSettingsValues, groupId: string): BotSettingsValues {
  return {
    ...values,
    groups: (values.groups ?? []).filter((entry) => entry.id !== groupId),
  };
}

/** 构造复制 Bot 的完整对象：保留宿主与库引用、刷新头像种子，且不继承导出剥离的本地特权。 */
export function buildDuplicateBot(original: Bot, imported: Bot, seed = randomSeed()): Bot {
  return {
    ...imported,
    name: `${original.name} copy`,
    hostId: original.hostId,
    cwd: original.cwd,
    alwaysAllow: original.alwaysAllow,
    skillIds: original.skillIds,
    mcpServerIds: original.mcpServerIds,
    avatar: { ...original.avatar, seed },
  };
}

/** 从本机 provider 列表中选取默认就绪 provider（优先 claude）。 */
export function readyDefaultProvider(
  providers: readonly { provider: string; status: string }[] | undefined,
): string {
  const ready = (providers ?? []).filter((entry) => entry.status === "ready");
  return (ready.find((entry) => entry.provider === "claude") ?? ready[0])?.provider ?? "";
}

/**
 * 计算将 bot 上移/下移一位的 settings 变更函数；若不可移动（边界、幕僚长或跨置顶区）返回 undefined。
 */
export function buildMoveBotMutation(
  bot: Bot,
  delta: -1 | 1,
  context: {
    listed: readonly Bot[];
    openTab: { bots: readonly Bot[]; group?: BotGroup | null } | null;
    now?: () => string;
  },
): ((values: BotSettingsValues) => BotSettingsValues) | undefined {
  const shown = context.openTab?.bots ?? context.listed;
  const index = shown.findIndex((entry) => entry.id === bot.id);
  const neighbour = shown[index + delta];
  if (index === -1 || !neighbour) return undefined;
  const swap = (ids: readonly string[]) =>
    ids.map((id) => (id === bot.id ? neighbour.id : id === neighbour.id ? bot.id : id));
  const group = context.openTab?.group;
  if (group) {
    if (bot.id === group.leadId || neighbour.id === group.leadId) return undefined;
    return (values) => ({
      ...values,
      groups: (values.groups ?? []).map((entry) =>
        entry.id === group.id
          ? {
              ...entry,
              memberIds: swap(entry.memberIds),
              updatedAt: (context.now ?? (() => new Date().toISOString()))(),
            }
          : entry,
      ),
    });
  }
  if (neighbour.pinned !== bot.pinned) return undefined;
  return (values) => {
    const order = swap(values.bots.map((entry) => entry.id));
    return { ...values, bots: order.map((id) => values.bots.find((entry) => entry.id === id)!) };
  };
}

/**
 * 计算把 bot 拖到目标 bot 前/后的 settings 变更函数；不可移动（同一项、幕僚长位置、跨置顶区）返回 undefined。
 * 仅重排当前列表可见的 bot，隐藏项（如已归档）保持原位。
 */
export function buildReorderBotMutation(
  botId: string,
  targetId: string,
  after: boolean,
  context: {
    listed: readonly Bot[];
    openTab: { bots: readonly Bot[]; group?: BotGroup | null } | null;
    now?: () => string;
  },
): ((values: BotSettingsValues) => BotSettingsValues) | undefined {
  const shown = context.openTab?.bots ?? context.listed;
  const bot = shown.find((entry) => entry.id === botId);
  const target = shown.find((entry) => entry.id === targetId);
  if (!bot || !target || bot.id === target.id) return undefined;
  const ids = shown.map((entry) => entry.id);
  const next = reorderIds(ids, bot.id, target.id, after);
  if (next.every((id, index) => id === ids[index])) return undefined;
  // 把新顺序回填到原有槽位：不在可见列表中的 id 保持原位。
  const refill = (all: readonly string[]) => {
    const visible = new Set(ids);
    const queue = next.filter((id) => all.includes(id));
    return all.map((id) => (visible.has(id) ? queue.shift()! : id));
  };
  const group = context.openTab?.group;
  if (group) {
    // 幕僚长固定在首位，不能被拖动，也不能被越过。
    if (bot.id === group.leadId) return undefined;
    if (group.leadId && next.indexOf(group.leadId) !== ids.indexOf(group.leadId)) return undefined;
    return (values) => ({
      ...values,
      groups: (values.groups ?? []).map((entry) =>
        entry.id === group.id
          ? {
              ...entry,
              memberIds: refill(entry.memberIds),
              updatedAt: (context.now ?? (() => new Date().toISOString()))(),
            }
          : entry,
      ),
    });
  }
  if (target.pinned !== bot.pinned) return undefined;
  return (values) => {
    const order = refill(values.bots.map((entry) => entry.id));
    return { ...values, bots: order.map((id) => values.bots.find((entry) => entry.id === id)!) };
  };
}
