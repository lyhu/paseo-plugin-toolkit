import { tr } from "../platform/i18n";
import type { ToolkitSettings, ToolkitSwitchKey } from "../../shared/settings/plugin";
import type { SettingsScope, SettingsTabId } from "./types";

/**
 * Toolkit 功能注册表：设置页里「有哪些功能、开关存在哪里、作用域、依赖与平台限制」的唯一来源。
 * 概览矩阵、导航指示和各分页的状态都从这里派生，新增功能只需在 {@link FEATURES} 中登记。
 */
export type FeatureId =
  | "compact"
  | "sticky"
  | "readonly"
  | "runningBorder"
  | "hostSeal"
  | "enhance"
  | "composerPrediction"
  | "quickQuestions"
  | "archiveNew"
  | "branchFromReply"
  | "dshPlanModeDefaultOff"
  | "markdownFind"
  | "sessionTitle"
  | "sessionList"
  | "workbench"
  | "sidebar"
  | "hoverCard"
  | "activitySync"
  | "explorerRail"
  | "bots";

export type FeatureGroupId = "display" | "composer" | "files" | "sessions" | "workbench" | "bots";

/** 开关的存储位置：Toolkit 全局设置字段、模块自身设置文档或本设备偏好。 */
export type FeatureSource =
  | { doc: "toolkit"; key: ToolkitSwitchKey }
  | { doc: "projectTree" }
  | { doc: "sessionTitle" }
  | { doc: "device"; key: "sidebar" | "hoverCard" | "activitySync" };

export interface FeatureMeta {
  id: FeatureId;
  group: FeatureGroupId;
  tab: SettingsTabId;
  /** 中文字面量，经 `tr()` 翻译。 */
  title: string;
  description: string;
  scope: SettingsScope;
  source: FeatureSource;
  /** 仅 Web / 桌面端生效。 */
  webOnly?: boolean;
  /** 对共享 AI 模型的依赖：`required` 未配置时无法工作；`optional` 只影响部分能力。 */
  model?: "required" | "optional";
  /** 需先启用的上级功能。 */
  requires?: FeatureId;
}

export interface FeatureGroupMeta {
  id: FeatureGroupId;
  title: string;
  tab: SettingsTabId;
}

export const FEATURE_GROUPS: readonly FeatureGroupMeta[] = [
  { id: "display", title: "对话显示", tab: "conversation" },
  { id: "composer", title: "输入框工具", tab: "conversation" },
  { id: "files", title: "文件预览", tab: "conversation" },
  { id: "sessions", title: "会话", tab: "sessions" },
  { id: "workbench", title: "工作台", tab: "workbench" },
  { id: "bots", title: "机器人", tab: "bots" },
];

export const FEATURES: readonly FeatureMeta[] = [
  {
    id: "compact",
    group: "display",
    tab: "conversation",
    title: "紧凑活动",
    description: "按轮折叠推理与工具调用，关闭后使用 Paseo 原生显示。",
    scope: "host",
    source: { doc: "toolkit", key: "compactEnabled" },
  },
  {
    id: "sticky",
    group: "display",
    tab: "conversation",
    title: "吸顶提问",
    description: "长会话中把当前回答对应的提问固定在顶部；同时控制机器人输入框的图钉。",
    scope: "host",
    source: { doc: "toolkit", key: "stickyEnabled" },
    webOnly: true,
  },
  {
    id: "readonly",
    group: "display",
    tab: "conversation",
    title: "只读消息保护",
    description: "隐藏已发送消息的撤回与编辑操作，防止误触破坏会话历史。",
    scope: "host",
    source: { doc: "toolkit", key: "readonlyMessagesEnabled" },
    webOnly: true,
  },
  {
    id: "runningBorder",
    group: "display",
    tab: "conversation",
    title: "运行中边框",
    description: "任务运行时输入框显示流动彩色边框。",
    scope: "host",
    source: { doc: "toolkit", key: "runningBorderEnabled" },
    webOnly: true,
  },
  {
    id: "hostSeal",
    group: "display",
    tab: "conversation",
    title: "主机印章",
    description: "会话区左上角浮动显示当前主机名，与吸顶提问重叠时位于其下方。",
    scope: "host",
    source: { doc: "toolkit", key: "hostSealEnabled" },
    webOnly: true,
  },
  {
    id: "enhance",
    group: "composer",
    tab: "conversation",
    title: "提示词增强",
    description: "输入框按钮与 /enhance 命令，结合项目上下文改写草稿并支持还原。",
    scope: "host",
    source: { doc: "toolkit", key: "enhanceEnabled" },
    model: "required",
  },
  {
    id: "composerPrediction",
    group: "composer",
    tab: "conversation",
    title: "输入框预测",
    description:
      "一轮结束后根据当前会话上下文预测你的下一条消息，在输入框显示提示；按 Tab 接受为可编辑草稿（不发送）。",
    scope: "host",
    source: { doc: "toolkit", key: "composerPredictionEnabled" },
    webOnly: true,
    model: "required",
  },
  {
    id: "quickQuestions",
    group: "composer",
    tab: "conversation",
    title: "快捷提问",
    description: "输入框话术浮层、工作区提问维护与历史总结推荐。",
    scope: "host",
    source: { doc: "toolkit", key: "quickQuestionsEnabled" },
    model: "optional",
  },
  {
    id: "archiveNew",
    group: "composer",
    tab: "conversation",
    title: "归档新建",
    description: "输入框旁一键提交 /clear 归档当前会话，并在后台生成标题。",
    scope: "host",
    source: { doc: "toolkit", key: "archiveNewEnabled" },
    webOnly: true,
  },
  {
    id: "branchFromReply",
    group: "composer",
    tab: "conversation",
    title: "Fork对话（过渡）",
    description:
      "会话结束后，在每条 AI 回复的原生「分叉消息」旁加入「Fork对话」，可分叉到新标签页或新工作区，只继承到该回复为止并平铺显示。过渡功能，Paseo 提供回复操作接口后将移除。",
    scope: "host",
    source: { doc: "toolkit", key: "branchFromReplyEnabled" },
    webOnly: true,
  },
  {
    id: "dshPlanModeDefaultOff",
    group: "composer",
    tab: "conversation",
    title: "DSH 计划模式默认关闭",
    description: "新建 DSH 草稿时自动把上一次记住的 Plan mode 关掉；手动打开仍然有效。",
    scope: "host",
    source: { doc: "toolkit", key: "dshPlanModeDefaultOffEnabled" },
  },
  {
    id: "markdownFind",
    group: "files",
    tab: "conversation",
    title: "Markdown 查找预览",
    description: "在文件面板中提供可页内查找的 Markdown 预览方式。",
    scope: "host",
    source: { doc: "toolkit", key: "markdownFindEnabled" },
  },
  {
    id: "sessionTitle",
    group: "sessions",
    tab: "sessions",
    title: "会话智能命名",
    description: "在新会话的前几轮自动提炼业务标题；人工重命名后停止覆盖。",
    scope: "host",
    source: { doc: "sessionTitle" },
    model: "required",
  },
  {
    id: "sessionList",
    group: "sessions",
    tab: "sessions",
    title: "会话列表面板",
    description: "Explorer 中的会话列表与命令中心入口，含重命名与永久删除。",
    scope: "host",
    source: { doc: "toolkit", key: "sessionListEnabled" },
  },
  {
    id: "workbench",
    group: "workbench",
    tab: "workbench",
    title: "工作台",
    description: "跨 Host 侧栏导航、项目分组与主题。",
    scope: "host",
    source: { doc: "projectTree" },
  },
  {
    id: "sidebar",
    group: "workbench",
    tab: "workbench",
    title: "新版侧栏",
    description: "全部项目优先的四维导航与实时 Agent 状态。",
    scope: "device",
    source: { doc: "device", key: "sidebar" },
    requires: "workbench",
  },
  {
    id: "hoverCard",
    group: "workbench",
    tab: "workbench",
    title: "悬停摘要卡片",
    description: "鼠标停留在侧栏工作区或会话上时显示详情。",
    scope: "device",
    source: { doc: "device", key: "hoverCard" },
    requires: "sidebar",
    webOnly: true,
  },
  {
    id: "activitySync",
    group: "workbench",
    tab: "workbench",
    title: "切换活动页签时同步右侧工作区",
    description: "点击项目、机器人等活动页签时恢复它上次的右侧内容，右侧切换时左侧也跟随。",
    scope: "device",
    source: { doc: "device", key: "activitySync" },
    requires: "sidebar",
    webOnly: true,
  },
  {
    id: "explorerRail",
    group: "workbench",
    tab: "workbench",
    title: "右侧活动栏",
    description:
      "把右侧面板顶部的「文件 / 更改 / 会话」页签改为最右侧的竖向图标栏，并接入 GitFlux；用右上角的显示 / 隐藏按钮收起时图标栏一并隐藏，不占宽度。",
    scope: "host",
    source: { doc: "toolkit", key: "explorerRailEnabled" },
    webOnly: true,
  },
  {
    id: "bots",
    group: "bots",
    tab: "bots",
    title: "机器人",
    description: "机器人对话、记忆、例程、团队、技能与工具。",
    scope: "host",
    source: { doc: "toolkit", key: "botsEnabled" },
  },
];

export function featureMeta(id: FeatureId): FeatureMeta {
  return FEATURES.find((meta) => meta.id === id)!;
}

export type SettingsDocId = "toolkit" | "projectTree" | "sessionTitle";

/** 设置页读取到的各配置来源快照；`null` 表示仍在加载或读取失败。 */
export interface FeatureSnapshot {
  toolkit: ToolkitSettings | null;
  projectTree: { enabled: boolean } | null;
  sessionTitle: { enabled: boolean } | null;
  device: { sidebar: boolean; hoverCard: boolean; activitySync: boolean };
  /** 共享模型 Host 默认值是否已配置；`null` 表示未知。 */
  modelConfigured: boolean | null | "error";
  platform: "ios" | "android" | "web";
  failed: Record<SettingsDocId, boolean>;
}

export type FeatureStatus =
  | "enabled"
  | "disabled"
  | "needsSetup"
  | "unsupported"
  | "blocked"
  | "error"
  | "loading";

function sourceDoc(source: FeatureSource): SettingsDocId | null {
  return source.doc === "device" ? null : source.doc;
}

function unsupported(meta: FeatureMeta, platform: FeatureSnapshot["platform"]) {
  return !!meta.webOnly && platform !== "web";
}

/** 读取功能开关的当前值；来源未就绪时返回 `null`。 */
export function featureValue(meta: FeatureMeta, snapshot: FeatureSnapshot): boolean | null {
  const source = meta.source;
  switch (source.doc) {
    case "toolkit":
      return snapshot.toolkit ? snapshot.toolkit[source.key] : null;
    case "projectTree":
      return snapshot.projectTree ? snapshot.projectTree.enabled : null;
    case "sessionTitle":
      return snapshot.sessionTitle ? snapshot.sessionTitle.enabled : null;
    case "device":
      return snapshot.device[source.key];
  }
}

/** 沿 `requires` 链找到第一个未启用的上级功能。 */
export function blockingFeature(meta: FeatureMeta, snapshot: FeatureSnapshot): FeatureMeta | null {
  let current = meta.requires ? featureMeta(meta.requires) : null;
  while (current) {
    if (featureValue(current, snapshot) !== true) return current;
    current = current.requires ? featureMeta(current.requires) : null;
  }
  return null;
}

/**
 * 功能的综合状态，优先级：读取失败 > 加载中 > 平台不支持 > 上级未启用 > 已停用 > 需要配置 > 已启用。
 */
export function featureStatus(meta: FeatureMeta, snapshot: FeatureSnapshot): FeatureStatus {
  const doc = sourceDoc(meta.source);
  if (doc && snapshot.failed[doc]) return "error";
  const value = featureValue(meta, snapshot);
  if (value === null) return "loading";
  if (unsupported(meta, snapshot.platform)) return "unsupported";
  if (blockingFeature(meta, snapshot)) return "blocked";
  if (!value) return "disabled";
  if (meta.model === "required") {
    if (snapshot.modelConfigured === "error") return "error";
    if (snapshot.modelConfigured === null) return "loading";
    if (!snapshot.modelConfigured) return "needsSetup";
  }
  return "enabled";
}

/** 概览与详情共用同一套取值、平台限制、依赖和写入路由。模型状态不阻止用户关闭开关。 */
export function bindSwitches(
  snapshot: FeatureSnapshot,
  busy: Record<SettingsDocId, boolean>,
  toggle: (meta: FeatureMeta, next: boolean) => void,
) {
  return (id: FeatureId) => {
    const meta = featureMeta(id);
    const doc = sourceDoc(meta.source);
    const value = featureValue(meta, snapshot);
    const unavailable = unsupported(meta, snapshot.platform);
    return {
      ...(meta.webOnly
        ? {
            hint: unavailable ? tr("不支持此平台") : tr(meta.description) + tr("（仅 Web / 桌面）"),
          }
        : {}),
      value: value === true,
      disabled:
        value === null ||
        unavailable ||
        !!blockingFeature(meta, snapshot) ||
        !!(doc && (busy[doc] || snapshot.failed[doc])),
      onValueChange: (next: boolean) => toggle(meta, next),
    };
  };
}
export type SwitchProps = ReturnType<typeof bindSwitches>;

export function needsAttention(status: FeatureStatus): boolean {
  return status === "needsSetup" || status === "error";
}

export interface TabSummary {
  enabled: number;
  total: number;
  attention: "warning" | "error" | null;
}

/** 导航指示：分页内已启用数 / 总数，以及是否存在需要处理的状态。 */
export function tabSummary(tab: SettingsTabId, snapshot: FeatureSnapshot): TabSummary | null {
  const features = FEATURES.filter((meta) => meta.tab === tab);
  if (tab === "models") {
    if (snapshot.modelConfigured === "error") return { enabled: 0, total: 0, attention: "error" };
    const dependents = FEATURES.filter(
      (meta) => meta.model === "required" && featureValue(meta, snapshot) === true,
    );
    return dependents.length > 0 && snapshot.modelConfigured === false
      ? { enabled: 0, total: 0, attention: "warning" }
      : null;
  }
  if (features.length === 0) return null;
  let enabled = 0;
  let attention: TabSummary["attention"] = null;
  for (const meta of features) {
    const status = featureStatus(meta, snapshot);
    if (status === "enabled" || status === "needsSetup") enabled += 1;
    if (status === "error") attention = "error";
    else if (status === "needsSetup" && attention !== "error") attention = "warning";
  }
  return { enabled, total: features.length, attention };
}

/** 依赖共享模型的功能（模型页「被以下功能使用」）。 */
export function modelConsumers(): readonly FeatureMeta[] {
  return FEATURES.filter((meta) => meta.model);
}

/** 功能在其分页中对应的分区锚点，用于从概览跳转后滚动定位。 */
export function featureSection(meta: FeatureMeta): string {
  switch (meta.id) {
    case "sessionTitle":
    case "sessionList":
    case "workbench":
    case "bots":
      return meta.id;
    case "sidebar":
    case "hoverCard":
    case "activitySync":
      return "device-sidebar";
    case "explorerRail":
      return "explorer-rail";
    default:
      return meta.group;
  }
}
