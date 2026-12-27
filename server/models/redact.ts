/** 替换被识别为密钥的片段；模型提示词据此知道这里原本是被隐藏的凭据。 */
export const REDACTED = "[已隐藏]";

/** 值至少含一位数字，或足够长，避免把 `password: string` 这类普通代码当成密钥。 */
const looksSecret = (value: string) => /\d/.test(value) || value.length >= 20;

/** 值中可出现的字符：不含引号、反斜杠和空白，因此也能安全作用于 JSON 序列化后的文本。 */
const VALUE = String.raw`[A-Za-z0-9._~+/=%-]`;

const RULES: Array<{ pattern: RegExp; replace: (match: string, ...groups: string[]) => string }> = [
  // PEM 私钥整块。
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: () => REDACTED,
  },
  // 带固定前缀的常见服务凭据：OpenAI/Anthropic 风格、GitHub、Slack、AWS、Google。
  {
    pattern:
      /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bxox[abporsu]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}/g,
    replace: () => REDACTED,
  },
  // JWT。
  {
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
    replace: () => REDACTED,
  },
  // Authorization 头：保留 `Bearer ` / `Basic ` 前缀。
  {
    pattern: new RegExp(String.raw`\b(Bearer|Basic)(\s+)(${VALUE}{16,})`, "g"),
    replace: (_match, scheme, space) => `${scheme}${space}${REDACTED}`,
  },
  // 名称明确的赋值：api_key=…、"token": "…"、password: … 等；保留名称，只隐藏值。
  {
    pattern: new RegExp(
      String.raw`\b((?:api[_-]?key|apikey|secret(?:[_-]?key)?|client[_-]?secret|access[_-]?token|auth[_-]?token|refresh[_-]?token|token|password|passwd)["']?\s*[:=]\s*["']?)(${VALUE}{8,})`,
      "gi",
    ),
    replace: (match, prefix, value) => (looksSecret(value) ? `${prefix}${REDACTED}` : match),
  },
  // URL 查询参数中的 key=…（如带配对密钥的连接地址）。
  {
    pattern: new RegExp(String.raw`([?&](?:key|sig|signature|secret|token)=)(${VALUE}{12,})`, "gi"),
    replace: (_match, prefix) => `${prefix}${REDACTED}`,
  },
  // 无前缀的长随机串（base64url 等）：不含 `/`，以避开文件路径；至少各含 2 个大写、
  // 小写和数字，以避开 40 位十六进制的提交号与用连字符拼接的长标识符。
  {
    pattern: /[A-Za-z0-9+_-]{40,}={0,2}/g,
    replace: (match) =>
      /[A-Z].*[A-Z]/.test(match) && /[a-z].*[a-z]/.test(match) && /\d.*\d/.test(match)
        ? REDACTED
        : match,
  },
];

/**
 * 在把会话文本发给共享模型之前隐藏明显的密钥（API Key、令牌、私钥、带密钥的链接等）。
 * 只是尽力而为的保护：规则偏保守，宁可漏掉少见格式，也不大面积误伤普通代码与文本。
 * 可直接作用于 JSON 序列化后的字符串，替换内容不含引号或反斜杠。
 *
 * 只用于把会话历史作为上下文发送的功能（输入框预测、会话命名、快捷提问总结）。
 * 提示词增强改写的是用户正在编辑的草稿，必须原样发送、原样保留，不得调用本函数。
 */
export function redactSecrets(text: string): string {
  let result = text;
  for (const rule of RULES) {
    result = result.replace(rule.pattern, rule.replace as (match: string) => string);
  }
  return result;
}
