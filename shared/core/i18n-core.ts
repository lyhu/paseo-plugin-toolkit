/**
 * 共享国际化核心模块：仅供服务端与客户端共用的结构化词条、本地化错误与消息编解码。
 * 客户端全量字面量翻译表位于 `shared/core/i18n.ts`，避免服务端打包带入数十 KB 的 UI 文案。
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
    "enhance.preview": "预览增强材料",
    "enhance.expired": "模型或项目内容已变化，请重新预览。",
    "enhance.unavailable": "无法预览，请检查工作区及增强模型设置。",
    "enhance.draftOnly": "仅发送草稿",
    "enhance.facts": "项目概况、命令与变更路径（约 {bytes} B，变更路径以发送时为准）",
    "enhance.skipped": "未发送：{files}",
    "enhance.skippedHint": "链接、硬链接、特殊文件或空文件不作为材料读取。",
    "enhance.model": "本次增强使用 {model}",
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
    "quickQuestions.error.conversationArchived": "当前对话已归档，请先恢复后再发送。",
    "quickQuestions.error.waitIdle": "请等待对话空闲后发送。",
    "quickQuestions.error.workspaceUnavailable": "工作空间不存在或已不可用。",
    "quickQuestions.error.summaryRunning": "此工作空间正在总结，请等待或取消当前任务。",
    "quickQuestions.error.noQuestions": "没有可总结的用户提问。请检查历史读取结果后重试。",
    "quickQuestions.error.candidateStale": "候选任务已更新或尚未完成，请刷新后重试。",
    "quickQuestions.error.modelNotConfigured": "请先保存总结模型的 API 地址和模型名称。",
    "quickQuestions.error.canceled": "已取消总结",
    "quickQuestions.error.summaryFailed": "总结失败：{detail}",
    "quickQuestions.error.historyReadFailed": "读取历史失败：{detail}",
    "quickQuestions.error.historyRead": "读取历史失败，请重试。",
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
    // 导航快捷菜单：「置顶」与经典侧栏排序的「置顶」(Move to top) 同字异义，用独立键区分。
    "navigation.pin": "置顶",
    "navigation.unpin": "取消置顶",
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
    "enhance.preview": "Preview enhancement context",
    "enhance.expired": "Model or context changed. Preview again.",
    "enhance.unavailable": "Preview unavailable. Check the workspace and model settings.",
    "enhance.draftOnly": "Draft only",
    "enhance.facts":
      "Project details, commands and changed paths (~{bytes} B; changed paths as of sending)",
    "enhance.skipped": "Not sent: {files}",
    "enhance.skippedHint":
      "Links, hard links, special files and empty files are not read as context.",
    "enhance.model": "Enhance with {model}",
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
    "quickQuestions.error.conversationArchived":
      "This conversation is archived. Restore it before sending.",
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
    "quickQuestions.error.historyRead": "Could not read history. Try again.",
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
    "navigation.pin": "Pin",
    "navigation.unpin": "Unpin",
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
