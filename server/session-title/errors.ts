import type { ProviderFailureKind } from "../../shared/models/failure";

/** 命名失败的可聚合原因；Provider 原因由传输层错误类型派生。 */
export type TitleFailureReason =
  | `provider.${ProviderFailureKind}`
  | "session.deleting"
  | "session.unavailable"
  | "session.busy"
  | "session.titleChanged"
  | "session.contentChanged"
  | "session.changed"
  | "session.stopped"
  | "session.processing"
  | "title.applied"
  | "archive.changed"
  | "archive.unverified"
  | "archive.failed"
  | "history.read"
  | "history.incomplete"
  | "history.empty"
  | "model.invalidJson"
  | "model.invalidTitle"
  | "input.invalidTitle"
  | "config.model"
  | "config.settings"
  | "paseo.writeFailed"
  | "paseo.commandFailed"
  | "storage.write"
  | "job.interrupted"
  | "canceled"
  | "unknown";

/** 失败发生在哪个命名阶段。 */
export type TitleFailureStage =
  | "automatic"
  | "start"
  | "archive"
  | "reading"
  | "summarizing"
  | "applying"
  | "storage"
  | "startup"
  | "recover";

/** 用户可见文案的唯一来源，避免服务、分类表与测试各自维护一份。 */
export const TITLE_MESSAGES = {
  deleting: "会话正在删除，请在会话列表重试永久删除。",
  unavailable: "会话不可用，请刷新后重试。",
  busy: "请等待当前会话执行完成后再总结。",
  titleChanged: "会话标题已变化，请重新生成预览。",
  contentChanged: "会话内容已变化，请重新生成预览。",
  changed: "会话总结已变化，请刷新后重试。",
  stopped: "会话总结服务已停止。",
  processing: "总结正在处理，请稍后重试。",
  applied: "此推荐标题已应用，无需重复操作。",
  archivedChanged: "归档会话已变化，后台任务已停止，请重新命名。",
  archiveUnverified: "归档结果需要核对，请确认会话状态后重试。",
  archiveFailed: "会话归档未完成，请检查连接后重试。",
  historyRead: "会话历史读取失败，请在智能命名中重试。",
  historyIncomplete: "会话历史不完整，请刷新后重试；未执行改名。",
  historyPageStuck: "会话历史分页未前进，请刷新后重试。",
  historyEmpty: "会话没有可总结的文本。",
  invalidJson: "模型返回的总结格式无效，请重试。",
  truncated: "模型输出达到 token 上限，标题生成被截断，请重试。",
  invalidTitle: "推荐标题超过长度限制或格式无效，原标题已保留。",
  invalidInputTitle: "标题不能为空、换行或超过 200 字符。",
  missingModel: "请先配置 Toolkit 共用 AI 模型。",
  settingsUnavailable: "会话命名设置不可用，请刷新后重试。",
  writeFailed: "会话标题写回失败，请检查此 Host 的 Paseo CLI 与 daemon 连接。",
  commandFailed: "会话操作失败，请检查此 Host 的 Paseo CLI 与 daemon 连接。",
  storageFailed: "会话总结保存失败，请重试。",
  interrupted: "命名任务因插件重载中断，可重新命名。",
  canceled: "已取消会话总结。",
  titleOrWorkspaceChanged: "会话标题或工作区已变化，请刷新后重试。",
  modelFailed: "模型请求失败，请检查 Toolkit 模型配置后重试。",
  failureMissing: "找不到这次命名记录，请刷新后重试。",
} as const;

/** 已知原因的命名错误；日志分类直接读取 reason，不再依赖中文文案匹配。 */
export class TitleFailureError extends Error {
  readonly reason: TitleFailureReason;

  constructor(reason: TitleFailureReason, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TitleFailureError";
    this.reason = reason;
  }
}

/** 生成的标题不合法；保留被拒值与限制，便于后续长度分析。 */
export class InvalidTitleError extends TitleFailureError {
  readonly title: string;
  readonly limit: number;

  constructor(title: string, limit: number) {
    super("model.invalidTitle", TITLE_MESSAGES.invalidTitle);
    this.name = "InvalidTitleError";
    this.title = title;
    this.limit = limit;
  }
}

/** 失败详情弹窗里的「建议」文案；按根因关键字优先、再按 reason 归类。 */
export const TITLE_ADVICE = {
  scopedClient:
    "插件后台连接已失效，通常是 Toolkit 插件代码更新后尚未重载。请重载 Toolkit 插件或重启 Paseo 后重试。",
  daemonClosed:
    "与 Paseo daemon 的连接已断开（可能是插件重载或 daemon 重启），请稍后重试；持续出现时请重启 Paseo。",
  timeout: "模型请求超时。请检查网络与模型服务状态，或在 Toolkit 设置中换用响应更快的模型后重试。",
  truncated: "模型输出被 token 上限截断，重试通常即可；频繁出现时请换用输出上限更高的模型。",
  provider: "模型请求失败，请在 Toolkit 设置中检查共用 AI 模型的地址、密钥与模型名后重试。",
  config: "尚未配置 Toolkit 共用 AI 模型，请先在 Toolkit 设置中配置。",
  busy: "会话正在执行，请等当前回合结束后再生成标题。",
  changed: "生成期间会话发生了变化，重新生成即可。",
  unavailable: "会话暂不可用，请刷新会话列表后重试。",
  history: "读取会话历史失败，请刷新会话列表后重试。",
  empty: "会话还没有可总结的文本，多聊几轮后再生成。",
  invalidJson: "模型没有按要求返回 JSON，重试通常即可；频繁出现时请换用指令遵循更好的模型。",
  invalidTitle: "模型生成的标题超长或格式无效，可在设置中调大标题最多字符数，或直接重试。",
  write: "写回标题时 Paseo CLI 或 daemon 调用失败，请确认 daemon 正常运行后重试。",
  storage: "插件本地状态写入失败，请检查 ~/.paseo/toolkit 目录的磁盘空间与权限。",
  interrupted: "插件重载打断了这次任务，重新生成即可。",
  archive: "归档流程中的命名未完成，请确认会话归档状态后重试。",
  unknown: "未识别的错误，请复制诊断信息反馈。",
} as const;

/** 根据原因代码与根因链给出处理建议。 */
export function titleFailureAdvice(
  reason: string | null | undefined,
  causes: readonly { name: string; message: string }[] = [],
): string {
  const text = causes.map((cause) => `${cause.name}: ${cause.message}`).join("\n");
  if (text.includes("Caller-scoped context.paseo")) return TITLE_ADVICE.scopedClient;
  if (/Daemon client closed|DaemonConnectionError/.test(text)) return TITLE_ADVICE.daemonClosed;
  switch (reason) {
    case "provider.timeout":
      return TITLE_ADVICE.timeout;
    case "provider.truncatedOutput":
      return TITLE_ADVICE.truncated;
    case "config.model":
      return TITLE_ADVICE.config;
    case "session.busy":
      return TITLE_ADVICE.busy;
    case "session.titleChanged":
    case "session.contentChanged":
    case "session.changed":
    case "archive.changed":
      return TITLE_ADVICE.changed;
    case "session.unavailable":
    case "session.deleting":
    case "session.stopped":
    case "session.processing":
    case "config.settings":
      return TITLE_ADVICE.unavailable;
    case "history.read":
    case "history.incomplete":
      return TITLE_ADVICE.history;
    case "history.empty":
      return TITLE_ADVICE.empty;
    case "model.invalidJson":
      return TITLE_ADVICE.invalidJson;
    case "model.invalidTitle":
      return TITLE_ADVICE.invalidTitle;
    case "paseo.writeFailed":
    case "paseo.commandFailed":
      return TITLE_ADVICE.write;
    case "storage.write":
      return TITLE_ADVICE.storage;
    case "job.interrupted":
      return TITLE_ADVICE.interrupted;
    case "archive.unverified":
    case "archive.failed":
      return TITLE_ADVICE.archive;
  }
  if (reason?.startsWith("provider.")) return TITLE_ADVICE.provider;
  return TITLE_ADVICE.unknown;
}

export function checkCanceled(signal: AbortSignal) {
  if (signal.aborted) throw new TitleFailureError("canceled", TITLE_MESSAGES.canceled);
}
