import { createI18n } from "./format";

export * from "./core";
export * from "./format";

/** Default locale objects for UI/tests; production mount points must explicitly inject I18nProvider. */
export const zhI18n = createI18n("zh_CN");
export const enI18n = createI18n("en_US");
