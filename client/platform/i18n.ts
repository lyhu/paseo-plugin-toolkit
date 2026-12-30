import { useSyncExternalStore } from "react";
import {
  messages,
  renderMessage,
  resolveLocale,
  t,
  translate,
  type LocalePreference,
  type LocalizedMessage,
  type SupportedLocale,
  type TranslationKey,
  type TranslationParams,
  type TranslationValues,
} from "../../shared/core/i18n";

/**
 * 运行时唯一语言状态源。由顶层 feature controller 根据宿主设置写入，
 * 使一次性注册的贡献点（pills、commands、设置页、Bots 视图与卡片等）统一响应语言切换。
 */
let preference: LocalePreference = "zh-CN";
let locale: SupportedLocale = "zh-CN";
const listeners = new Set<() => void>();

export function setLocalePreference(next: LocalePreference): void {
  const resolved = resolveLocale(next);
  if (next === preference && resolved === locale) return;
  preference = next;
  locale = resolved;
  for (const listener of listeners) listener();
}

export function currentLocale(): SupportedLocale {
  return locale;
}

function isTranslationKey(source: string): source is TranslationKey {
  return Object.prototype.hasOwnProperty.call(messages["zh-CN"], source);
}

/** 使用当前语言翻译结构化 key、RPC 本地化消息或中英字面量。 */
export function tr(source: TranslationKey, values?: TranslationParams): string;
export function tr(source: string | LocalizedMessage, values?: TranslationValues): string;
export function tr(source: string | LocalizedMessage, values?: TranslationValues): string {
  if (typeof source !== "string") return renderMessage(locale, source);
  if (isTranslationKey(source)) return t(locale, source, values);
  return translate(locale, source, values);
}

/** 订阅当前语言变化；subscribe 回调稳定，避免无谓的取消订阅与重订阅。 */
export function useLocale(): SupportedLocale {
  return useSyncExternalStore(subscribeLocale, currentLocale, currentLocale);
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
