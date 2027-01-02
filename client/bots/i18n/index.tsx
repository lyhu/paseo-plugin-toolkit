import { createContext, useContext, useMemo, type ReactNode } from "react";
import { defineTranslations } from "@getpaseo/plugin/client";
import { useLocale } from "../../platform/i18n";
import type { Translate, TranslateValues } from "../../../shared/bots/translate";
import { common } from "./zh/common";
import { shell } from "./zh/shell";
import { menus } from "./zh/menus";
import { botPanel } from "./zh/bot-panel";
import { chat } from "./zh/chat";
import { library } from "./zh/library";
import { teams } from "./zh/teams";
import { controlPlane } from "./zh/control-plane";

export type { Translate, TranslateValues } from "../../../shared/bots/translate";
// formatRelativeTime 需要从 "./format" 直接引入：format 依赖本模块的 translate，
// 在这里再导出会形成模块级循环引用。

export const zhModules = { common, shell, menus, botPanel, chat, library, teams, controlPlane };

let mergedZhResources: Record<string, string> | null = null;

/** 按需合并中文词典，避免英文环境或未打开 Bots 时在模块加载阶段分配全量映射表。 */
function getZhResources(): Record<string, string> {
  if (!mergedZhResources) {
    mergedZhResources = {
      ...common,
      ...shell,
      ...menus,
      ...botPanel,
      ...chat,
      ...library,
      ...teams,
      ...controlPlane,
    };
  }
  return mergedZhResources;
}

export const zhResources: Record<string, string> = new Proxy({} as Record<string, string>, {
  get(_target, prop) {
    return typeof prop === "string" ? getZhResources()[prop] : undefined;
  },
  has(_target, prop) {
    return typeof prop === "string" && prop in getZhResources();
  },
  ownKeys() {
    return Reflect.ownKeys(getZhResources());
  },
  getOwnPropertyDescriptor(_target, prop) {
    return typeof prop === "string"
      ? Object.getOwnPropertyDescriptor(getZhResources(), prop)
      : undefined;
  },
});

const enMessages = {
  screens: {
    bots: "Bots",
    chat: "Chat",
    botSettings: "Bot settings",
    skills: "Skills & Tools",
    teamMap: "Team map",
    routines: "Routines",
  },
  sidebar: { bots: "Bots" },
  command: { openBots: "Open Bots", newBot: "New bot" },
};

const zhMessages = {
  screens: {
    bots: "Bots",
    chat: "聊天",
    botSettings: "Bot 设置",
    skills: "技能与工具",
    teamMap: "团队地图",
    routines: "例程",
  },
  sidebar: { bots: "Bots" },
  command: { openBots: "打开 Bots", newBot: "新建 Bot" },
};

export const MESSAGES = defineTranslations({
  resources: { en: enMessages, "zh-CN": zhMessages, zh: zhMessages },
});

// 替换 {{name}} / {{- name}} 占位符；缺值时保留原样。
export function interpolate(source: string, values?: TranslateValues): string {
  return source.replace(/\{\{\s*-?\s*([^},\s]+)[^}]*\}\}/g, (match, name: string) => {
    const value = values?.[name];
    return value === undefined ? match : String(value);
  });
}

export function translate(locale: string, source: string, values?: TranslateValues): string {
  const resolved = locale.toLowerCase().startsWith("zh") ? (zhResources[source] ?? source) : source;
  return interpolate(resolved, values);
}

interface I18nContextValue {
  locale: string;
  t: Translate;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nValueProvider({ locale, children }: { locale: string; children: ReactNode }) {
  const value = useMemo<I18nContextValue>(
    () => ({ locale, t: (source, values) => translate(locale, source, values) }),
    [locale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

// 统一订阅主插件语言状态，确保在「Toolkit 设置 → 语言」切换时 Bots 页面与时间线卡片实时响应。
export function I18nProvider({ children }: { children: ReactNode }) {
  const locale = useLocale();
  return <I18nValueProvider locale={locale}>{children}</I18nValueProvider>;
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (context) return context;
  return { locale: "en", t: (source, values) => interpolate(source, values) };
}

export function useT(): Translate {
  return useI18n().t;
}
