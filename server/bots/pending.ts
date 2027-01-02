import { BOT_LABEL, isBotLocal, type Bot } from "../../shared/bots/bot";
import {
  approvalChatTarget,
  comparePendingItems,
  pendingItemKey,
  pendingItems,
  type PendingItem,
  type PendingPermissionInput,
} from "../../shared/bots/pending";
import type { pendingListRpc } from "../../shared/bots/rpc/pending";
import type { z } from "zod";
import type { Task } from "../../shared/bots/tasks";
import { hasPendingMigration } from "./bot-home";
import { DEFAULT_CHAT_CACHE_TTL_MS } from "./control-plane/chat-cache";
import type { BotsHost } from "./host";
import { interactions } from "./interactions";
import { listMatchingAgents, type ListedAgent } from "../platform/paseo/agents";
import { listPendingProposals } from "./proposals";
import { taskStore, tasksEnabled } from "./tasks";
import { WorkIndex } from "./work-items";

// 只读聚合：宿主 pending permission、插件 pending proposal、等待回答的 interaction，
// 以及任务编排里需要关注的任务和等待回答的 Gate。
// 每一类单独容错，某一类读取失败时只把它的 coverage 标成 false，不拖垮整个列表。

const PAGE = 100;

export type PendingWork = z.infer<typeof pendingListRpc.output>;

/** 合并常规待办与策略审批门禁：统一按完整身份去重后按同一约定重新排序。 */
function mergePendingItems(
  base: readonly PendingItem[],
  extra: readonly PendingItem[],
): PendingItem[] {
  const byKey = new Map<string, PendingItem>();
  for (const item of base) byKey.set(pendingItemKey(item), item);
  for (const item of extra) {
    const key = pendingItemKey(item);
    if (!byKey.has(key)) byKey.set(key, item);
  }
  return [...byKey.values()].sort(comparePendingItems);
}

interface PermissionRead {
  items: PendingPermissionInput[];
  ok: boolean;
}

/** 同时读取的 Bot 数：Bot 多、宿主慢时不把请求一次性压到宿主上。 */
const PERMISSION_CONCURRENCY = 4;
/** 单个 Bot 的读取上限；超时的 Bot 计为未覆盖，列表照常返回。 */
const PERMISSION_TIMEOUT_MS = 4000;

export async function listPermissions(
  host: BotsHost,
  bots: readonly Bot[],
  work?: WorkIndex,
  {
    signal,
    timeoutMs = PERMISSION_TIMEOUT_MS,
    concurrency = PERMISSION_CONCURRENCY,
    cacheTtlMs,
  }: { signal?: AbortSignal; timeoutMs?: number; concurrency?: number; cacheTtlMs?: number } = {},
): Promise<PermissionRead> {
  const items: PendingPermissionInput[] = [];
  const paseo = host.paseo;
  // 没有本地 Bot 时，这个空的权限范围本身就是完整的。
  if (!paseo) return { items, ok: bots.length === 0 };
  if (signal?.aborted) return { items, ok: false };

  const chatCache = host.controlPlane?.chatCache ?? null;
  const effectiveCacheTtlMs = cacheTtlMs ?? (chatCache ? DEFAULT_CHAT_CACHE_TTL_MS : 0);

  // 缓存快路径与实时扫描的结果先按 Bot 收齐，随后统一经过同一份 latest 合并、归属校验与去重。
  const results: (ListedAgent[] | null)[] = Array.from({ length: bots.length }, () => null);
  const uncached: { bot: Bot; index: number }[] = [];
  bots.forEach((bot, index) => {
    if (chatCache && effectiveCacheTtlMs > 0) {
      try {
        if (chatCache.isFresh(bot.id, effectiveCacheTtlMs)) {
          const cached = chatCache.readFreshBot(bot.id, effectiveCacheTtlMs);
          if (cached) {
            results[index] = cached.agents as unknown as ListedAgent[];
            return;
          }
        }
      } catch (error) {
        console.error(`toolkit-bots: failed reading bot_chat_cache for bot ${bot.id}`, error);
      }
    }
    uncached.push({ bot, index });
  });

  let ok = true;
  if (uncached.length > 0) {
    let next = 0;
    const worker = async () => {
      while (next < uncached.length) {
        const entry = uncached[next++]!;
        const bot = entry.bot;
        if (signal?.aborted) {
          ok = false;
          continue;
        }
        let scanToken: number | null = null;
        try {
          if (chatCache) scanToken = chatCache.beginScan(bot.id);
          const fetched = await listMatchingAgents(paseo, {
            filter: { labels: { [BOT_LABEL]: bot.id } },
            includeArchived: false,
            includeBackground: true,
            pageLimit: PAGE,
            timeoutMs,
            signal,
          });
          results[entry.index] = fetched;
          if (chatCache) {
            try {
              chatCache.syncBotAgents(bot.id, fetched, { token: scanToken });
            } catch (cacheError) {
              chatCache.cancelScan(bot.id, scanToken);
              console.error(
                `toolkit-bots: failed updating bot_chat_cache for bot ${bot.id}`,
                cacheError,
              );
            }
          }
        } catch (error) {
          ok = false;
          if (chatCache && scanToken !== null) {
            try {
              chatCache.cancelScan(bot.id, scanToken);
            } catch {
              // 清理失败不影响主流程错误上报
            }
          }
          console.error(
            `toolkit-bots: could not read pending permissions for bot ${bot.id}`,
            error,
          );
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.max(1, Math.min(concurrency, uncached.length)) }, worker),
    );
  }
  // 同一 Host 分页期间会话可能移动，归属变更或空权限也要覆盖旧请求。
  const latest = new Map<string, { updatedAt: string; permissions: PendingPermissionInput[] }>();
  bots.forEach((bot, index) => {
    for (const agent of results[index] ?? []) {
      const previous = latest.get(agent.id);
      if (previous && previous.updatedAt > agent.updatedAt) continue;
      const permissions: PendingPermissionInput[] = [];
      latest.set(agent.id, { updatedAt: agent.updatedAt, permissions });
      work?.observe(bot.id, agent);
      const owner = agent.labels?.[BOT_LABEL];
      if (agent.archivedAt || (owner && owner !== bot.id)) continue;
      for (const permission of agent.pendingPermissions ?? []) {
        permissions.push({
          botId: bot.id,
          agentId: agent.id,
          requestId: permission.id,
          title: permission.title,
          name: permission.name,
          description: permission.description,
        });
      }
    }
  });
  for (const row of latest.values()) items.push(...row.permissions);
  return { items, ok };
}

/**
 * 返回当前安装的待处理事项。`botId` 可选，用于只看一个 Bot。
 * 远端 Bot（`hostId !== null`）无法从本机枚举聊天，计入 `remoteSkipped`，不静默丢弃。
 */
export async function listPendingWork(
  host: BotsHost,
  botId?: string,
  includeWork = false,
): Promise<PendingWork> {
  const generatedAt = new Date().toISOString();
  const bots = (await host.bots()).filter((bot) => !botId || bot.id === botId);
  const local = bots.filter(isBotLocal);
  const remoteSkipped = bots.filter((bot) => bot.hostId !== null).length;

  const work = includeWork ? new WorkIndex() : undefined;
  const permissions = await listPermissions(host, local, work);

  let proposalsOk = true;
  let proposals: Awaited<ReturnType<typeof listPendingProposals>> = [];
  try {
    proposals = await listPendingProposals();
  } catch (error) {
    proposalsOk = false;
    console.error("toolkit-bots: could not read pending proposals", error);
  }

  let interactionsOk = true;
  let cards: Awaited<ReturnType<typeof interactions.listPending>> = [];
  try {
    cards = await interactions.listPending();
  } catch (error) {
    interactionsOk = false;
    console.error("toolkit-bots: could not read pending interactive cards", error);
  }

  // 任务编排关闭时这里就是完整的空集合，和 tasks.list 的行为保持一致。
  let tasksOk = true;
  let tasks: Task[] = [];
  try {
    tasks = tasksEnabled() ? await taskStore().list() : [];
  } catch (error) {
    tasksOk = false;
    console.error("toolkit-bots: could not read pending tasks and gates", error);
  }

  // 已删除 Bot 的待处理事项没有可回的聊天，统一在 shared 策略里剔除；
  // 这里只提供当前安装的 Bot 集合与可选单 Bot 过滤。
  const known = new Set(bots.map((bot) => bot.id));
  const baseItems = pendingItems(
    { permissions: permissions.items, proposals, interactions: cards, tasks },
    { knownBots: known, botId },
  );

  // 将控制面中待审批的 policy_approval 门禁（例如 prod 写操作）合并到待处理清单。
  const policyGates: PendingItem[] = [];
  let policyGatesOk = true;
  if (host.controlPlane) {
    try {
      const approvals = host.controlPlane.policy.listPendingApprovals(
        botId ? { botId } : undefined,
      );
      for (const { gate, order } of approvals) {
        // 审批门禁的聊天属于请求方 Bot（跨 Bot 的 fleetAdmin 操作里它不同于目标 Bot），
        // 待办行必须按请求方归属，否则点击会打开目标 Bot 下不存在的聊天。
        const target = approvalChatTarget(order);
        if (!target) continue;
        const chatId = gate.chatId?.trim() || target.agentId;
        if (!chatId || !known.has(target.botId)) continue;
        if (botId && target.botId !== botId) continue;
        // 目前没有逻辑把 policy_approval_requested 投递渲染成聊天互动卡，原聊天里没有可点的卡片；
        // 待办行在次要说明中明确提示到控制面审批，避免用户点回聊天后无从操作。
        const hint = "Approve in Control Plane";
        policyGates.push({
          botId: target.botId,
          agentId: chatId,
          kind: "gate",
          requestId: gate.gateId,
          title: gate.question,
          createdAt: gate.createdAt,
          status: gate.status,
          detail: order.objective ? `${order.objective} · ${hint}` : hint,
          action: "control-plane",
        });
      }
    } catch (error) {
      policyGatesOk = false;
      console.error("toolkit-bots: could not read pending policy approvals", error);
    }
  }
  // 策略门禁与普通待办统一按完整身份去重，并遵循同一排序约定。
  const items = mergePendingItems(baseItems, policyGates);
  return {
    generatedAt,
    coverage: {
      permissions: permissions.ok,
      proposals: proposalsOk,
      interactions: interactionsOk,
      tasks: tasksOk,
      gates: tasksOk && policyGatesOk,
    },
    remoteSkipped,
    items,
    ...(work ? { work: await work.list(host, local, items, tasks) } : {}),
  };
}

/** 设置页只取当前 Host 的审批计数，避免把命令和会话摘要带进诊断。 */
export async function diagnoseBots(host: BotsHost, scheduler: boolean) {
  const values = await host.values();
  const permissions = values ? await listPermissions(host, values.bots.filter(isBotLocal)) : null;
  return {
    approvals: permissions?.ok ? permissions.items.length : null,
    migration: await hasPendingMigration(),
    scheduler,
  };
}
