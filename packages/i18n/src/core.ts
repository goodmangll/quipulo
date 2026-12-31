/**
 * i18n foundation — zero React / zero DOM / zero Node / zero Intl references.
 *
 * Both kernel.js (goja) and core / siyuan-client enter through this module; date
 * formatting and plurals live separately in `format.ts` / `index.ts` to keep
 * browser APIs out of the kernel bundle.
 */

import enUS from "./locales/en_US.json";
import zhCN from "./locales/zh_CN.json";

export type Locale = "zh_CN" | "en_US";
export type MessageParams = Record<string, string | number>;

/** Internal metadata is excluded from the t() key space */
export type MessageKey = Exclude<keyof typeof zhCN, "__catalog" | "__locale">;

export type Catalog = Record<string, string>;

export const CATALOG_MARK = "quipulo-i18n";
export const LOCALE_TAGS: Record<Locale, string> = {
    zh_CN: "zh-CN",
    en_US: "en-US",
};

export const CATALOGS: Record<Locale, Catalog> = {
    zh_CN: zhCN,
    en_US: enUS,
};

/** SiYuan/browser language code → our two locales. Anything other than Simplified Chinese (including zh-TW) falls back to English. */
export function normalizeLocale(raw: string | null | undefined): Locale {
    const v = String(raw ?? "").trim().toLowerCase().replace(/_/g, "-");
    if (v === "zh" || v === "zh-cn" || v.startsWith("zh-hans")) {
        return "zh_CN";
    }
    return "en_US";
}

export interface CoreI18n {
    locale: Locale;
    tag: string;
    t: (key: MessageKey, params?: MessageParams) => string;
}

export function isCatalog(v: unknown): v is Catalog {
    if (v == null || typeof v !== "object" || Array.isArray(v)) {
        return false;
    }
    const o = v as Record<string, unknown>;
    return o.__catalog === CATALOG_MARK && (o.__locale === "zh_CN" || o.__locale === "en_US");
}

function interpolate(template: string, params?: MessageParams): string {
    if (!params) {
        return template;
    }
    return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
        // eslint-disable-next-line e18e/prefer-object-has-own -- keep ES2020/goja-safe hasOwnProperty check
        return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole;
    });
}

export interface CreateCoreI18nOptions {
    /** Locale catalog injected by the host (SiYuan this.i18n); only adopted when it carries the full marker */
    messages?: Record<string, unknown> | null;
    /** For tests / fallback: force-override the full catalog for the current locale */
    catalog?: Catalog;
}

export function createCoreI18n(locale: Locale, opts: CreateCoreI18nOptions = {}): CoreI18n {
    const bundled: Catalog = CATALOGS[locale];
    const other: Catalog = CATALOGS[locale === "zh_CN" ? "en_US" : "zh_CN"];
    const active: Catalog = opts.catalog
        ?? (isCatalog(opts.messages) && opts.messages.__locale === locale
            ? opts.messages
            : bundled);
    const chain: Catalog[] = active === bundled ? [active, other] : [active, bundled, other];

    return {
        locale,
        tag: LOCALE_TAGS[locale],
        t(key, params) {
            const k = String(key);
            let raw: string | undefined;
            for (const c of chain) {
                if (typeof c[k] === "string" && c[k]) {
                    raw = c[k];
                    break;
                }
            }
            return interpolate(raw ?? k, params);
        },
    };
}
