import type { PaseoAgentTimelineHandle, PaseoAgentTimelineRefetchOptions } from "../paseo-types";

export type TimelineWalkErrorCode = "canceled" | "readFailed" | "incomplete" | "noProgress";

export class TimelineWalkError extends Error {
  constructor(
    public readonly code: TimelineWalkErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "TimelineWalkError";
  }
}

export interface TimelineWalkOptions {
  signal: AbortSignal;
  limit?: number;
  projection?: PaseoAgentTimelineRefetchOptions["projection"];
  /** 是否在首次 tail 分页时冻结 maxSeq 上界，防止后续翻页混入新轮次。 */
  freezeTail?: boolean;
  /** 可选最大翻页次数上限，用于 Bots 等有界读取场景。 */
  maxPages?: number;
}

export interface TimelineWalkPage {
  epoch: string;
  through: number;
  olderThan: number;
  entries: Awaited<ReturnType<PaseoAgentTimelineHandle["refetch"]>>["entries"];
}

export interface TimelineWalkResult {
  epoch: string;
  through: number;
  /** 停止遍历时时间线是否还有更旧页面。 */
  hasOlder: boolean;
}

/**
 * 将异步操作与 AbortSignal 竞态组合。
 * 若信号已中止或在完成前触发中止，静默吞掉后台 promise 的拒绝以避免 UnhandledPromiseRejection。
 */
export function raceAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  createAbortError: () => unknown,
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      promise.catch(() => {});
      reject(createAbortError());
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

function checkCanceled(signal: AbortSignal) {
  if (signal.aborted) throw new TimelineWalkError("canceled", "timeline canceled");
}

function minSeqStart(entries: TimelineWalkPage["entries"], initial: number): number {
  let min = initial;
  for (let i = 0; i < entries.length; i++) {
    const seq = entries[i]!.seqStart;
    if (seq < min) min = seq;
  }
  return min;
}

/**
 * 统一的服务端 Paseo Timeline 倒序分页读取模块。
 * 封装游标推进、epoch/reset 一致性、缺页/陈旧游标校验、防重叠边界、页数上限与取消语义。
 */
export async function walkTimelineBackwards(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
  options: TimelineWalkOptions,
  onPage: (page: TimelineWalkPage) => boolean | void,
): Promise<TimelineWalkResult> {
  const { signal, limit = 100, projection, freezeTail = false, maxPages } = options;
  let cursor: PaseoAgentTimelineRefetchOptions["cursor"];
  let epoch: string | undefined;
  let through = -1;
  let olderThan = Infinity;
  let pages = 0;
  let hasOlder = false;

  do {
    checkCanceled(signal);
    const request: PaseoAgentTimelineRefetchOptions = {
      direction: cursor ? "before" : "tail",
      cursor,
      limit,
      ...(projection ? { projection } : {}),
    };
    const page = await raceAbort(
      timeline.refetch(request),
      signal,
      () => new TimelineWalkError("canceled", "timeline canceled"),
    ).catch((error) => {
      if (error instanceof TimelineWalkError) throw error;
      checkCanceled(signal);
      throw new TimelineWalkError("readFailed", "timeline read failed", { cause: error });
    });
    checkCanceled(signal);
    const epochChanged = epoch !== undefined && page.epoch !== epoch;
    const reset = Boolean((page as { reset?: boolean }).reset);
    if (page.error || page.staleCursor || page.gap || reset || epochChanged) {
      throw new TimelineWalkError("incomplete", "timeline incomplete", {
        cause: {
          pageError: page.error ?? null,
          staleCursor: page.staleCursor,
          gap: page.gap,
          reset,
          epochChanged,
          expectedEpoch: epoch ?? null,
          actualEpoch: page.epoch ?? null,
        },
      });
    }
    epoch = page.epoch;
    if (freezeTail && through === -1 && page.window?.maxSeq !== undefined) {
      through = page.window.maxSeq;
    }
    const boundedEntries =
      freezeTail && through !== -1
        ? page.entries.filter((entry) => entry.seqStart <= through && entry.seqStart < olderThan)
        : page.entries.filter((entry) => entry.seqStart < olderThan);

    pages += 1;
    hasOlder = Boolean(page.hasOlder);
    const shouldContinue = onPage({
      epoch,
      through,
      olderThan,
      entries: boundedEntries,
    });
    if (shouldContinue === false) break;

    if (!page.hasOlder) break;
    const next = page.startCursor;
    // 先计算本页最小 seqStart，再检查下页游标是否真正向前推进（修复首页 cursor 为 undefined 时漏判或误判）。
    const pageMinSeq = page.entries.length > 0 ? minSeqStart(page.entries, Infinity) : Infinity;
    if (
      !next ||
      page.entries.length === 0 ||
      next.seq > pageMinSeq ||
      next.seq >= olderThan ||
      (cursor !== undefined && next.seq >= cursor.seq)
    ) {
      throw new TimelineWalkError("noProgress", "timeline pagination did not advance");
    }
    if (maxPages !== undefined && pages >= maxPages) break;
    olderThan = Math.min(olderThan, pageMinSeq);
    cursor = next;
  } while (cursor);

  return { epoch: epoch ?? "", through, hasOlder };
}
