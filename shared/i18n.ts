/**
 * 插件国际化多语言词条与本地化助手模块
 * 支持中文 (zh-CN) 与英文 (en-US)，并提供环境自动推导
 */

import { z } from "zod";

export const localeSchema = z.enum(["zh-CN", "en-US"]);
export type SupportedLocale = z.output<typeof localeSchema>;
export type LocalePreference = "auto" | SupportedLocale;

export const messages = {
  "zh-CN": {
    "settings.quickQuestionsLabel": "快捷提问",
    "settings.quickQuestionsHint": "控制本主机所有工作区的快捷提问入口，已保存的话术保留。",
    "settings.sharedModels": "Toolkit 模型设置",
    "settings.sharedModelsHint": "历史总结和增强共用主机默认模型；工作区可单独覆盖。",
    // 设置页 (Settings)
    "settings.title": "功能设置",
    "settings.version": "Toolkit 版本 v{version}",
    "settings.storedSettings": "已存设置",
    "settings.sectionFeatures": "功能开关",
    "settings.sectionProjectTree": "工作台",
    "settings.showSessionsLabel": "默认显示会话",
    "settings.showSessionsHint": "默认隐藏工作空间下的会话；项目菜单中的单独设置优先于此默认值。",
    "settings.stickyLabel": "吸顶提问",
    "settings.stickyHint": "仅支持桌面和浏览器；关闭后所有对话都不显示吸顶。",
    "settings.readonlyLabel": "锁定已发送消息",
    "settings.readonlyHint":
      "发送后隐藏「回退到此消息」，消息内容即不可再改写。仅支持桌面和浏览器，原生 App 无效；关闭后恢复原生回退入口。",
    "settings.sectionLanguage": "多语言设置 (Language)",
    "settings.languageLabel": "界面语言",
    "settings.languageHint":
      "切换插件界面语言（简体中文 / English）。自动模式在浏览器端跟随系统语言，原生端回落到简体中文。",
    "settings.langAuto": "跟随系统 (Auto)",
    "settings.langZh": "简体中文 (Chinese)",
    "settings.langEn": "English (US)",
    "settings.sectionEnhance": "提示词增强",
    "settings.enhanceEnableLabel": "启用提示词增强",
    "settings.enhanceEnableHint":
      "开关打开后才出现入口：输入框工具区的「增强提示词」按钮，以及 /enhance 命令。关闭时所有入口一并隐藏，因此需要先在下方填写模型端点再打开。",
    "settings.apiEndpointLabel": "API 地址",
    "settings.apiEndpointHint":
      "兼容 OpenAI Chat Completions 的任意端点。可填基础地址（如 https://api.deepseek.com）、带 /v1 的地址或完整端点。",
    "settings.apiKeyLabel": "API 密钥",
    "settings.apiKeyHint": "保存在宿主设置中（文件权限 0600），仅用于向模型端点发起请求。",
    "settings.modelLabel": "模型",
    "settings.modelHint": "填写端点实际支持的模型 id，例如 gpt-4o-mini、deepseek-chat。",
    "settings.testConnection": "测试连接",
    "settings.testConnectionHint": "用当前填写的配置发一次最小请求，验证地址、密钥与模型是否可用。",
    "settings.testing": "检测中…",
    "settings.testBtn": "测试",
    "settings.testResult": "检测结果",
    "settings.enhanceNoteLabel": "说明",
    "settings.enhanceNoteDesc":
      "增强会读取项目的清单文件、脚本命令与说明文档作为上下文，只发送文本，不发送源码文件内容。插件不经过 Paseo 宿主账号，因此不会在你的对话列表里产生记录。",
    "settings.projectTreeLabel": "工作台",
    "settings.projectTreeHint":
      "用跨 Host 合并的自定义目录树替换侧栏的原生项目列表；仅在此配置 Host 上生效，所有客户端请选择同一 Host。",
    "settings.projectTreeViewNameLabel": "视图名称",
    "settings.projectTreeViewNameHint":
      "侧栏标题、Workspaces 菜单和独立页面使用这个名称。留空时恢复为「我的工作台」。",
    "settings.loading": "正在加载设置…",
    "settings.reload": "重新加载",
    "settings.reset": "重置",

    // 吸顶提问 (Sticky Questions)
    "sticky.pill": "吸顶提问",
    "sticky.copy": "复制当前提问",
    "sticky.copied": "已复制",
    "sticky.copyFailed": "复制失败，请重试",
    "sticky.ariaExpand": "展开当前提问全文",
    "sticky.ariaCollapse": "收起当前提问全文",
    "sticky.ariaCopied": "已复制当前提问",

    // 提示词增强 (Prompt Enhancement)
    "enhance.actionTitle": "增强提示词",
    "enhance.loadingTitle": "正在增强提示词…",
    "enhance.undoTitle": "还原增强前的提示词",
    "enhance.retryTitle": "增强失败，点击重试",
    "enhance.commandDesc": "增强提示词：把诉求改写为可直接执行的完整提示词",
    "enhance.commandArgHint": "<原始提示词>",
    "enhance.commandUsage": "用法：/enhance <原始提示词>",
    "enhance.composerUnavailable": "当前输入框已不可用，请重新打开后再试",
    "enhance.staleNotice": "输入已变化，已丢弃这次增强结果",
    "enhance.tooLongInput": "提示词最多 {limit} 个字符",
    "enhance.reason.workspaceUnavailable": "工作区已不可用，请重新打开后增强。",
    "enhance.reason.disabled": "提示词增强已在设置中关闭",
    "enhance.reason.notConfigured": "未配置模型端点，请在 Toolkit 模型设置中配置主机默认模型",
    "enhance.reason.noBody": "模型未返回增强正文",
    "enhance.reason.equivalent": "增强结果与原文等价",
    "enhance.reason.providerFailed": "模型调用失败：{detail}",
    "enhance.failure.http": "模型返回 {status}：{detail}",
    "enhance.failure.timeout": "模型调用超时（{ms}ms）",
    "enhance.failure.truncatedOutput": "模型输出达到长度上限，原文未改动，请缩短输入后重试",
    "enhance.failure.emptyResponse": "模型返回空内容",
    "enhance.failure.invalidResponse": "模型返回了无法解析的响应",
    "enhance.probe.ok": "连接成功",
    "enhance.probe.incomplete": "请填写完整的 API 地址、API 密钥与模型名",
    "enhance.probe.timeout": "连接超时：{detail}",
    "enhance.probe.unauthorized": "密钥被拒绝：{detail}",
    "enhance.probe.notFound": "地址不存在：{detail}",
    "enhance.probe.modelUnavailable": "模型不可用：{detail}",

    // 快捷提问与模型（服务端消息，跨 RPC 以 key + params 传递）
    "quickQuestions.error.duplicateQuestions": "存在重复话术，请合并后保存。",
    "quickQuestions.error.duplicateIds": "问题标识重复，请重新加载。",
    "quickQuestions.error.read": "快捷提问数据无法读取，请检查主机上的 toolkit 数据文件。",
    "quickQuestions.error.stale":
      "其他设备已更新此工作空间。请重新加载后再保存；当前编辑内容仍保留。",
    "quickQuestions.error.featureDisabled": "快捷提问已停用，请先在功能设置或当前工作区启用。",
    "quickQuestions.error.conversationUnavailable": "当前对话已不可用，请重新打开。",
    "quickQuestions.error.waitIdle": "请等待对话空闲后发送。",
    "quickQuestions.error.workspaceUnavailable": "工作空间不存在或已不可用。",
    "quickQuestions.error.summaryRunning": "此工作空间正在总结，请等待或取消当前任务。",
    "quickQuestions.error.noQuestions": "没有可总结的用户提问。请检查历史读取结果后重试。",
    "quickQuestions.error.candidateStale": "候选任务已更新或尚未完成，请刷新后重试。",
    "quickQuestions.error.modelNotConfigured": "请先保存总结模型的 API 地址和模型名称。",
    "quickQuestions.error.canceled": "已取消总结",
    "quickQuestions.error.summaryFailed": "总结失败：{detail}",
    "quickQuestions.error.historyReadFailed": "读取历史失败：{detail}",
    "quickQuestions.error.historyIncomplete": "历史读取不完整，请重试。",
    "quickQuestions.error.historyNoProgress": "历史分页没有前进，请重试。",
    "quickQuestions.error.formatMissingFields":
      "模型响应缺少有效的 candidates、text 或 sourceIds 字段，请重试总结。",
    "quickQuestions.error.formatUnknownSource": "模型候选引用了输入中不存在的来源，请重试总结。",
    "quickQuestions.error.formatTruncated": "模型输出超出长度限制，请重试总结。",
    "quickQuestions.error.formatEmpty": "模型未返回文本，请检查模型是否支持 Chat Completions。",
    "quickQuestions.error.formatInvalidJson": "模型返回的内容不是有效 JSON，请重试总结。",
    "quickQuestions.error.retriedOnce": "（已自动重试 1 次）",
    "quickQuestions.error.http": "总结服务请求失败（HTTP {status}），请检查连接配置或稍后重试。",
    "quickQuestions.error.timeout": "总结服务请求超时（90 秒），请重试总结。",
    "quickQuestions.activity.starting": "正在启动总结",
    "quickQuestions.activity.finding":
      "正在查找当前工作空间的对话（包含归档），选取最近 {limit} 条用户提问",
    "quickQuestions.activity.found": "找到 {count} 个对话，开始读取历史",
    "quickQuestions.activity.reading": "正在读取 {current}/{total}：{title}",
    "quickQuestions.activity.read": "已读取 {title}：{count} 条用户提问",
    "quickQuestions.activity.readFailed": "读取失败：{title}",
    "quickQuestions.activity.selected": "共读取 {total} 条用户提问，选用最近 {selected} 条参与总结",
    "quickQuestions.activity.summarizing":
      "正在使用 {model} 总结第 {current}/{total} 批（{count} 条提问）",
    "quickQuestions.activity.batchDone": "第 {current}/{total} 批总结完成",
    "quickQuestions.activity.batchRetry": "第 {current}/{total} 批格式校验失败，正在自动重试 1/1",
    "quickQuestions.activity.merging":
      "正在合并第 {round} 轮 · {current}/{total} 组（{count} 条候选）",
    "quickQuestions.activity.mergeRetry":
      "合并第 {round} 轮第 {current}/{total} 组格式校验失败，正在自动重试 1/1",
    "quickQuestions.activity.done": "总结完成：生成 {count} 条候选，读取失败 {failed} 个对话",
    "quickQuestions.activity.canceled": "总结已取消，已保存的快捷提问不受影响",
    "models.error.stale": "模型配置已在其他页面更新，请重新加载后保存；当前草稿仍保留。",
    "models.error.workspaceRequired": "工作区模型配置需要指定工作区。",
    "models.error.http": "模型服务请求失败（HTTP {status}），请检查地址、API Key 和模型。",
    "models.error.timeout": "模型服务连接超时（{seconds} 秒），请重试。",
    "models.error.invalidCatalog": "服务返回的模型列表格式不正确，可手动填写模型名称。",
    "models.error.invalidResponse": "服务未返回 JSON，请检查 API 地址。",
    "models.error.emptyResponse": "模型未返回有效文本，请检查模型配置。",
    "models.error.truncatedOutput": "模型输出被长度上限截断，请重试。",
    "models.error.probeJson":
      "模型已连接，但未返回要求的 JSON 测试结果。请检查模型是否支持 JSON 输出。",
    "models.error.baseUrl": "请使用不含凭据的 HTTP(S) API 地址。",
    "settings.error.unavailable": "Toolkit 功能设置无法读取。",
  },
  "en-US": {
    "settings.quickQuestionsLabel": "Quick questions",
    "settings.quickQuestionsHint":
      "Show quick question buttons across this host. Saved questions are kept.",
    "settings.sharedModels": "Toolkit models",
    "settings.sharedModelsHint":
      "Summary and enhancement share the host model; workspaces can override it.",
    // Settings
    "settings.title": "Settings",
    "settings.version": "Toolkit version v{version}",
    "settings.storedSettings": "Stored settings",
    "settings.sectionFeatures": "Feature Toggles",
    "settings.sectionProjectTree": "Workbench",
    "settings.showSessionsLabel": "Show sessions by default",
    "settings.showSessionsHint":
      "Workspace sessions are hidden by default. Individual project menu settings override this default.",
    "settings.stickyLabel": "Sticky Questions",
    "settings.stickyHint":
      "Desktop and web only; disable to remove sticky question bar from all conversations.",
    "settings.readonlyLabel": "Lock Sent Messages",
    "settings.readonlyHint":
      "Hides 'Revert to this message' once sent, making message content immutable. Web & desktop only; disable to restore native revert.",
    "settings.sectionLanguage": "Language",
    "settings.languageLabel": "UI Language",
    "settings.languageHint":
      "Display language for the plugin UI (Simplified Chinese / English). Auto follows the browser language and falls back to Simplified Chinese on native.",
    "settings.langAuto": "System Default (Auto)",
    "settings.langZh": "简体中文 (Chinese)",
    "settings.langEn": "English (US)",
    "settings.sectionEnhance": "Prompt Enhancement",
    "settings.enhanceEnableLabel": "Enable Prompt Enhancement",
    "settings.enhanceEnableHint":
      "Shows the Enhance prompt control in the composer toolbar and the /enhance command once enabled. Configure the model endpoint below before enabling.",
    "settings.apiEndpointLabel": "API Endpoint",
    "settings.apiEndpointHint":
      "Any OpenAI Chat Completions compatible endpoint. Supports base URL (e.g. https://api.deepseek.com) or full path.",
    "settings.apiKeyLabel": "API Key",
    "settings.apiKeyHint":
      "Stored in host settings (file permission 0600), used solely for model requests.",
    "settings.modelLabel": "Model",
    "settings.modelHint":
      "Model identifier supported by the endpoint, e.g. gpt-4o-mini, deepseek-chat.",
    "settings.testConnection": "Test Connection",
    "settings.testConnectionHint":
      "Sends a minimal request with current configuration to verify endpoint, key, and model availability.",
    "settings.testing": "Testing…",
    "settings.testBtn": "Test",
    "settings.testResult": "Test Result",
    "settings.enhanceNoteLabel": "About",
    "settings.enhanceNoteDesc":
      "Enhancement reads manifests, scripts, and docs as project context. Only text is sent, never full source files. Bypasses host account and creates no chat logs.",
    "settings.projectTreeLabel": "Workbench",
    "settings.projectTreeHint":
      "Replaces the sidebar's native project list with a merged, cross-host tree. Applies only to this configuration Host; use the same Host on every client.",
    "settings.projectTreeViewNameLabel": "View name",
    "settings.projectTreeViewNameHint":
      "Used for the sidebar heading, the Workspaces menu, and the standalone screen. An empty value restores “我的工作台”.",
    "settings.loading": "Loading settings…",
    "settings.reload": "Reload",
    "settings.reset": "Reset",

    // Sticky Questions
    "sticky.pill": "Sticky Questions",
    "sticky.copy": "Copy current question",
    "sticky.copied": "Copied",
    "sticky.copyFailed": "Copy failed, please retry",
    "sticky.ariaExpand": "Expand full question",
    "sticky.ariaCollapse": "Collapse full question",
    "sticky.ariaCopied": "Copied current question",

    // Prompt Enhancement
    "enhance.actionTitle": "Enhance prompt",
    "enhance.loadingTitle": "Enhancing prompt…",
    "enhance.undoTitle": "Restore the prompt before enhancement",
    "enhance.retryTitle": "Enhancement failed — retry",
    "enhance.commandDesc": "Enhance prompt: expands vague request into actionable prompt",
    "enhance.commandArgHint": "<original prompt>",
    "enhance.commandUsage": "Usage: /enhance <original prompt>",
    "enhance.composerUnavailable": "This composer is unavailable. Open it again and retry.",
    "enhance.staleNotice": "The prompt changed, so this enhancement was discarded",
    "enhance.tooLongInput": "Prompts can be at most {limit} characters",
    "enhance.reason.workspaceUnavailable":
      "The workspace is unavailable. Open it again before enhancing.",
    "enhance.reason.disabled": "Prompt enhancement is turned off in settings",
    "enhance.reason.notConfigured":
      "No model endpoint configured — configure the host model under Toolkit models",
    "enhance.reason.noBody": "The model returned no enhanced prompt body",
    "enhance.reason.equivalent": "The enhanced prompt is identical to the original",
    "enhance.reason.providerFailed": "Model call failed: {detail}",
    "enhance.failure.http": "The model returned {status}: {detail}",
    "enhance.failure.timeout": "The model call timed out after {ms} ms",
    "enhance.failure.truncatedOutput":
      "The model output hit the token limit, so the original prompt was kept. Shorten the input and retry.",
    "enhance.failure.emptyResponse": "The model returned an empty response",
    "enhance.failure.invalidResponse": "The model returned an unreadable response",
    "enhance.probe.ok": "Connected",
    "enhance.probe.incomplete": "Fill in the API address, key and model first",
    "enhance.probe.timeout": "Connection timed out: {detail}",
    "enhance.probe.unauthorized": "Key rejected: {detail}",
    "enhance.probe.notFound": "Address not found: {detail}",
    "enhance.probe.modelUnavailable": "Model unavailable: {detail}",

    // Quick questions and models (server messages cross RPC as key + params)
    "quickQuestions.error.duplicateQuestions":
      "Duplicate questions found. Merge them before saving.",
    "quickQuestions.error.duplicateIds": "Duplicate question IDs. Please reload.",
    "quickQuestions.error.read":
      "Could not read quick questions. Check the Toolkit data file on this host.",
    "quickQuestions.error.stale":
      "Another device updated this workspace. Reload before saving; your draft is kept.",
    "quickQuestions.error.featureDisabled":
      "Quick questions are disabled. Enable them in feature settings or this workspace.",
    "quickQuestions.error.conversationUnavailable":
      "This conversation is unavailable. Open it again.",
    "quickQuestions.error.waitIdle": "Wait until the conversation is idle before sending.",
    "quickQuestions.error.workspaceUnavailable":
      "The workspace no longer exists or is unavailable.",
    "quickQuestions.error.summaryRunning":
      "A summary is already running for this workspace. Wait or cancel it.",
    "quickQuestions.error.noQuestions":
      "No user questions to summarize. Check history loading and retry.",
    "quickQuestions.error.candidateStale":
      "The candidate task changed or is not finished. Refresh and retry.",
    "quickQuestions.error.modelNotConfigured":
      "Save the summary model API URL and model name first.",
    "quickQuestions.error.canceled": "Summary canceled",
    "quickQuestions.error.summaryFailed": "Summary failed: {detail}",
    "quickQuestions.error.historyReadFailed": "Could not read history: {detail}",
    "quickQuestions.error.historyIncomplete": "History read was incomplete. Retry.",
    "quickQuestions.error.historyNoProgress": "History pagination did not advance. Retry.",
    "quickQuestions.error.formatMissingFields":
      "The response is missing valid candidates, text or sourceIds fields. Retry the summary.",
    "quickQuestions.error.formatUnknownSource":
      "A candidate referenced an unknown source. Retry the summary.",
    "quickQuestions.error.formatTruncated":
      "Model output exceeded the length limit. Retry the summary.",
    "quickQuestions.error.formatEmpty":
      "The model returned no text. Check Chat Completions support.",
    "quickQuestions.error.formatInvalidJson": "The model returned invalid JSON. Retry the summary.",
    "quickQuestions.error.retriedOnce": " (retried once automatically)",
    "quickQuestions.error.http":
      "Summary request failed (HTTP {status}). Check the connection or retry later.",
    "quickQuestions.error.timeout": "The summary request timed out after 90 seconds. Retry it.",
    "quickQuestions.activity.starting": "Starting summary",
    "quickQuestions.activity.finding":
      "Finding workspace conversations, including archived ones, for the latest {limit} user questions",
    "quickQuestions.activity.found": "Found {count} conversations; reading history",
    "quickQuestions.activity.reading": "Reading {current}/{total}: {title}",
    "quickQuestions.activity.read": "Read {title}: {count} user questions",
    "quickQuestions.activity.readFailed": "Could not read {title}",
    "quickQuestions.activity.selected":
      "Read {total} user questions; using the latest {selected} for this summary",
    "quickQuestions.activity.summarizing":
      "Using {model} to summarize batch {current}/{total} ({count} questions)",
    "quickQuestions.activity.batchDone": "Batch {current}/{total} complete",
    "quickQuestions.activity.batchRetry": "Batch {current}/{total} failed validation. Retrying 1/1",
    "quickQuestions.activity.merging":
      "Merging round {round} · group {current}/{total} ({count} candidates)",
    "quickQuestions.activity.mergeRetry":
      "Merge round {round}, group {current}/{total} failed validation. Retrying 1/1",
    "quickQuestions.activity.done":
      "Summary complete: {count} candidates; {failed} conversations could not be read",
    "quickQuestions.activity.canceled": "Summary canceled. Saved quick questions are kept",
    "models.error.stale":
      "Model configuration changed on another page. Reload before saving; your draft is kept.",
    "models.error.workspaceRequired": "Select a workspace for a model override.",
    "models.error.http": "Model request failed (HTTP {status}). Check the URL, API key and model.",
    "models.error.timeout": "The model connection timed out after {seconds} seconds. Please retry.",
    "models.error.invalidCatalog": "The model list format is invalid. Enter a model name manually.",
    "models.error.invalidResponse": "The service did not return JSON. Check the API URL.",
    "models.error.emptyResponse":
      "The model returned no valid text. Check the model configuration.",
    "models.error.truncatedOutput": "Model output was truncated by the length limit. Retry.",
    "models.error.probeJson":
      "The model connected but did not return the required JSON test result. Check JSON output support.",
    "models.error.baseUrl": "Use an HTTP(S) API URL without embedded credentials.",
    "settings.error.unavailable": "Could not load Toolkit feature settings.",
  },
} as const;

export type TranslationKey = keyof (typeof messages)["zh-CN"];
export type TranslationParams = Record<string, string | number>;

/** A message that crosses the RPC seam as data and is rendered where the locale is known. */
export interface LocalizedMessage {
  key: TranslationKey;
  params?: TranslationParams;
  /** Appended without a separator, so the suffix owns its punctuation. */
  suffix?: TranslationKey;
}

const translationKeys = Object.keys(messages["zh-CN"]) as [TranslationKey, ...TranslationKey[]];
export const localizedMessageSchema = z.object({
  key: z.enum(translationKeys),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  suffix: z.enum(translationKeys).optional(),
});

export function localized(
  key: TranslationKey,
  params?: TranslationParams,
  suffix?: TranslationKey,
): LocalizedMessage {
  return { key, params, suffix };
}

const LOCALIZED_ERROR_PREFIX = "toolkit:error:";

export class LocalizedError extends Error {
  readonly key: TranslationKey;
  readonly params?: TranslationParams;
  readonly suffix?: TranslationKey;

  constructor(key: TranslationKey, params?: TranslationParams, suffix?: TranslationKey) {
    super(`${LOCALIZED_ERROR_PREFIX}${JSON.stringify({ key, params, suffix })}`);
    this.name = "LocalizedError";
    this.key = key;
    this.params = params;
    this.suffix = suffix;
  }
}

/** Finds the end of the JSON object that starts at `start`, ignoring braces inside strings. */
function jsonObjectEnd(value: string, start: number): number {
  if (value[start] !== "{") return -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const char = value[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

/**
 * Decode a message produced by `LocalizedError`, which the host carries as a string. The host may
 * wrap the message with request context, so search for the marker instead of requiring a prefix.
 */
export function decodeLocalizedMessage(value: string): LocalizedMessage | undefined {
  const marker = value.indexOf(LOCALIZED_ERROR_PREFIX);
  if (marker < 0) return undefined;
  const start = marker + LOCALIZED_ERROR_PREFIX.length;
  const end = jsonObjectEnd(value, start);
  if (end < 0) return undefined;
  try {
    const parsed = localizedMessageSchema.safeParse(JSON.parse(value.slice(start, end)));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 根据用户偏好与运行环境推导实际应呈现的语言
 */
export function resolveLocale(preference?: LocalePreference): SupportedLocale {
  if (preference === "zh-CN" || preference === "en-US") {
    return preference;
  }
  if (preference === "auto") {
    if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
      const lang = navigator.language.toLowerCase();
      if (lang.startsWith("zh")) return "zh-CN";
      if (lang.startsWith("en")) return "en-US";
    }
    return "zh-CN";
  }
  return "zh-CN";
}

/**
 * 翻译词条获取函数；词条里的 `{name}` 由 values 填充
 */
export function t(
  locale: SupportedLocale,
  key: TranslationKey,
  values?: TranslationParams,
): string {
  const dictionary = messages[locale] ?? messages["zh-CN"];
  const text: string = dictionary[key] ?? messages["zh-CN"][key] ?? key;
  if (!values) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

export function renderMessage(locale: SupportedLocale, message: LocalizedMessage): string {
  const text = t(locale, message.key, message.params);
  return message.suffix ? `${text}${t(locale, message.suffix)}` : text;
}

const english: Record<string, string> = {
  编辑器高亮: "Editor highlighting",
  "当前高亮补丁无法匹配备份，请先恢复原始安装包。":
    "This highlight patch has no matching backup. Restore the original app first.",
  "作用于当前 Host 的 /Applications/Paseo.app；远程 Host 无法修改你电脑上的应用。":
    "Applies to /Applications/Paseo.app on this Host. A remote Host cannot modify the app on your computer.",
  "此功能会修改应用签名覆盖的前端资源，使原签名校验失败；不重新签名，也不重启 daemon。":
    "This modifies signed frontend resources, invalidating the original app signature. It does not re-sign the app or restart the daemon.",
  自动修补: "Automatic patching",
  "加载 Toolkit 时自动检测并应用": "Check and apply when Toolkit loads",
  "升级 Paseo 后重新加载 Toolkit，可重新应用；不兼容的版本会停止修改。":
    "Reload Toolkit after upgrading Paseo to reapply. Incompatible builds are left unchanged.",
  "正在检测高亮补丁…": "Checking highlight patch…",
  "当前 Host 不是 macOS，无法修改本机 Paseo 应用。":
    "This Host is not running macOS and cannot patch a local Paseo app.",
  "当前 Host 未找到 /Applications/Paseo.app。": "This Host has no /Applications/Paseo.app.",
  "检测到 Paseo，可应用编辑器高亮。": "Paseo detected. Editor highlighting can be applied.",
  "高亮补丁已应用。请重新加载 Paseo 界面后打开文件。":
    "Highlight patch applied. Reload the Paseo interface before opening files.",
  "已恢复原始前端文件。请重新加载 Paseo 界面。":
    "Original frontend restored. Reload the Paseo interface.",
  "高亮补丁操作失败，详情如下。": "Highlight patch failed. See details below.",
  "Paseo 版本：{0}": "Paseo version: {0}",
  "检测时间：{0}": "Checked at: {0}",
  "备份：{0}": "Backup: {0}",
  重新检测: "Check again",
  "正在应用高亮…": "Applying highlighting…",
  立即应用高亮: "Apply highlighting now",
  "正在恢复备份…": "Restoring backup…",
  恢复高亮备份: "Restore highlight backup",
  "恢复后如需保留原始文件，请先关闭自动修补；仅恢复与当前文件完全匹配的备份。":
    "Turn off automatic patching before restoring if you want to keep the original files. Only a backup matching the current file can be restored.",
  "应用补丁后需要重新加载整个 Paseo 界面，仅关闭再打开文件标签不会生效。请先保存未保存的文件。":
    "Reload the entire Paseo interface after applying. Reopening a file tab is not enough. Save unsaved files first.",
  "检测到其他版本或不完整的高亮补丁，请先恢复备份。":
    "A different or incomplete highlight patch was found. Restore its backup first.",
  "此 Paseo 前端结构不兼容，未修改任何文件。":
    "This Paseo frontend structure is incompatible. No files were modified.",
  "无法确认 Paseo 的高亮注册表，未修改任何文件。":
    "Could not identify Paseo's highlight registry. No files were modified.",
  "Paseo 文件已变化，已取消修改，请重新检测。":
    "The Paseo file changed. Patching was cancelled; check again.",
  "此 Paseo 版本尚未验证，未修改任何文件。":
    "This Paseo version has not been verified. No files were modified.",
  "无法确认 Paseo 的前端入口，未修改任何文件。":
    "Could not identify Paseo's frontend entry. No files were modified.",
  "Paseo 前端入口不是安装包内的普通文件，未修改任何文件。":
    "Paseo's frontend entry is not a regular file inside the app. No files were modified.",
  "高亮备份校验失败，未修改任何文件。":
    "Highlight backup verification failed. No files were modified.",
  "当前安装包没有可恢复的高亮补丁。": "The current app has no restorable highlight patch.",
  "安装包与高亮备份不匹配，已取消恢复。":
    "The highlight backup does not match this app. Restore was cancelled.",
  "高亮备份校验失败，已取消恢复。": "Highlight backup verification failed. Restore was cancelled.",
  会话列表: "Sessions",
  刷新: "Refresh",
  全部: "All",
  进行中: "Active",
  双击打开会话: "Double-click to open this session",
  "会话列表读取失败，请刷新重试。": "Could not load sessions. Refresh to retry.",
  "当前客户端不支持会话导航，请更新 Paseo。": "Update Paseo to open sessions from this list.",
  "会话列表分页未前进，请重试。": "Session pagination made no progress. Retry.",
  "正在读取会话列表…": "Loading sessions…",
  暂无匹配会话: "No matching sessions",
  "{0} 轮": "{0} turns",
  "打开会话：{0}": "Open session: {0}",
  "智能命名：{0}": "Generate title: {0}",
  "会话操作：{0}": "Session actions: {0}",
  "更多：{0}": "More: {0}",
  关闭更多菜单: "Close session menu",
  生成标题: "Generate title",
  "正在生成标题...": "Generating title...",
  复制标题: "Copy title",
  标题已复制: "Title copied",
  永久删除: "Delete permanently",
  永久删除会话: "Delete session permanently",
  确认永久删除: "Confirm permanent deletion",
  "同时删除 Provider 原始历史，无法撤销。项目文件保留。":
    "Also deletes the provider's original history. Cannot be undone. Project files are kept.",
  会话标题: "Session title",
  重命名会话: "Rename session",
  归档会话: "Archive session",
  删除会话: "Delete session",
  "归档会话？": "Archive session?",
  重命名分组: "Rename group",
  删除分组: "Delete group",
  "删除分组？": "Delete group?",
  "仅删除这个分组，不会删除项目、workspace 或会话。":
    "Only this group is deleted. Projects, workspaces, and sessions are kept.",
  "归档后会从导航中移除，可在归档列表中恢复；不会删除磁盘文件。":
    "It will be removed from navigation and can be restored from the archive. Files on disk are kept.",
  "归档后会从导航中移除，可在归档会话列表中恢复。":
    "It will be removed from navigation and can be restored from archived sessions.",
  请等待会话执行完成后再操作: "Wait for the session to finish before changing it",
  "当前 Host 离线，暂不可操作": "This Host is offline. Try again when it reconnects.",
  关闭导航操作菜单: "Close navigation actions menu",
  右键或长按打开操作菜单: "Right-click or long-press for actions",
  "分组已变化，请关闭后重试。": "The group changed. Close this menu and try again.",
  "正在处理…": "Processing…",
  "操作失败，请重试。": "Action failed. Retry.",
  "将永久删除此会话、Toolkit 总结和 Provider 原始历史，无法撤销。项目文件保留。":
    "Permanently delete this session, Toolkit summaries and the provider's original history. This cannot be undone. Project files are kept.",
  "命名请求失败，请重试。": "Could not start naming. Retry.",
  智能命名: "Smart titles",
  总结对话: "Summarizing",
  "命名失败，请重试。": "Naming failed. Retry.",
  总结归档: "Summarize & archive",
  归档新建: "Archive & new",
  运行中边框: "Running border",
  "会话历史读取失败，请在智能命名中重试。":
    "Could not read conversation history. Retry in Smart titles.",
  "未能提交 /clear，请确认当前输入框后重试。":
    "Could not submit /clear. Check the current composer and retry.",
  "当前输入框已隐藏或会话已切换，请回到原会话后重试。":
    "The composer is hidden or the session changed. Return to the original session and retry.",
  "当前输入框包含附件，请移除后重试归档新建。":
    "Remove attachments from this composer before retrying Archive & new.",
  "无法写入 /clear，请确认当前输入框可编辑后重试。":
    "Could not insert /clear. Check that this composer is editable and retry.",
  "当前输入内容已变化，已取消归档新建，请重试。":
    "The draft changed. Archive & new was cancelled; please retry.",
  "无法定位当前输入框，请使用 /session-title 命名后手动输入 /clear。":
    "Cannot locate this composer. Use /session-title, then enter /clear manually.",
  已排队: "Queued",
  写回标题: "Saving title",
  轮次触发: "Turn completed",
  手动命名: "Manual naming",
  历史结果: "Previous result",
  暂无记录: "No records yet",
  "会话命名与归档记录，后台处理不会打断对话。":
    "Session naming and archive history. Background processing does not interrupt your conversation.",
  "会话列表（{0}）": "Sessions ({0})",
  搜索会话: "Search sessions",
  会话中: "Active",
  "{0} 次记录": "{0} runs",
  "暂无匹配会话；命名后会出现在这里。": "No matching sessions. Sessions appear after naming.",
  "选择会话后查看当次命名结果与历史记录。":
    "Select a session to inspect naming results and history.",
  重新命名: "Rename",
  命名记录: "Naming history",
  当次标题已设置: "Title saved in this run",
  当次标题未写回: "Title not saved in this run",
  会话摘要: "Session summary",
  收起详情: "Hide details",
  详细信息: "Details",
  "归档会话已变化，后台任务已停止，请重新命名。":
    "The archived conversation changed. The background task stopped; generate a new title.",
  "命名任务因插件重载中断，可重新命名。":
    "Naming was interrupted by a plugin reload. Generate a new title.",
  "会话归档未完成，请检查连接后重试。":
    "Archiving did not complete. Check the connection and retry.",
  "归档结果需要核对，请确认会话状态后重试。":
    "The archive outcome needs verification. Check the session state before retrying.",
  "「归档新建」立即执行 /clear，智能命名在后台继续；右侧「会话列表」可查找会话，行尾图标可触发智能命名。":
    "Archive & new runs /clear immediately; smart naming continues in the background. Find sessions on the right and use the trailing icon to generate a title.",
  自动总结调试: "Summary diagnostics",
  自动总结: "Auto summary",
  根据会话内容生成标题: "Generate a title from the conversation",
  "会话已变化，已停止改名。": "The session changed. Renaming stopped.",
  "生成标题超时，请重试。": "Title generation timed out. Retry.",
  "生成的标题不合适，请重试。": "The generated title was unsuitable. Retry.",
  "标题写入失败，请重试。": "Could not save the title. Retry.",
  "当前标题已合适。": "The current title already fits.",
  "已更新摘要，原标题已保留。": "Summary updated. Title unchanged.",
  "会话 ID：{0}": "Session ID: {0}",
  "已处理自动轮数：{0}": "Automatic turns processed: {0}",
  "最近触发：轮次结束": "Last trigger: turn completed",
  "最近触发：手动命令": "Last trigger: command",
  "正在设置会话标题…": "Setting session title…",
  "生成标题：{0}": "Generated title: {0}",
  重新总结并自动设置标题: "Summarize and set title again",
  "使用 /session-title 后台全量总结并自动设置标题；顶部「自动总结」可查看调试信息。":
    "Use /session-title to summarize and set the title in the background. Open Auto summary in the header for diagnostics.",
  "此会话已暂停自动命名，以保护人工标题或无法确认的轮次边界。":
    "Automatic naming is paused to protect a manual title or uncertain turn boundaries.",
  "此推荐标题已应用，无需重复操作。": "This suggested title has already been applied.",
  会话智能命名: "Smart session titles",
  会话总结与标题: "Session summary and title",
  "用法：/session-title（无需参数）": "Usage: /session-title (no arguments)",
  "正在读取会话总结…": "Loading session summary…",
  "会话文本将发送至 Toolkit 配置的模型服务；不包含工具原始输出和思考过程。":
    "Conversation text is sent to the configured Toolkit model. Raw tool output and reasoning are excluded.",
  "正在读取完整历史…": "Reading complete history…",
  "正在总结分段 {0}/{1}": "Summarizing segment {0}/{1}",
  "已取消会话总结。": "Session summary canceled.",
  "标题已应用。": "Title applied.",
  "覆盖 {0} 条用户与助手消息 · 截至位置 {1}":
    "Covers {0} user and assistant messages · through position {1}",
  "原有标题：{0}": "Previous title: {0}",
  应用推荐标题: "Apply suggested title",
  "如需收尾，先审阅此总结，再执行 /clear。当前 Paseo 不支持插件在 /clear 前拦截。":
    "To wrap up, review this summary, then run /clear. This Paseo version has no plugin interception before /clear.",
  "正在读取设置…": "Loading settings…",
  重置设置: "Reset settings",
  自动命名: "Automatic naming",
  前几轮自动维护业务标题: "Maintain business titles during the first few turns",
  "仅对能够确认轮次的新会话生效；人工改名后停止覆盖。":
    "Applies to new sessions with known turn boundaries. Stops after a manual rename.",
  "自动判断轮数（1–20）": "Automatic analysis turns (1–20)",
  "标题最多字符数（1–100）": "Maximum title characters (1–100)",
  "复用 Toolkit 模型：工作区覆盖优先，否则使用此 Host 默认模型。":
    "Uses Toolkit models: workspace override first, otherwise this Host’s default.",
  "请输入范围内的正整数。": "Enter a positive integer within the range.",
  "会话历史不完整，请刷新后重试；未执行改名。":
    "Conversation history is incomplete. Refresh and retry; no title was changed.",
  "会话历史分页未前进，请刷新后重试。": "History pagination made no progress. Refresh and retry.",
  "模型返回的总结格式无效，请重试。": "The model returned an invalid summary format. Retry.",
  "会话没有可总结的文本。": "This conversation has no text to summarize.",
  "推荐标题超过长度限制或格式无效，原标题已保留。":
    "The suggested title exceeds the limit or is invalid. The previous title was preserved.",
  "会话标题写回失败，请检查此 Host 的 Paseo CLI 与 daemon 连接。":
    "Could not save the title. Check the Paseo CLI and daemon connection on this Host.",
  "模型请求失败，请检查 Toolkit 模型配置后重试。":
    "Model request failed. Check the Toolkit model configuration and retry.",
  "模型输出达到 token 上限，标题生成被截断，请重试。":
    "Model output reached the token limit and title generation was truncated. Retry.",
  "会话不可用，请刷新后重试。": "Conversation unavailable. Refresh and retry.",
  "请等待当前会话执行完成后再总结。":
    "Wait for the current conversation turn to finish before summarizing.",
  "会话标题已变化，请重新生成预览。": "The conversation title changed. Generate a fresh preview.",
  "会话内容已变化，请重新生成预览。": "The conversation content changed. Generate a fresh preview.",
  "请先配置 Toolkit 共用 AI 模型。": "Configure a shared Toolkit AI model first.",
  "会话总结服务已停止。": "The session summary service has stopped.",
  "会话总结保存失败，请重试。": "Could not save the session summary. Retry.",
  "总结正在处理，请稍后重试。": "A summary is being processed. Retry shortly.",
  "会话总结已变化，请刷新后重试。": "The session summary changed. Refresh and retry.",
  "会话命名设置不可用，请刷新后重试。":
    "Session title settings are unavailable. Refresh and retry.",
  全域总览: "Global Overview",
  知行空间: "Knowledge & Action",
  打开知行空间: "Open Knowledge & Action",
  知行上下文: "Knowledge context",
  技能与记忆: "Skills and memory",
  固定: "Pinned",
  "在原生对话中继续思考与行动；技能和记忆在右侧管理。":
    "Continue in native conversations; manage skills and memory in the right panel.",
  "固定工作区，工作台内不提供删除或移除操作。":
    "Pinned workspace. Workbench does not offer delete or remove actions.",
  "请在知行空间工作区中打开此面板。": "Open this panel in the Knowledge & Action workspace.",
  "更新技能或记忆后，新建对话可完整应用最新上下文；已有对话可能保留先前内容。":
    "Start a new conversation to apply the latest skills and memory. Existing conversations may retain earlier context.",
  "请更新 Paseo 后打开知行空间。": "Update Paseo to open Knowledge & Action.",
  "知行空间尚未准备好，请重试。": "Knowledge & Action is not ready. Try again.",
  "正在打开原生工作区…": "Opening native workspace…",
  "原生文件打开暂不可用，请从文件树打开。":
    "Native file opening is unavailable. Open it from the file tree.",
  未命名会话: "Untitled session",
  显示会话列表: "Show session list",
  隐藏会话列表: "Hide session list",
  "更多会话({0})": "More sessions ({0})",
  "收起会话({0})": "Collapse sessions ({0})",
  "重命名 workspace": "Rename workspace",
  "复制 workspace": "Copy workspace name",
  "归档 workspace": "Archive workspace",
  "归档 workspace？": "Archive workspace?",
  工作区操作: "Workspace actions",
  工作区名称: "Workspace name",
  "置顶设置保存失败，请刷新后重试。": "Could not save pins. Refresh and retry.",
  已置顶: "Pinned",
  新建: "New",
  "新建：{0}": "New: {0}",
  "新建工作区：{0}": "New workspace: {0}",
  "展开/折叠：{0}": "Expand/collapse: {0}",
  "新建 Agent 会话": "New Agent session",
  "新建 Agent 会话：{0}": "New Agent session: {0}",
  新建终端: "New terminal",
  打开工作区: "Open workspace",
  "复制 agentId": "Copy agentId",
  "已复制 agentId": "agentId copied",
  "操作失败：{0}": "Action failed: {0}",
  "请在工作区标签栏中使用 + 新建 Agent": "Use + in the workspace tab bar to start a new Agent",
  项目: "Projects",
  定位当前: "Locate current",
  "已发现 {0} 项目 · 同步中": "Found {0} projects · syncing",
  "搜索项目、工作区或会话": "Search projects, workspaces or sessions",
  "搜索项目、Host、分支或会话": "Search projects, Hosts, branches or sessions",
  聚焦侧栏搜索: "Focus sidebar search",
  全部折叠: "Collapse all",
  全部展开: "Expand all",
  筛选: "Filter",
  清除筛选: "Clear filters",
  清筛选: "Clear filters",
  状态: "Status",
  在线: "Connection",
  全部连接: "All connections",
  仅在线: "Online only",
  仅离线: "Offline only",
  "无 Agent": "No Agent",
  排序与视图: "Sort & view",
  浏览方式: "Browse by",
  工作区排序: "Sort workspaces",
  会话排序: "Sort sessions",
  "最近活动（新→旧）": "Recent activity (newest first)",
  "最近活动（旧→新）": "Recent activity (oldest first)",
  "最近输入（新→旧）": "Last input (newest first)",
  "最近输入（旧→新）": "Last input (oldest first)",
  "名称 A→Z": "Name A→Z",
  "名称 Z→A": "Name Z→A",
  "标题 A→Z": "Title A→Z",
  "标题 Z→A": "Title Z→A",
  搜索包含已归档: "Include archived in search",
  关闭菜单: "Close menu",
  实时状态: "Live status",
  "显示全部（{0}）": "Show all ({0})",
  没有匹配的结果: "No matching results",
  当前位置被筛选隐藏: "Current location is hidden by filters",
  清除条件并定位: "Clear filters and locate",
  当前目标已失效: "Current target is no longer available",
  暂无工作区: "No workspaces",
  新建分组: "New group",
  添加项目: "Add projects",
  加入分组: "Add to groups",
  管理所属分组: "Manage group membership",
  移出当前分组: "Remove from this group",
  排序项目: "Reorder projects",
  "排序 Host": "Reorder Hosts",
  排序分组: "Reorder groups",
  排序组内项目: "Reorder projects",
  完成: "Done",
  "已达到分组数量上限。": "The group limit has been reached.",
  管理分组: "Manage groups",
  "永久删除未完成，请重试。": "Permanent deletion did not finish. Please retry.",
  已归档: "Archived",
  "已归档（{0}）": "Archived ({0})",
  已归档工作区: "Archived workspace",
  其他: "Other",
  恢复会话: "Restore session",
  已恢复会话: "Session restored",
  已永久删除: "Deleted permanently",
  永久删除后无法恢复: "Permanent deletion cannot be undone",
  没有已归档的会话: "No archived sessions",
  "显示更多（{0}）": "Show more ({0})",
  "加载已归档会话失败：{0}": "Could not load archived sessions: {0}",
  会话操作: "Session actions",
  置顶项目: "Pin project",
  取消置顶项目: "Unpin project",
  重命名项目: "Rename project",
  项目名称: "Project name",
  移除项目: "Remove project",
  "移除项目？": "Remove project?",
  "仅影响当前插件视图，不影响 Paseo 原生项目。留空可恢复原名。":
    "Applies only in this plugin view and does not change the native Paseo project. Leave empty to restore the original name.",
  "仅从当前插件视图隐藏，不会删除 Paseo 原生项目或磁盘文件；可在侧栏底部「已隐藏的项目」中恢复。":
    "Hides this project only in this plugin view without deleting the native Paseo project or files. Restore it from Hidden projects at the bottom of the sidebar.",
  "点按、右键或长按打开操作菜单": "Tap, right-click, or long-press for actions",
  "已隐藏的项目（{0}）": "Hidden projects ({0})",
  暂不可用的项目: "Unavailable project",
  "恢复显示：{0}": "Show again: {0}",
  "清除记录：{0}": "Clear record: {0}",
  恢复: "Restore",
  清除: "Clear",
  "恢复项目失败，请稍后重试。": "Could not restore the project. Try again later.",
  原收藏: "Former favorites",
  "当前设备的 Toolkit 插件版本过旧，无法保存工作台设置，请升级插件后重试。":
    "Toolkit on this device is outdated and cannot save Workbench settings. Update the plugin and try again.",
  置顶工作区: "Pin workspace",
  取消置顶工作区: "Unpin workspace",
  所选项目将保存到: "Selected projects are saved to ",
  "Host 分组按资源归属自动更新；本次选择将保存到":
    "Host groups update automatically by resource ownership; this selection is saved to ",
  "配置 Host": "Configuration Host",
  "所有客户端请选择同一配置 Host；仅在该 Host 启用工作台。":
    "Choose the same configuration Host on all clients; enable Workbench only on that Host.",
  "配置 Host 当前不可编辑，请等待恢复连接。":
    "Configuration Host is unavailable for editing. Wait for reconnection.",
  "工作台已停用。": "Workbench is disabled.",
  "工作台已停用或配置 Host 已断开。":
    "Workbench is disabled or its configuration Host disconnected.",
  "工作区已创建，请刷新后检查归属。": "Workspace created. Refresh to check its project.",
  "工作区已创建，但实际项目归属发生变化；请通过项目节点的菜单确认合并。":
    "Workspace created, but its project changed. Confirm the merge from its project menu.",
  结束管理: "Finish organizing",
  管理目录: "Manage folders",
  组织项目: "Organize projects",
  新建分类文件夹: "New folder",
  重命名: "Rename",
  "移动到…": "Move to…",
  隐藏项目节点: "Hide project",
  显示项目节点: "Show project",
  "隐藏空 workspace 项目节点": "Hide empty projects",
  正常显示: "Show project and workspaces",
  "仅显示 Workspace": "Show workspaces only",
  "隐藏整个 Project": "Hide project and workspaces",
  取消全部隐藏: "Unhide all projects",
  已隐藏: "Hidden",
  根节点更多操作: "More tree actions",
  显示隐藏节点: "Show hidden nodes",
  删除文件夹: "Delete folder",
  "合并到…": "Merge into…",
  取消合并: "Split group",
  "新建 workspace": "New workspace",
  名称: "Name",
  目标文件夹: "Destination folder",
  顶层: "Top level",
  创建文件夹: "Create folder",
  保存名称: "Save name",
  确认移动: "Confirm move",
  "内容会提升到上一层，不会删除项目或 workspace。":
    "Contents move to the parent folder. Projects and workspaces are preserved.",
  确认删除文件夹: "Confirm folder deletion",
  "整个项目及其全部 workspace 将合并显示。":
    "The entire project and all its workspaces will be grouped together.",
  确认合并: "Confirm merge",
  拆出: "Separate",
  "目标 Host 上的绝对目录路径": "Absolute directory path on the target Host",
  "Workspace 名称（可选）": "Workspace name (optional)",
  "所选目录已有项目归属，确认后将整体合并到当前显示组。":
    "This directory belongs to another project. Confirming merges its entire group into this display group.",
  确认合并并创建: "Confirm merge and create",
  "创建 workspace": "Create workspace",
  原生项目组操作: "Native project group actions",
  整理此显示组: "Organize this display group",
  切换原生视图: "Switch to native view",
  项目操作: "Project actions",
  更多: "More",
  更多项目: "More projects",
  分组与场景: "Groups and scenarios",
  "原生项目操作暂不可用，请切换原生视图后重试。":
    "Native project actions are unavailable. Switch to Native view and try again.",
  复制分支名称: "Copy branch name",
  复制路径: "Copy path",
  复制坐标: "Copy coordinates",
  导航视图: "Navigation view",
  工作台视图: "Workbench view",
  分组操作: "Group actions",
  只显示工作空间: "Show workspaces only",
  分组在搜索工作台维护: "Manage groups in the search workbench",
  "此分组暂无项目，请在搜索工作台添加。":
    "This group has no projects. Add projects in the search workbench.",
  复制完整路径: "Copy full path",
  完整路径: "Full path",
  已复制: "Copied",
  复制失败: "Copy failed",
  原生项目目录: "Native project directories",
  "按 Host 展示原生项目及其工作空间。": "Native projects and their workspaces, grouped by Host.",

  工作台: "Workbench",
  "{0}设置": "{0} settings",
  "新增树节点...": "Add tree node...",
  管理: "Manage",
  原生视图: "Native view",
  自定义视图: "Custom view",
  离线: "Offline",
  "正在读取项目…": "Loading projects…",
  暂无项目: "No projects",
  "当前客户端不支持工作区导航，请更新 Paseo。": "Update Paseo to navigate to workspaces.",
  "Toolkit 模型": "Toolkit models",
  "Toolkit 模型设置": "Toolkit model settings",
  "Toolkit 版本 v{0}": "Toolkit version v{0}",
  快捷提问: "Quick questions",
  维护快捷提问: "Manage quick questions",
  设置快捷提问: "Quick question settings",
  "快捷提问 ·": "Quick questions ·",
  当前工作空间的话术库: "Questions for this workspace",
  已保存: "Saved",
  保存修改: "Save changes",
  "正在保存…": "Saving…",
  "＋ 手动添加": "＋ Add manually",
  从工作区对话总结: "Summarize workspace history",
  模型设置: "Model settings",
  收起模型设置: "Hide model settings",
  "快捷提问已保存，各设备将同步更新。": "Quick questions saved and synced across devices.",
  "总结提示词已保存。": "Summary prompt saved.",
  "已加入 {0} 条，跳过 {1} 条重复话术。请保存。":
    "Added {0}; skipped {1} duplicates. Save your changes.",
  重试保存: "Retry save",
  "其他设备已更新。当前草稿仍保留，请复制需要的内容后载入最新版本。":
    "Another device updated these settings. Copy any draft changes before loading the latest version.",
  放弃草稿并载入最新版本: "Discard draft and load latest",
  "尚未配置 Toolkit 模型，暂时无法从历史生成问题。":
    "Configure a Toolkit model to summarize history.",
  配置模型: "Configure model",
  添加快捷提问: "Add quick question",
  取消: "Cancel",
  "例如：检查当前服务器集群的健康状态": "Example: Check the health of the server cluster",
  添加到问题库: "Add to questions",
  "主机已停用快捷提问，可在 Toolkit 功能设置中启用。":
    "Quick questions are disabled for this host. Enable them in Toolkit feature settings.",
  "话术不能为空，且每条不超过 8000 字符。": "Each question must contain 1–8,000 characters.",
  还没有快捷提问: "No quick questions yet",
  "点击上方“手动添加”，或者从工作区对话中总结候选问题。":
    "Add a question manually or summarize workspace history.",
  "来自历史总结 · 约 {0} 次": "From history · about {0} times",
  手动添加: "Added manually",
  快捷提问话术: "Quick question text",
  上移: "Move up",
  下移: "Move down",
  置顶: "Move to top",
  置底: "Move to bottom",
  "模型：{0}": "Model: {0}",
  总结模型: "Summary model",
  快捷入口已启用: "Workspace shortcut enabled",
  快捷入口已停用: "Workspace shortcut disabled",
  "已从草稿移除，请保存修改。": "Removed from draft. Save your changes.",
  总结提示词: "Summary prompt",
  收起提示词: "Hide prompt",
  总结提示词内容: "Summary prompt content",
  "总结提示词不能为空，且不超过 8000 字符。": "The summary prompt must contain 1–8,000 characters.",
  "保存后用于下一次总结；JSON 格式和来源校验由插件固定。":
    "Saved changes apply to the next summary. JSON format and source validation are fixed by the plugin.",
  保存提示词: "Save prompt",
  还原默认: "Restore defaults",
  编辑: "Edit",
  完成编辑: "Done editing",
  删除: "Delete",
  取消删除: "Cancel deletion",
  确认删除: "Confirm deletion",
  "{0}第 {1} 条": "{0} question {1}",
  "删除第 {0} 条": "Delete question {0}",
  "取消删除第 {0} 条": "Cancel deleting question {0}",
  "确认删除第 {0} 条": "Confirm deleting question {0}",
  "确认删除第 {0} 条（{1} 秒后可用）": "Confirm deleting question {0} (available in {1}s)",
  "{0} 秒后可确认删除": "Confirm deletion in {0}s",
  搜索问题: "Search questions",
  正在读取问题: "Loading questions",
  "正在读取快捷提问…": "Loading quick questions…",
  重试读取: "Retry loading",
  重试: "Retry",
  已停用: "Disabled",
  "直接发送：{0}": "Send now: {0}",
  直接发送: "Send now",
  编辑后发送: "Edit before sending",
  点击问题直接发送: "Click a question to send it now",
  点击铅笔可先编辑: "Click the pencil to edit it first",
  "无法发送，已复制到剪贴板。": "Could not send. Copied to the clipboard.",
  "无法发送。": "Could not send.",
  "填入输入框：{0}": "Insert into composer: {0}",
  填入输入框: "Insert into composer",
  "选择问题后会填入输入框，发送前仍可编辑。":
    "Choosing a question fills the composer; edit it before sending.",
  "无法写入输入框，已复制到剪贴板。": "Could not write to the composer. Copied to the clipboard.",
  "无法写入输入框。": "Could not write to the composer.",
  无匹配结果: "No matches",
  暂无问题: "No questions yet",
  编辑问题: "Edit question",
  发送编辑后的问题: "Send edited question",
  复制问题: "Copy question",
  "已复制到剪贴板。": "Copied to the clipboard.",
  "无法复制到剪贴板。": "Could not copy to the clipboard.",
  "从当前工作空间（含归档）最近的用户提问中提炼最多 20 条候选。":
    "Generate up to 20 candidates from recent user questions in this workspace, including archived conversations.",
  最近: "Latest",
  历史条数: "History limit",
  条用户提问: "user questions",
  "保存中…": "Saving…",
  保存设置: "Save settings",
  "历史条数必须为正整数。": "The history limit must be a positive integer.",
  "尚未配置总结模型。": "No summary model configured.",
  开始总结: "Start summary",
  重试总结: "Retry summary",
  重新开始: "Start again",
  重新总结: "Summarize again",
  "重试总结（含失败对话）": "Retry summary, including failed conversations",
  "正在启动…": "Starting…",
  "正在取消…": "Canceling…",
  取消总结: "Cancel summary",
  读取历史: "Reading history",
  分批总结: "Summarizing batches",
  合并候选: "Merging candidates",
  候选问题已就绪: "Candidates ready",
  总结失败: "Summary failed",
  总结已取消: "Summary canceled",
  查看详情: "Show details",
  查看进度: "Show progress",
  查看候选: "Show candidates",
  收起: "Hide",
  "任务状态读取失败：": "Could not load task status: ",
  重试读取进度: "Retry loading progress",
  "点击“重试总结”将重新读取历史并生成候选，已保存的问题不受影响。":
    "Retry reads history again and generates new candidates. Saved questions are kept.",
  "用户提问和必要的相邻助手文本会发送到已配置的模型服务；频次为分批归并后的估算值。":
    "User questions and nearby assistant context are sent to the configured model service. Frequencies are estimates after batch merging.",
  当前阶段: "Current stage",
  "· 读取成功": "· Read",
  "个对话 · 用户提问": "conversations · User questions",
  "条 · 失败": "questions · Failed",
  个: "conversations",
  "未读取：": "Could not read: ",
  收起执行详情: "Hide execution details",
  展开执行详情: "Show execution details",
  "最近 100 条记录 · 新记录在前": "Latest 100 events · newest first",
  "候选已加入问题库，请点击顶部“保存修改”。": "Candidates added. Click Save changes at the top.",
  "暂无候选提问，可重新总结或手动添加。":
    "No candidates. Summarize again or add questions manually.",
  "选择前 N 条": "Select top N",
  加入所选: "Add selected",
  条: "questions",
  选择: "Select",
  取消选择: "Deselect",
  "{0}第 {1} 条 · 约 {2} 次": "{0} question {1} · about {2} times",
  "候选问题 {0}": "Candidate question {0}",
  候选问题: "Candidate question",
  "添加第 {0} 条到快捷提问": "Add question {0} to quick questions",
  "{0}原始对话（{1}）": "{0} source conversations ({1})",
  查看: "Show",
  "从候选中移除第 {0} 条": "Remove candidate {0}",
  "打开原始对话 {0}": "Open source conversation {0}",
  主机默认: "Host default",
  工作区独立配置: "Workspace override",
  "主机默认（所有工作区）": "Host default (all workspaces)",
  当前工作区单独配置: "Workspace override",
  "历史总结和增强共用。当前使用：": "Shared by summary and enhancement. Using: ",
  模型连接: "Model connection",
  收起设置: "Hide settings",
  "API 地址，例如 https://api.example.com/v1": "API URL, e.g. https://api.example.com/v1",
  "API Key 已保存，留空保留": "API key saved; leave blank to keep",
  "API Key（可选）": "API key (optional)",
  模型名称: "Model name",
  获取模型列表: "Fetch models",
  "正在获取…": "Fetching…",
  选择模型: "Choose a model",
  测试连接: "Test connection",
  "正在测试…": "Testing…",
  "个模型 · 也可手动填写": " models · or enter a name manually",
  收起列表: "Hide list",
  搜索模型: "Search models",
  "选择模型 {0}": "Choose model {0}",
  "无匹配模型，可手动填写。": "No matching models. Enter a model name manually.",
  "连接正常 ·": "Connected ·",
  "ms · JSON 测试通过": "ms · JSON test passed",
  重试保存模型: "Retry saving model",
  保存模型配置: "Save model configuration",
  "将清除凭据 · 撤销": "Key will be cleared · Undo",
  清除已保存凭据: "Clear saved key",
  "正在读取模型配置…": "Loading model configuration…",
  重试读取模型配置: "Retry loading model configuration",
  "模型配置已更新，当前草稿保留。": "Model configuration changed. Your draft is kept.",
  载入最新模型配置: "Load latest model configuration",
  "模型配置已保存。": "Model configuration saved.",
  "已恢复使用主机默认模型。": "Restored the host default model.",
  "正在恢复…": "Restoring…",
  恢复使用主机默认模型: "Use host default model",
  "请选择工作区。": "Select a workspace.",
  "候选任务已更新或尚未完成，请刷新后重试。":
    "The candidate task changed or is not finished. Refresh and retry.",
  "共读取 {0} 条用户提问，选用最近 {1} 条参与总结":
    "Read {0} user questions; using the latest {1} for this summary",
  "其他设备已更新此工作空间。请重新加载后再保存；当前编辑内容仍保留。":
    "Another device updated this workspace. Reload before saving; your draft is kept.",
  "历史分页没有前进，请重试。": "History pagination did not advance. Retry loading.",
  "历史读取不完整，请重试。": "History is incomplete. Retry loading.",
  "合并第 {0} 轮第 {1}/{2} 组格式校验失败：{3} 正在自动重试 1/1":
    "Merge round {0}, group {1}/{2} failed validation: {3} Retrying 1/1",
  "存在重复话术，请合并后保存。": "Duplicate questions found. Merge them before saving.",
  "工作区模型配置需要指定工作区。": "Select a workspace for a model override.",
  "工作空间不存在或已不可用。": "The workspace no longer exists or is unavailable.",
  已取消总结: "Summary canceled",
  "已读取 {0}：{1} 条用户提问": "Read {0}: {1} user questions",
  "当前对话已不可用，请重新打开。": "This conversation is unavailable. Open it again.",
  "快捷提问已停用，请先在功能设置或当前工作区启用。":
    "Quick questions are disabled. Enable them in feature settings or this workspace.",
  "开启后通过公开侧栏视图提供全部项目优先的四维导航与实时 Agent 状态；请在「设置 → 侧边栏 → 侧边栏视图」选择对应工作台名称。":
    "Enables the public sidebar view with all-projects-first four-dimensional navigation and live agent status; select your Workbench name in Settings → Sidebar → Sidebar View.",
  "正在加载设置…": "Loading settings…",
  "设置加载失败或配置无效，请重新加载。":
    "Failed to load settings or the configuration is invalid. Please reload.",
  "快捷提问数据无法读取，请检查主机上的 toolkit 数据文件。":
    "Could not read quick questions. Check the Toolkit data file on this host.",
  "总结失败，请重试。": "Summary failed. Please retry.",
  "总结完成：生成 {0} 条候选，读取失败 {1} 个对话":
    "Summary complete: {0} candidates; {1} conversations could not be read",
  "总结已取消，已保存的快捷提问不受影响": "Summary canceled. Saved quick questions are kept",
  "总结服务请求失败（HTTP {0}），请检查连接配置或稍后重试。":
    "Summary request failed (HTTP {0}). Check the connection or retry later.",
  "找到 {0} 个对话，开始读取历史": "Found {0} conversations; reading history",
  提供商不可用或历史无法恢复: "The provider is unavailable or history could not be restored",
  "服务未返回 JSON，请检查 API 地址。": "The service did not return JSON. Check the API URL.",
  "服务返回的模型列表格式不正确，可手动填写模型名称。":
    "The model list format is invalid. Enter a model name manually.",
  "模型候选引用了输入中不存在的来源，请重试总结。":
    "A candidate referenced an unknown source. Retry the summary.",
  "模型响应缺少有效的 candidates、text 或 sourceIds 字段，请重试总结。":
    "The response is missing valid candidates, text or sourceIds fields. Retry the summary.",
  "模型已连接，但未返回要求的 JSON 测试结果。请检查模型是否支持 JSON 输出。":
    "The model connected but did not return the required JSON test result. Check JSON output support.",
  "模型服务请求失败（HTTP {0}），请检查地址、API Key 和模型。":
    "Model request failed (HTTP {0}). Check the URL, API key and model.",
  "模型服务连接超时（20 秒），请重试。":
    "The model connection timed out after 20 seconds. Please retry.",
  "模型未返回文本，请检查模型是否支持 Chat Completions。":
    "The model returned no text. Check Chat Completions support.",
  "模型未返回有效文本，请检查模型配置。":
    "The model returned no valid text. Check the model configuration.",
  "模型输出超出长度限制，请重试总结。":
    "Model output exceeded the length limit. Retry the summary.",
  "模型返回的内容不是有效 JSON，请重试总结。":
    "The model returned invalid JSON. Retry the summary.",
  "模型配置已在其他页面更新，请重新加载后保存；当前草稿仍保留。":
    "Model configuration changed on another page. Reload before saving; your draft is kept.",
  "正在使用 {0} 总结第 {1}/{2} 批（{3} 条提问）":
    "Using {0} to summarize batch {1}/{2} ({3} questions)",
  "正在合并第 {0} 轮 · {1}/{2} 组（{3} 条候选）":
    "Merging round {0} · group {1}/{2} ({3} candidates)",
  正在启动总结: "Starting summary",
  "正在查找当前工作空间的对话（包含归档），选取最近 {0} 条用户提问":
    "Finding workspace conversations, including archived ones, for the latest {0} user questions",
  "正在读取 {0}/{1}：{2}": "Reading {0}/{1}: {2}",
  "此工作空间正在总结，请等待或取消当前任务。":
    "A summary is already running for this workspace. Wait or cancel it.",
  "没有可总结的用户提问。请检查历史读取结果后重试。":
    "No user questions to summarize. Check history loading and retry.",
  "第 {0}/{1} 批总结完成": "Batch {0}/{1} complete",
  "第 {0}/{1} 批格式校验失败：{2} 正在自动重试 1/1":
    "Batch {0}/{1} failed validation: {2} Retrying 1/1",
  "请使用不含凭据的 HTTP(S) API 地址。": "Use an HTTP(S) API URL without embedded credentials.",
  "请先保存总结模型的 API 地址和模型名称。": "Save the summary model API URL and model name first.",
  "请等待对话空闲后发送。": "Wait until the conversation is idle before sending.",
  "读取失败：{0} · {1}": "Could not read {0} · {1}",
  "问题标识重复，请重新加载。": "Duplicate question IDs. Please reload.",
  "{0}（已自动重试 1 次）": "{0} (retried once automatically)",
  "当前阶段 {0}/{1} · 读取成功 {2} 个对话 · 用户提问 {3} 条 · 失败 {4} 个":
    "Stage {0}/{1} · Read {2} conversations · {3} user questions · {4} failed",
  "Toolkit 设置": "Toolkit Settings",
  "Toolkit 语言偏好": "Toolkit Language Preference",
  "选择 Toolkit 界面显示语言，也可跟随 Paseo 客户端默认设置。":
    "Choose display language for Toolkit or follow Paseo client default.",
  跟随客户端语言: "Follow Client Language",
  简体中文: "Simplified Chinese",
  已启用: "Enabled",
  "按轮折叠推理与工具调用，关闭后使用 Paseo 原生显示。":
    "Group reasoning and tool calls by turn. Turn off to restore Paseo’s native display.",
  活动显示方式: "Activity layout",
  按轮折叠: "Fold by turn",
  逐条展示: "Separate cards",
  活动配色: "Activity palette",
  鲜明: "Vivid",
  柔和: "Soft",
  高对比度: "High contrast",
  只读消息保护: "Readonly Message Protection",
  "提供跨 Host 侧栏导航、项目分组以及知行空间的技能与记忆。":
    "Provides cross-host sidebar navigation, project groups, and Knowledge & Action for skills and memory.",
  使用说明: "Usage Notes",
  "AI 共享模型服务": "AI Shared Model Service",
  "Host 默认模型与工作区覆盖": "Host Default Model & Workspace Overrides",
  "仅对能够确认轮次的新会话生效；人工重命名后自动停止覆盖。":
    "Applies to new sessions with recognized turns; manual renaming stops further updates.",
  "标题最大字符数（1–100）": "Max Title Length (1–100)",
  "适用于自动命名、手动生成和归档命名。":
    "Applies to automatic, on-demand and archive title generation.",
  "AI 模型配置": "AI Model Settings",
  待确认: "Needs input",
  运行中: "Running",
  空闲: "Idle",
  异常: "Error",
  已完成: "Finished",
  启动中: "Starting",
  同步中: "Syncing",
  状态未知: "Unknown",
  "最后交互：{0}": "Last activity: {0}",
  刚刚: "Just now",
  "{0} 前": "{0} ago",
  已合并: "Merged",
  草稿: "Draft",
  打开中: "Open",
  已关闭: "Closed",
  有未提交改动: "Uncommitted changes",
  检查通过: "Checks passed",
  检查失败: "Checks failed",
  检查中: "Checks running",
  "Paseo 工作树": "Paseo worktree",
  工作树: "Worktree",
  项目主目录: "Project root",
  分支: "Branch",
  类型: "Type",
  路径: "Path",
  会话: "Sessions",
  暂无会话: "No sessions",
  "{0} 个 · {1} 个运行中": "{0} · {1} running",
  "{0} 个": "{0}",
  "{0} 个运行中": "{0} running",
  创建: "Created",
  最后交互: "Last active",
  "思考 {0}": "Thinking {0}",
  "{0} 个权限请求": "{0} permission requests",
  错误: "Error",
  后台任务: "Background tasks",
  上下文: "Context",
  "已用 {0}%": "{0}% used",
  "{0} / {1} tokens": "{0} / {1} tokens",
  最后输入: "Last input",
  最后更新: "Last updated",
  未分组: "Ungrouped",
  "{0} 台": "{0} hosts",
  "{0} 个项目": "{0} projects",
  机器人: "Bots",
  启用机器人: "Enable Bots",
  全部项目: "All projects",
  "{0} 项结果": "{0} results",
  "全部项目 {0}": "All projects {0}",
  分组: "Groups",
  需要配置: "Needs setup",
  不支持此平台: "Not supported on this platform",
  需先启用上级功能: "Requires parent feature",
  读取失败: "Failed to load",
  读取中: "Loading",
  "打开 {0} 设置": "Open {0} settings",
  "历史总结依赖 AI 模型，当前 Host 尚未配置":
    "History summaries need an AI model, which is not configured on this host",
  "依赖 AI 模型，当前 Host 尚未配置": "Needs an AI model, which is not configured on this host",
  "历史总结使用 AI 模型": "History summaries use the AI model",
  "依赖 AI 模型": "Uses the AI model",
  去配置: "Configure",
  "（仅 Web / 桌面）": " (Web / desktop only)",
  对话显示: "Conversation display",
  输入框工具: "Composer tools",
  文件预览: "File preview",
  紧凑活动: "Compact activity",
  吸顶提问: "Sticky questions",
  "长会话中把当前回答对应的提问固定在顶部；同时控制机器人输入框的图钉。":
    "Pins the question for the current answer at the top of long chats; also controls the pin in the bot composer.",
  "隐藏已发送消息的撤回与编辑操作，防止误触破坏会话历史。":
    "Hides undo and edit actions on sent messages to protect chat history from accidental changes.",
  "任务运行时输入框显示流动彩色边框。":
    "Shows an animated colored border around the composer while a task is running.",
  提示词增强: "Prompt enhancement",
  "输入框按钮与 /enhance 命令，结合项目上下文改写草稿并支持还原。":
    "A composer button and /enhance command that rewrite drafts with project context, with undo.",
  "输入框话术浮层、工作区提问维护与历史总结推荐。":
    "Composer prompt overlay, per-workspace questions, and history-based suggestions.",
  "输入框旁一键提交 /clear 归档当前会话，并在后台生成标题。":
    "One-click /clear next to the composer archives the current chat and titles it in the background.",
  "Markdown 查找预览": "Markdown find preview",
  "在文件面板中提供可页内查找的 Markdown 预览方式。":
    "Adds a searchable Markdown preview to the file panel.",
  "在新会话的前几轮自动提炼业务标题；人工重命名后停止覆盖。":
    "Generates a descriptive title during the first turns of a new chat; stops after a manual rename.",
  会话列表面板: "Session list panel",
  "Explorer 中的会话列表与命令中心入口，含重命名与永久删除。":
    "Session list in the Explorer and the command center entry, with rename and permanent delete.",
  "跨 Host 侧栏导航、项目分组、知行空间与主题。":
    "Cross-host sidebar navigation, project groups, knowledge space, and themes.",
  新版侧栏: "New sidebar",
  "全部项目优先的四维导航与实时 Agent 状态。":
    "All-projects-first navigation in four views with live agent status.",
  悬停摘要卡片: "Hover summary card",
  "鼠标停留在侧栏工作区或会话上时显示详情。":
    "Shows details when hovering over a workspace or session in the sidebar.",
  "机器人对话、记忆、例程、团队、技能与工具。":
    "Bot chats, memory, routines, teams, skills, and tools.",
  重新加载: "Reload",
  设置已同步: "Settings synced",
  部分设置无法读取: "Some settings could not be loaded",
  "Toolkit v{0} · 需 Paseo {1} · 主机 {2}": "Toolkit v{0} · requires Paseo {1} · host {2}",
  "关闭机器人？": "Turn off Bots?",
  "将停止 {0} 个启用中的例程调度与后台服务，并隐藏机器人入口；聊天记录与记忆文件保留在 Host。":
    "This stops {0} active routines and background services and hides the Bots entry. Chat history and memory files stay on the host.",
  "将停止例程调度等后台服务，并隐藏机器人入口；聊天记录与记忆文件保留在 Host。":
    "This stops routine scheduling and other background services and hides the Bots entry. Chat history and memory files stay on the host.",
  关闭机器人: "Turn off Bots",
  "恢复「{0}」为默认值？": 'Reset "{0}" to defaults?',
  "全部功能开关与语言将恢复默认（机器人默认关闭）。此操作不可撤销。":
    "All feature switches and the language will be reset (Bots default to off). This cannot be undone.",
  "该设置文档中的全部选项将恢复默认。此操作不可撤销。":
    "All options in this settings document will be reset. This cannot be undone.",
  恢复默认: "Reset to defaults",
  已恢复默认: "Defaults restored",
  "恢复默认失败，请重试。": "Reset failed. Please try again.",
  "Toolkit 功能开关": "Toolkit feature switches",
  工作台设置: "Workbench settings",
  会话命名设置: "Session naming settings",
  诊断信息已复制: "Diagnostics copied",
  "复制失败，请重试。": "Copy failed. Please try again.",
  概览: "Overview",
  全部功能的状态与快捷开关: "Status and quick switches for every feature",
  对话与输入: "Conversation & input",
  "对话显示、输入框工具与文件预览": "Conversation display, composer tools, and file preview",
  会话智能命名与会话列表: "Smart session naming and session list",
  "跨 Host 工作台与本设备侧栏偏好": "Cross-host workbench and this device's sidebar preferences",
  机器人启用与新建默认值: "Enable Bots and new-bot defaults",
  "AI 模型": "AI model",
  通用: "General",
  "界面语言、维护与诊断": "Language, maintenance, and diagnostics",
  "保存在当前 Host，连接该 Host 的设备共享":
    "Saved on the current host and shared by every device connected to it",
  本设备: "This device",
  只保存在本设备: "Saved on this device only",
  工作区: "Workspace",
  按工作区分别保存: "Saved per workspace",
  "Host 默认 · 可按工作区覆盖": "Host default · per-workspace override",
  "Host 保存默认值，单个工作区可以覆盖":
    "The host stores the default; individual workspaces can override it",
  "{0} 个机器人 · {1} 个启用中的例程 · {2} 个团队": "{0} bots · {1} active routines · {2} teams",
  概况: "Summary",
  "正在读取…": "Loading…",
  打开机器人: "Open Bots",
  "关闭后将隐藏机器人入口并停止例程调度等后台服务；聊天记录与记忆文件保留在 Host。":
    "Turning this off hides the Bots entry and stops routine scheduling and other background services. Chat history and memory files stay on the host.",
  "机器人默认关闭。开启后在侧栏活动栏显示机器人入口，并在 Host 上启动例程调度等后台服务。":
    "Bots are off by default. Turning them on shows the Bots entry in the activity bar and starts routine scheduling and other background services on the host.",
  "快捷提问的提问列表与总结提示词在工作区面板「快捷提问」中按工作区维护。":
    "Quick question lists and summary prompts are managed per workspace in the Quick Questions workspace panel.",
  "正常 · 修订 {0}": "OK · revision {0}",
  "读取中…": "Loading…",
  "配置无效：{0}": "Invalid settings: {0}",
  "读取失败：{0}": "Failed to load: {0}",
  界面语言: "Language",
  维护与诊断: "Maintenance & diagnostics",
  "恢复默认只影响对应的设置文档，不会删除机器人、分组、会话或模型凭据。":
    "Resetting only affects that settings document; it never deletes bots, groups, sessions, or model credentials.",
  "恢复默认…": "Reset to defaults…",
  诊断信息: "Diagnostics",
  "复制版本、Host、平台与各设置状态，便于反馈问题；不包含任何凭据。":
    "Copies the version, host, platform, and settings status for bug reports. No credentials are included.",
  复制诊断信息: "Copy diagnostics",
  被以下功能使用: "Used by",
  仅历史总结: "History summaries only",
  "支持 OpenAI Chat Completions 及兼容端点。可为主机设置默认配置，并允许特定工作区单独覆盖；凭据只保存在 Host。":
    "Supports OpenAI Chat Completions and compatible endpoints. Set a host default and override it for specific workspaces; credentials are stored only on the host.",
  "需要处理 {0}": "Needs attention {0}",
  "所有功能状态正常。": "All features are healthy.",
  "需先启用「{0}」": 'Turn on "{0}" first',
  "仅 Web / 桌面端可用": "Web / desktop only",
  自动命名新会话: "Auto-name new sessions",
  "在前几轮会话中逐步总结提炼标题；关闭自动命名时不可编辑。":
    "Refines the title over the first few turns. Not editable while auto-naming is off.",
  "/session-title 命令": "/session-title command",
  "在会话中手动生成标题；属于手动操作，始终可用，不受自动命名开关影响。":
    "Generates a title manually in a chat. Always available, independent of auto-naming.",
  "Explorer 中的会话列表与命令中心入口，含重命名与永久删除；关闭后这些入口一并隐藏。":
    "Session list in the Explorer and the command center entry, with rename and permanent delete. Turning this off hides both entries.",
  项目视图: "Project view",
  "Host 视图": "Host view",
  名称视图: "Name view",
  分组视图: "Group view",
  最近优先: "Most recent first",
  最早优先: "Oldest first",
  "工作区 {0}": "Workspaces {0}",
  "会话 {0}": "Sessions {0}",
  搜索含归档: "Search includes archived",
  搜索不含归档: "Search excludes archived",
  "恢复本设备侧栏默认偏好？": "Reset this device's sidebar preferences?",
  "浏览方式、排序、搜索含归档选项与全部折叠状态将恢复默认，不影响分组与置顶。":
    "View mode, sorting, the archived-search option, and all collapsed states will be reset. Groups and pins are not affected.",
  启用工作台: "Enable workbench",
  视图名称: "View name",
  "侧栏与工作台页面显示的标题（留空恢复默认）。":
    "Title shown in the sidebar and workbench page (leave empty for the default).",
  本设备侧栏: "Sidebar on this device",
  "需先启用工作台。": "Turn on the workbench first.",
  当前导航偏好: "Current navigation preferences",
  "保存失败，请重试。": "Save failed. Please try again.",
};
export type TranslationValues = Record<string, string | number>;
function render(template: string, values: TranslationValues) {
  return template.replace(/\{(\d+)\}/g, (match, key: string) => String(values[key] ?? match));
}
const reverse = new Map(
  Object.entries(english).map(([source, translation]) => [translation, source]),
);
/**
 * Renders client literals and typed server messages. Untyped text passes through unchanged:
 * the reverse matcher that guessed at prose was removed when server messages became data.
 */
export function translate(
  locale: SupportedLocale,
  source: string,
  values?: TranslationValues,
): string {
  const message = decodeLocalizedMessage(source);
  if (message) return renderMessage(locale, message);
  const canonical = english[source] !== undefined ? source : reverse.get(source);
  if (canonical !== undefined)
    return render(locale === "en-US" ? english[canonical] : canonical, values ?? {});
  return values ? render(source, values) : source;
}
