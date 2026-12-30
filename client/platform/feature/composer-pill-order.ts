import type {
  PluginButton,
  PluginButtonRegistration,
  PluginClientContext,
  PluginComposerPillContribution,
} from "@getpaseo/plugin/client";

/**
 * Agent 输入框上方 Toolkit pill 的固定顺序（宿主的「导入会话」在草稿行最前，
 * 宿主的改动统计 pill 始终渲染在全部插件 pill 之后）。
 */
export const COMPOSER_PILL_ORDER = [
  "quick-questions",
  "archive-new",
  "prediction-request",
  "sticky",
] as const;

export type ComposerPillSlot = (typeof COMPOSER_PILL_ORDER)[number];

interface OrderedPill {
  rank: number;
  contribution: PluginComposerPillContribution;
  live?: PluginButtonRegistration;
}

const groupsByClient = new WeakMap<PluginClientContext, Map<string, OrderedPill[]>>();

function groupsFor(client: PluginClientContext): Map<string, OrderedPill[]> {
  let groups = groupsByClient.get(client);
  if (!groups) {
    groups = new Map();
    groupsByClient.set(client, groups);
  }
  return groups;
}

function mount(client: PluginClientContext, pill: OrderedPill) {
  pill.live = undefined;
  pill.live = client.addComposerPill(pill.contribution);
}

/**
 * 按 {@link COMPOSER_PILL_ORDER} 注册 composer pill。
 *
 * 宿主按注册先后追加 pill 且不提供排序字段，而各功能开关与会话发现是异步到达的，直接注册会让
 * 每次打开的顺序都不同。这里按会话（workspaceId + agentId）维护已注册的 pill：新 pill 排在
 * 已有 pill 之前时，先撤下排在它后面的 pill，注册新 pill 后再按顺序重新挂回。重新挂回时使用
 * 合并过全部 `update` 的最新按钮状态，因此禁用态、文案等不会丢失。排在首位的「快捷提问」
 * 永远不会被重挂，其弹层不会因其它 pill 晚到而关闭。
 */
export function addOrderedComposerPill(
  client: PluginClientContext,
  slot: ComposerPillSlot,
  contribution: PluginComposerPillContribution,
): PluginButtonRegistration {
  const groups = groupsFor(client);
  const key = `${contribution.workspaceId}\u0000${contribution.agentId}`;
  const list = groups.get(key) ?? [];
  const rank = COMPOSER_PILL_ORDER.indexOf(slot);
  const pill: OrderedPill = {
    rank,
    contribution: { ...contribution, button: { ...contribution.button } },
  };

  const later = list.filter((entry) => entry.rank > rank);
  for (const entry of later) {
    entry.live?.remove();
    entry.live = undefined;
  }
  const index = list.findIndex((entry) => entry.rank > rank);
  list.splice(index === -1 ? list.length : index, 0, pill);
  groups.set(key, list);

  let failure: unknown;
  try {
    mount(client, pill);
  } catch (error) {
    failure = error;
    list.splice(list.indexOf(pill), 1);
  }
  for (const entry of later) {
    try {
      mount(client, entry);
    } catch {
      // 重挂失败只影响该 pill 本身，不阻断其余 pill 的恢复。
    }
  }
  if (failure !== undefined) {
    if (list.length === 0) groups.delete(key);
    throw failure;
  }

  let removed = false;
  return {
    update(patch: Partial<PluginButton>) {
      if (removed) return;
      pill.contribution = {
        ...pill.contribution,
        button: { ...pill.contribution.button, ...patch },
      };
      pill.live?.update(patch);
    },
    remove() {
      if (removed) return;
      removed = true;
      pill.live?.remove();
      pill.live = undefined;
      const position = list.indexOf(pill);
      if (position !== -1) list.splice(position, 1);
      if (list.length === 0 && groups.get(key) === list) groups.delete(key);
    },
  };
}
