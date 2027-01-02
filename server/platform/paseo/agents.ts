import type { PaseoApi } from "./types";

export type AgentListOptions = NonNullable<Parameters<PaseoApi["agents"]["list"]>[0]>;
export type AgentListPage = Awaited<ReturnType<PaseoApi["agents"]["list"]>>;
export type ListedAgent = AgentListPage["entries"][number]["agent"];
export type AgentListFilter = NonNullable<AgentListOptions["filter"]>;
export type AgentListSort = NonNullable<AgentListOptions["sort"]>;

const DEFAULT_PAGE_LIMIT = 100;
const MAX_PAGE_LIMIT = 200;

export interface ListMatchingAgentsOptions {
  /** 透传给 `paseo.agents.list` 的基础过滤条件（如 `statuses`、`workspaceId` 等）。 */
  filter?: AgentListFilter;
  /** 必须全部匹配的标签键值对；会合并进宿主查询并在本地二次严格核对，防御旧宿主忽略过滤条件。 */
  requiredLabels?: Readonly<Record<string, string>>;
  /** 是否包含已归档会话。 */
  includeArchived?: boolean;
  /** 是否包含内部会话。 */
  includeInternal?: boolean;
  /** 是否包含后台会话。 */
  includeBackground?: boolean;
  /** 排序规则，透传给 `paseo.agents.list`。 */
  sort?: AgentListSort;
  /** 排序预设，透传给 `paseo.agents.list`。 */
  order?: AgentListOptions["order"];
  /** 每页拉取数量（1–200），默认 100。 */
  pageLimit?: number;
  /** 最大翻页次数，防止极端场景无限请求；默认不限制。 */
  maxPages?: number;
  /** 整体超时时间（毫秒）；超时将中止请求并抛出异常。 */
  timeoutMs?: number;
  /** 外部中止信号；与 `timeoutMs` 合并，任一触发即中止翻页。 */
  signal?: AbortSignal;
  /** 是否按 `agent.id` 去重并在冲突时保留 `updatedAt` 较新的记录；默认 `true`。 */
  dedupeByUpdatedAt?: boolean;
  /** 每处理完一页过滤后的会话列表后调用；返回 `true` 即停止继续翻页。 */
  onPage?: (
    agents: readonly ListedAgent[],
    pageIndex: number,
  ) => void | boolean | Promise<void | boolean>;
  /** 提前停止断言：当页任一匹配会话满足时停止继续翻页。 */
  stopWhen?: (agent: ListedAgent, pageAgents: readonly ListedAgent[]) => boolean;
}

function resolvePageLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_PAGE_LIMIT;
  return Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.floor(limit)));
}

function matchesRequiredLabels(
  agent: ListedAgent,
  requiredLabels: readonly [string, string][],
): boolean {
  if (requiredLabels.length === 0) return true;
  const labels = agent.labels;
  if (!labels) return false;
  for (const [key, value] of requiredLabels) {
    if (labels[key] !== value) return false;
  }
  return true;
}

function isNewerOrEqual(candidate: ListedAgent, existing: ListedAgent): boolean {
  const candidateMs = Date.parse(candidate.updatedAt);
  const existingMs = Date.parse(existing.updatedAt);
  if (!Number.isNaN(candidateMs) && !Number.isNaN(existingMs)) {
    return candidateMs >= existingMs;
  }
  return candidate.updatedAt >= existing.updatedAt;
}

function raceWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new Error("Aborted."));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? new Error("Aborted."));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function buildListFilter(options: ListMatchingAgentsOptions): AgentListFilter | undefined {
  const base = options.filter;
  const hasRequiredLabels =
    options.requiredLabels !== undefined && Object.keys(options.requiredLabels).length > 0;
  const mergedLabels =
    base?.labels || hasRequiredLabels ? { ...base?.labels, ...options.requiredLabels } : undefined;

  const filter: AgentListFilter = {
    ...base,
    ...(mergedLabels ? { labels: mergedLabels } : {}),
    ...(options.includeArchived !== undefined ? { includeArchived: options.includeArchived } : {}),
    ...(options.includeInternal !== undefined ? { includeInternal: options.includeInternal } : {}),
    ...(options.includeBackground !== undefined
      ? { includeBackground: options.includeBackground }
      : {}),
  };

  return Object.keys(filter).length > 0 ? filter : undefined;
}

/**
 * 统一通过游标分页拉取匹配条件的 Paseo 会话列表。
 * 内置游标去重防死循环、`timeoutMs` 与外部 `AbortSignal` 组合中止、
 * `requiredLabels` 本地二次严格核对、按 `updatedAt` 去重与提前停止机制。
 */
export async function listMatchingAgents(
  paseo: PaseoApi,
  options: ListMatchingAgentsOptions = {},
): Promise<ListedAgent[]> {
  const {
    maxPages,
    timeoutMs,
    signal: outerSignal,
    dedupeByUpdatedAt = true,
    onPage,
    stopWhen,
    sort,
    order,
  } = options;

  if (maxPages !== undefined && Number.isFinite(maxPages) && Math.floor(maxPages) <= 0) {
    outerSignal?.throwIfAborted();
    return [];
  }

  const pageLimit = resolvePageLimit(options.pageLimit);
  const pageCap =
    maxPages !== undefined && Number.isFinite(maxPages)
      ? Math.floor(maxPages)
      : Number.POSITIVE_INFINITY;
  const requiredEntries = Object.entries(options.requiredLabels ?? {});
  const filter = buildListFilter(options);

  const hasAbortBoundary = outerSignal !== undefined || timeoutMs !== undefined;
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort(outerSignal?.reason);
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs !== undefined && Number.isFinite(timeoutMs)) {
    const ms = Math.max(0, timeoutMs);
    timer = setTimeout(() => {
      controller.abort(new Error(`Listing agents timed out after ${ms} ms.`));
    }, ms);
    timer.unref?.();
  }

  const collectedList: ListedAgent[] = [];
  const latestById = new Map<string, ListedAgent>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  let pageIndex = 0;

  try {
    for (;;) {
      controller.signal.throwIfAborted();

      const requestOptions: AgentListOptions = {
        ...(filter ? { filter } : {}),
        ...(sort ? { sort } : {}),
        ...(order ? { order } : {}),
        page: { limit: pageLimit, ...(cursor ? { cursor } : {}) },
        ...(hasAbortBoundary ? { signal: controller.signal } : {}),
      };

      const pageCall = paseo.agents.list(requestOptions);
      const page = hasAbortBoundary
        ? await raceWithSignal(pageCall, controller.signal)
        : await pageCall;

      controller.signal.throwIfAborted();

      const matchedInPage: ListedAgent[] = [];
      for (const entry of page.entries) {
        const agent = entry.agent;
        if (!matchesRequiredLabels(agent, requiredEntries)) continue;
        matchedInPage.push(agent);
        if (dedupeByUpdatedAt) {
          const previous = latestById.get(agent.id);
          if (!previous || isNewerOrEqual(agent, previous)) {
            latestById.set(agent.id, agent);
          }
        } else {
          collectedList.push(agent);
        }
      }

      const stopByPageCallback = onPage ? (await onPage(matchedInPage, pageIndex)) === true : false;
      const stopByPredicate = stopWhen
        ? matchedInPage.some((agent) => stopWhen(agent, matchedInPage))
        : false;

      pageIndex += 1;
      if (
        stopByPageCallback ||
        stopByPredicate ||
        pageIndex >= pageCap ||
        !page.pageInfo?.hasMore
      ) {
        break;
      }

      const nextCursor = page.pageInfo.nextCursor;
      if (!nextCursor || cursors.has(nextCursor)) {
        throw new Error("The agent list cursor did not advance.");
      }
      cursors.add(nextCursor);
      cursor = nextCursor;
    }

    return dedupeByUpdatedAt ? [...latestById.values()] : collectedList;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}
