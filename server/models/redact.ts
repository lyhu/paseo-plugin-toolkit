import { REDACTED, redactSecrets as redactCoreSecrets } from "../../shared/core/redact";

export { REDACTED };

/**
 * 在把会话文本发给共享模型之前隐藏明显的密钥（API Key、令牌、私钥、带密钥的链接等）。
 * 只是尽力而为的保护：规则偏保守，宁可漏掉少见格式，也不大面积误伤普通代码与文本。
 * 可直接作用于 JSON 序列化后的字符串，替换内容不含引号或反斜杠。
 *
 * 只用于把会话历史作为上下文发送的功能（输入框预测、会话命名、快捷提问总结）。
 * 提示词增强改写的是用户正在编辑的草稿，必须原样发送、原样保留，不得调用本函数。
 */
export function redactSecrets(text: string): string {
  return redactCoreSecrets(text, REDACTED);
}
