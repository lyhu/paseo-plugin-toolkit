import type { PaseoAgentTimelineHandle, PaseoAgentTimelineRefetchOptions } from "@getpaseo/client";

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
}

function checkCanceled(signal: AbortSignal) {
  if (signal.aborted) throw new TimelineWalkError("canceled", "timeline canceled");
}

/**
 * 统一的服务端 Paseo Timeline 倒序分页读取模块。
 * 封装游标推进、epoch 一致性、缺页/陈旧游标校验、防重叠边界与取消语义。
 */
export async function walkTimelineBackwards(
  timeline: Pick<PaseoAgentTimelineHandle, "refetch">,
  options: TimelineWalkOptions,
  onPage: (page: TimelineWalkPage) => boolean | void,
): Promise<TimelineWalkResult> {
  const { signal, limit = 100, projection, freezeTail = false } = options;
  let cursor: PaseoAgentTimelineRefetchOptions["cursor"];
  let epoch: string | undefined;
  let through = -1;
  let olderThan = Infinity;

  do {
    checkCanceled(signal);
    const request: PaseoAgentTimelineRefetchOptions = {
      direction: cursor ? "before" : "tail",
      cursor,
      limit,
      ...(projection ? { projection } : {}),
    };
    const page = await timeline.refetch(request).catch((error) => {
      checkCanceled(signal);
      throw new TimelineWalkError("readFailed", "timeline read failed", { cause: error });
    });
    checkCanceled(signal);
    const epochChanged = epoch !== undefined && page.epoch !== epoch;
    if (page.error || page.staleCursor || page.gap || epochChanged) {
      throw new TimelineWalkError("incomplete", "timeline incomplete", {
        cause: {
          pageError: page.error ?? null,
          staleCursor: page.staleCursor,
          gap: page.gap,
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

    const shouldContinue = onPage({
      epoch,
      through,
      olderThan,
      entries: boundedEntries,
    });
    if (shouldContinue === false) break;

    const next = page.hasOlder ? page.startCursor : null;
    if (
      page.hasOlder &&
      (!next ||
        next.seq >= olderThan ||
        page.entries.length === 0 ||
        (cursor && next.seq >= cursor.seq))
    ) {
      throw new TimelineWalkError("noProgress", "timeline pagination did not advance");
    }
    if (page.entries.length > 0) {
      olderThan = Math.min(olderThan, ...page.entries.map((entry) => entry.seqStart));
    }
    cursor = next ?? undefined;
  } while (cursor);

  return { epoch: epoch ?? "", through };
}
