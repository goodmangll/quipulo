/**
 * Plugin host locale resolution: SiYuan loads the current language's i18n catalog
 * into `this.i18n`, while `window.siyuan.config.lang` gives the language code.
 * Either one being available follows SiYuan's language.
 */
import type { I18n, Locale } from "@quipulo/i18n";
import { createI18n, isCatalog, normalizeLocale } from "@quipulo/i18n";

/** Read SiYuan UI language (injectable in tests, no window dependency) */
export function readSiyuanLang(): string | undefined {
    try {
        const w = window as unknown as { siyuan?: { config?: { lang?: string } } };
        return w.siyuan?.config?.lang;
    } catch {
        return undefined;
    }
}

/**
 * Resolve the current I18n:
 * - Prefer `hostMessages` when it has the catalog marker and a recognizable `__locale` (the real SiYuan `this.i18n`);
 * - Otherwise normalize `rawLang` and use the bundled catalog for that locale (SiYuan's fallback for unknown languages);
 * - `zh-CN`/`zh_CN`/`zh-Hans` → zh_CN, everything else (including zh-TW, ja) → en_US;
 * - Empty/unknown values fall back to en_US (matching plugin.json's default).
 */
export function resolveI18n(
    hostMessages: Record<string, unknown> | null | undefined,
    rawLang: string | undefined = readSiyuanLang(),
): I18n {
    const hostLocale = isCatalog(hostMessages) && typeof hostMessages.__locale === "string"
        ? normalizeLocale(hostMessages.__locale)
        : undefined;
    const locale: Locale = hostLocale ?? normalizeLocale(rawLang);
    return createI18n(locale, { messages: hostMessages });
}
