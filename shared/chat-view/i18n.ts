// 向后兼容导出：共享国际化核心已收敛至 shared/i18n-core.ts。
export {
  LocalizedError,
  decodeLocalizedMessage,
  localeSchema,
  localized,
  localizedMessageSchema,
  messages,
  renderMessage,
  resolveLocale,
  t,
  type LocalePreference,
  type LocalizedMessage,
  type SupportedLocale,
  type TranslationKey,
  type TranslationParams,
} from "../i18n-core";
