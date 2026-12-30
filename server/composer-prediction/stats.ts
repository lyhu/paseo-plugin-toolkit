import { join } from "node:path";
import { z } from "zod";
import {
  predictionStatsSchema,
  type PredictionStatKey,
  type PredictionStats,
} from "../../shared/composer-prediction/contracts";
import { paseoHome } from "../platform/storage/paths";
import {
  createRevisionedJsonStore,
  writePrivateJsonFile,
} from "../platform/storage/revisioned-json";

const KEYS: PredictionStatKey[] = [
  "generated",
  "abstained",
  "failed",
  "shown",
  "accepted",
  "dismissed",
  "typed",
  "sentUnchanged",
  "sentEdited",
  "sentReplaced",
];

/** 合并写盘的延迟：计数频繁但不重要，攒一会儿再写，卸载时立即写出。 */
const FLUSH_DELAY_MS = 2_000;
/** 「修改后发送」与「基本重写」的分界：字符二元组 Dice 相似度。 */
const EDITED_SIMILARITY = 0.5;

const fileSchema = predictionStatsSchema.extend({
  revision: z.number().int().nonnegative(),
});
type StatsFile = z.infer<typeof fileSchema>;

export function emptyPredictionStats(now: Date): PredictionStats {
  return {
    since: now.toISOString(),
    generated: 0,
    abstained: 0,
    failed: 0,
    shown: 0,
    accepted: 0,
    dismissed: 0,
    typed: 0,
    sentUnchanged: 0,
    sentEdited: 0,
    sentReplaced: 0,
  };
}

const normalize = (text: string) => text.replace(/\s+/g, "").toLowerCase();

function bigrams(text: string) {
  const counts = new Map<string, number>();
  for (let index = 0; index < text.length - 1; index += 1) {
    const pair = text.slice(index, index + 2);
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

/** 字符二元组 Dice 相似度（0–1），对中文与英文都适用。 */
function similarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const left = bigrams(a);
  const right = bigrams(b);
  let overlap = 0;
  for (const [pair, count] of left) overlap += Math.min(count, right.get(pair) ?? 0);
  return (2 * overlap) / (a.length - 1 + b.length - 1);
}

/**
 * 判断接受预测后实际发送的消息与预测的关系：忽略空白与大小写后相同为「原样发送」；
 * 包含预测原文（在后面补充了内容）或相似度不低于 0.5 为「修改后发送」；否则为「基本重写」。
 */
export function classifySentDraft(
  accepted: string,
  sent: string,
): "sentUnchanged" | "sentEdited" | "sentReplaced" {
  const a = normalize(accepted);
  const b = normalize(sent);
  if (a === b) return "sentUnchanged";
  if ((a && b.includes(a)) || similarity(a, b) >= EDITED_SIMILARITY) return "sentEdited";
  return "sentReplaced";
}

export interface PredictionStatsStore {
  record(key: PredictionStatKey): void;
  read(): PredictionStats;
  reset(): PredictionStats;
  flush(): void;
  dispose(): void;
}

/**
 * 输入框预测的本机效果统计。只累计次数，不保存任何会话文本；文件位于
 * `~/.paseo/toolkit/composer-prediction-stats.json`（权限 0600）。计数先在内存中累加，
 * 延迟合并写盘；写入失败只提示一次，不影响预测本身。
 */
export function createPredictionStats(
  options: {
    filename?: string;
    now?: () => Date;
    flushDelayMs?: number;
    log?: (message: string) => void;
  } = {},
): PredictionStatsStore {
  const filename =
    options.filename ?? join(paseoHome(), "toolkit", "composer-prediction-stats.json");
  const now = options.now ?? (() => new Date());
  const flushDelayMs = options.flushDelayMs ?? FLUSH_DELAY_MS;
  const log = options.log ?? ((message: string) => console.warn(message));
  const store = createRevisionedJsonStore<StatsFile>({
    filename,
    schema: fileSchema,
    create: () => ({ revision: 0, ...emptyPredictionStats(now()) }),
    concurrencyError: "composer prediction stats changed concurrently",
  });
  let pending: Partial<Record<PredictionStatKey, number>> = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let warned = false;

  const warnOnce = (error: unknown) => {
    if (warned) return;
    warned = true;
    log(
      `[Toolkit] 输入框预测统计写入失败：${error instanceof Error ? error.message : String(error)}`,
    );
  };

  function persisted(): PredictionStats {
    try {
      const { revision: _revision, ...stats } = store.read();
      return stats;
    } catch {
      // 文件损坏时按空统计显示；下次重置会覆盖它。
      return emptyPredictionStats(now());
    }
  }

  function flush() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (!Object.keys(pending).length) return;
    const delta = pending;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const current = store.read();
        store.update(current.revision, (value) => {
          const next = { ...value };
          for (const key of KEYS) next[key] += delta[key] ?? 0;
          return next;
        });
        pending = {};
        return;
      } catch (error) {
        if (attempt === 2) warnOnce(error);
      }
    }
  }

  return {
    record(key) {
      pending[key] = (pending[key] ?? 0) + 1;
      if (timer === undefined) timer = setTimeout(flush, flushDelayMs);
    },
    read() {
      const stats = persisted();
      for (const key of KEYS) stats[key] += pending[key] ?? 0;
      return stats;
    },
    reset() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      pending = {};
      const fresh = emptyPredictionStats(now());
      try {
        const current = store.read();
        store.update(current.revision, () => ({ revision: current.revision, ...fresh }));
      } catch {
        try {
          writePrivateJsonFile(filename, { revision: 0, ...fresh });
        } catch (error) {
          warnOnce(error);
        }
      }
      return fresh;
    },
    flush,
    dispose() {
      flush();
    },
  };
}
