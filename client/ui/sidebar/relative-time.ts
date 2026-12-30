const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function parse(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : time;
}

/**
 * 把时间戳格式化为简短相对时间：不足 1 分钟为 `now`，其余依次为 `3m`、`3h`、`3d`。
 * 缺失或无法解析时返回 undefined；未来时间（时钟偏差）按 `now` 处理。
 */
export function shortAge(value: string | null | undefined, now = Date.now()): string | undefined {
  const time = parse(value);
  if (time === undefined) return undefined;
  const age = Math.max(0, now - time);
  if (age >= DAY) return `${Math.floor(age / DAY)}d`;
  if (age >= HOUR) return `${Math.floor(age / HOUR)}h`;
  if (age >= MINUTE) return `${Math.floor(age / MINUTE)}m`;
  return "now";
}

/** 取一组时间戳中最晚的一个（保留原始字符串）；全部缺失或无效时返回 undefined。 */
export function latestTime(values: Iterable<string | null | undefined>): string | undefined {
  let best: string | undefined;
  let bestTime = -Infinity;
  for (const value of values) {
    const time = parse(value);
    if (time === undefined || time <= bestTime) continue;
    best = value!;
    bestTime = time;
  }
  return best;
}
