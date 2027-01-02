// 同一个 Bot 的多个会话并行时，记忆文件的行级补救合并。
//
// Bot 用自己的文件工具改记忆，模型可能按回合开始时读到的旧副本整份写回，
// 把其他会话或应用在这期间记下的内容抹掉。回合结束时拿四份文本比对：
//   base    回合开始时 journal 已记下的状态；
//   start   回合开始时磁盘上的内容（本会话能看到的版本）；
//   seen    回合结束时 journal 已记下的状态（含其他会话、应用在这期间的改动）；
//   current 回合结束时磁盘上的内容。
// 只补救两种情况，其余一律以磁盘为准：
//   1. 写丢：其他来源在本回合期间新增（seen 有、base 没有）、本会话开始时看不到（start 没有）、
//      现在又不在了（current 没有）的行，放回原处；
//   2. 复活：其他来源在本回合期间删掉（base 有、seen 没有）、本会话开始时还在（start 有）、
//      现在又出现（current 有）的行，再删一次。
// 本会话开始时就能看到的行被删掉，算本会话有意为之，不补回。

/** 比较用的行键：忽略首尾空白并合并连续空白；空行返回空串，不参与比较。 */
export function memoryLineKey(line: string): string {
  return line.replace(/\s+/g, " ").trim();
}

function keysOf(text: string): Set<string> {
  const keys = new Set<string>();
  for (const line of text.split("\n")) {
    const key = memoryLineKey(line);
    if (key) keys.add(key);
  }
  return keys;
}

/** 在有序位置数组中找第一个大于 cursor 的位置；没有则返回 -1。 */
function firstPositionAfter(positions: number[], cursor: number): number {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const value = positions[mid];
    if (value === undefined || value <= cursor) low = mid + 1;
    else high = mid;
  }
  return low < positions.length ? (positions[low] ?? -1) : -1;
}

export interface ConcurrentMerge {
  /** 合并后的文本；没有需要补救的内容时与 current 相同。 */
  text: string;
  /** 放回的行（原文）。 */
  restored: string[];
  /** 再次删掉的行（原文）。 */
  dropped: string[];
}

export function mergeConcurrentLines({
  base,
  start,
  seen,
  current,
}: {
  base: string;
  start: string;
  seen: string;
  current: string;
}): ConcurrentMerge {
  const unchanged: ConcurrentMerge = { text: current, restored: [], dropped: [] };
  if (base === seen) return unchanged;
  const baseKeys = keysOf(base);
  const startKeys = keysOf(start);
  const seenKeys = keysOf(seen);
  const currentKeys = keysOf(current);

  const lostKeys = new Set(
    [...seenKeys].filter(
      (key) => !baseKeys.has(key) && !startKeys.has(key) && !currentKeys.has(key),
    ),
  );
  const dropKeys = new Set(
    [...baseKeys].filter((key) => !seenKeys.has(key) && startKeys.has(key) && currentKeys.has(key)),
  );
  if (lostKeys.size === 0 && dropKeys.size === 0) return unchanged;

  const trailingNewline = current.endsWith("\n");
  const lines =
    current === "" ? [] : (trailingNewline ? current.slice(0, -1) : current).split("\n");
  const dropped: string[] = [];
  const out = lines.filter((line) => {
    if (!dropKeys.has(memoryLineKey(line))) return true;
    dropped.push(line);
    return false;
  });

  // 写丢的行放在 seen 里它前面最近一条仍然存在的行之后；找不到就追加到末尾。
  // 预先建立「行键 -> 位置列表」并用二分查找，避免每行都线性扫描 out。
  const positions = new Map<string, number[]>();
  out.forEach((line, index) => {
    const key = memoryLineKey(line);
    if (!key) return;
    const list = positions.get(key);
    if (list) list.push(index);
    else positions.set(key, [index]);
  });

  const restored: string[] = [];
  const tail: string[] = [];
  const placed = new Set<string>();
  // 插入到某条原始行之后的写丢行；before 记录后插入（应排在更前）的部分。
  const insertions = new Map<number, { before: string[]; after: string[] }>();
  let cursor = -1;
  let cursorOnInserted = false;
  for (const line of seen.split("\n")) {
    const key = memoryLineKey(line);
    if (!key) continue;
    if (lostKeys.has(key)) {
      if (placed.has(key)) continue;
      placed.add(key);
      restored.push(line);
      if (cursor < 0) {
        tail.push(line);
        continue;
      }
      let group = insertions.get(cursor);
      if (!group) {
        group = { before: [], after: [] };
        insertions.set(cursor, group);
      }
      if (cursorOnInserted) group.after.push(line);
      else group.before.push(line);
      cursorOnInserted = true;
      continue;
    }
    const list = positions.get(key);
    if (!list) continue;
    const found = firstPositionAfter(list, cursor);
    cursor = found >= 0 ? found : (list[0] ?? cursor);
    cursorOnInserted = false;
  }
  const merged: string[] = [];
  out.forEach((line, index) => {
    merged.push(line);
    const group = insertions.get(index);
    if (!group) return;
    for (let i = group.before.length - 1; i >= 0; i--) {
      const extra = group.before[i];
      if (extra !== undefined) merged.push(extra);
    }
    merged.push(...group.after);
  });
  merged.push(...tail);

  const text =
    merged.length === 0 ? "" : merged.join("\n") + (trailingNewline || tail.length > 0 ? "\n" : "");
  return { text, restored, dropped };
}
