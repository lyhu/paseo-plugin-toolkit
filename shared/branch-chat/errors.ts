/**
 * 分支对话 RPC 错误的编码：`提示` 或 `提示\n原因`。
 *
 * 「提示」是服务端 `BRANCH_ERRORS` 中的中文键，客户端经 `tr()` 本地化；「原因」是宿主或 Provider
 * 返回的原始错误（如 Agent 启动失败的具体信息），附在提示后面，便于判断问题出在哪一环。
 * Paseo 会把插件 RPC 错误包装成 `Request failed: … requestType=… code=…`，解码时一并剥掉。
 */

const DETAIL_SEPARATOR = "\n";
/** 原因最多保留的字符数，避免超长堆栈挤占按钮旁的提示位置。 */
export const MAX_BRANCH_ERROR_DETAIL = 300;

/** 把提示与原因编码为一条错误消息；原因为空时只有提示。 */
export function encodeBranchError(message: string, detail?: string | null): string {
  const reason = detail?.replace(/\s+/g, " ").trim();
  if (!reason) return message;
  const clipped =
    reason.length > MAX_BRANCH_ERROR_DETAIL
      ? `${reason.slice(0, MAX_BRANCH_ERROR_DETAIL - 1)}…`
      : reason;
  return `${message}${DETAIL_SEPARATOR}${clipped}`;
}

/** 解码 {@link encodeBranchError} 的结果，兼容 Paseo 的 RPC 错误包装。 */
export function decodeBranchError(raw: string): { message: string; detail?: string } {
  const text = raw
    .replace(/^Request failed:\s*/, "")
    .replace(/\s+requestType=\S+(\s+code=\S+)?\s*$/, "")
    .trim();
  const index = text.indexOf(DETAIL_SEPARATOR);
  if (index < 0) return { message: text };
  const message = text.slice(0, index).trim();
  const detail = text.slice(index + DETAIL_SEPARATOR.length).trim();
  return detail ? { message, detail } : { message };
}

/** Provider 启动时没有返回模型 / 思考档位配置（Paseo ACP 适配层的报错）。 */
const MISSING_PROVIDER_CONFIG = /does not expose (model|thinking) configuration/i;

/**
 * Agent 启动阶段的瞬时失败：Provider 进程没能拿到模型列表（常见于账号或网络抖动），
 * 或在打开会话时意外退出。换一个新会话重试通常即可成功。
 */
export function isTransientAgentStartError(detail: string): boolean {
  return (
    MISSING_PROVIDER_CONFIG.test(detail) ||
    /ACP process exited/i.test(detail) ||
    /process exited during session open/i.test(detail)
  );
}

/** 原因是否为 Provider 没有返回模型配置；客户端据此给出可读的解释。 */
export function isMissingProviderConfig(detail: string): boolean {
  return MISSING_PROVIDER_CONFIG.test(detail);
}
