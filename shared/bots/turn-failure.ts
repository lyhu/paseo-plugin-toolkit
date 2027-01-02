// 回合失败原因分类。额度或限流（usage limit、rate limit、quota、429、过载）不是任务本身失败：
// 例程的「连续失败」提示不应把它计入，委派发起方也不应据此放弃或自己接手。
// Paseo 透传提供方原始错误文案，这里只做保守的关键字匹配；匹配不到时按普通失败处理。

// 数字状态码（429/529）只在带 http/status/error/code 等上下文时才算限流，
// 避免误判堆栈行号（`:429:5`）或耗时（`took 429 ms`）。
// 「limit reached/exceeded」同样需要额度相关的上下文，避免误判
// 「Time limit exceeded」「max retries limit exceeded」。
const PROVIDER_LIMIT =
  /usage[ _-]?limit|rate[ _-]?limit|quota|too many requests|overloaded|(?:http|status|error|code|response)(?:\s+(?:status|error|code))?\s*[:=#]?\s*(?:429|529)\b|\b(?:429|529)\s+(?:too many requests|overloaded|rate[ _-]?limit)|(?:reached|hit|exceeded)\s+(?:your|the|its)\s+(?:(?:usage|rate|token|request|requests|message|messages|prompt|prompts|daily|weekly|monthly|hourly|session|plan|subscription|spending|credit|quota|budget|api)[ _-]*)?limit\b|credit balance|out of credits|insufficient[ _]credits|额度|用量上限|使用上限|限额|限流|次数上限|请求过于频繁/i;

/** 失败信息是否表示提供方额度或限流，而非任务出错。 */
export function isProviderLimit(message: string | null | undefined): boolean {
  return !!message && PROVIDER_LIMIT.test(message);
}
