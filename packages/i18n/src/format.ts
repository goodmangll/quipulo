/**
 * Locale formatting helpers for the UI layer: plurals + predictable date text.
 *
 * Date tables are hard-coded (no Intl.DateTimeFormat) so every runtime produces
 * identical output; Chinese keeps existing copy, English uses fixed month/weekday names.
 */

import type { CoreI18n, Locale, MessageParams } from "./core";
import { createCoreI18n } from "./core";

export interface I18n extends CoreI18n {
    /** Plural: look up `${base}.one` / `${base}.other` first, falling back to the base copy when missing */
    tp: (base: string, count: number, params?: MessageParams) => string;
}

export interface CreateI18nOptions {
    messages?: Record<string, unknown> | null;
    catalog?: Record<string, string>;
}

function pluralForm(locale: Locale, count: number): "one" | "other" {
    try {
        // Only accessed at call time: goja does not load this entry (the kernel uses core.ts)
        if (typeof Intl !== "undefined" && typeof Intl.PluralRules === "function") {
            return new Intl.PluralRules(locale === "zh_CN" ? "zh-CN" : "en-US").select(count) === "one"
                ? "one"
                : "other";
        }
    } catch {
        // Fall back to other in runtimes without Intl
    }
    return "other";
}

export function createI18n(locale: Locale, opts: CreateI18nOptions = {}): I18n {
    const core = createCoreI18n(locale, opts);
    return {
        ...core,
        tp(base, count, params) {
            const form = pluralForm(locale, count);
            const suffixKey = `${base}.${form}` as Parameters<CoreI18n["t"]>[0];
            const otherKey = `${base}.other` as Parameters<CoreI18n["t"]>[0];
            const merged = { ...params, count };
            // English entries missing .one fall back to .other (Chinese usually only has .other)
            const active = core.t(suffixKey, merged);
            if (active !== suffixKey) {
                return active;
            }
            return core.t(otherKey, merged);
        },
    };
}

const EN_MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EN_MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const EN_WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const EN_WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ZH_WEEKDAYS_SHORT = ["日", "一", "二", "三", "四", "五", "六"];

function parts(day: string): { y: number; m: number; d: number; js: Date } {
    const y = Number(day.slice(0, 4));
    const m = Number(day.slice(4, 6));
    const d = Number(day.slice(6, 8));
    return { y, m, d, js: new Date(y, m - 1, d) };
}

export function formatMonthDay(day: string, locale: Locale): string {
    const { m, d } = parts(day);
    return locale === "zh_CN" ? `${m}月${d}日` : `${EN_MONTHS_SHORT[m - 1] ?? ""} ${d}`;
}

export function formatMonthDayYear(day: string, locale: Locale): string {
    const { y, m, d } = parts(day);
    return locale === "zh_CN" ? `${y}年${m}月${d}日` : `${EN_MONTHS_SHORT[m - 1] ?? ""} ${d}, ${y}`;
}

export function formatMonthYear(anchor: string, locale: Locale): string {
    const { y, m } = parts(anchor);
    return locale === "zh_CN" ? `${y} 年 ${m} 月` : `${EN_MONTHS_LONG[m - 1] ?? ""} ${y}`;
}

export function formatWeekdayShort(day: string, locale: Locale): string {
    const { js } = parts(day);
    const idx = js.getDay();
    return locale === "zh_CN" ? `周${ZH_WEEKDAYS_SHORT[idx]}` : (EN_WEEKDAYS_SHORT[idx] ?? "");
}

/** Full day heading: Chinese localized form (CJK year/month/day markers plus short weekday); English `Saturday, October 10, 2026` */
export function formatDayHeading(day: string, locale: Locale): string {
    const { y, m, d, js } = parts(day);
    if (locale === "zh_CN") {
        return `${y} 年 ${m} 月 ${d} 日 · 周${ZH_WEEKDAYS_SHORT[js.getDay()]}`;
    }
    return `${EN_WEEKDAYS_LONG[js.getDay()]}, ${EN_MONTHS_LONG[m - 1] ?? ""} ${d}, ${y}`;
}

/** Weekday headers (week start 0=Sunday / 1=Monday) */
export function weekdayHeadersByLocale(weekStart: 0 | 1, locale: Locale): readonly string[] {
    if (locale === "zh_CN") {
        return weekStart === 0
            ? ["日", "一", "二", "三", "四", "五", "六"]
            : ["一", "二", "三", "四", "五", "六", "日"];
    }
    const base = weekStart === 0 ? EN_WEEKDAYS_SHORT : [...EN_WEEKDAYS_SHORT.slice(1), EN_WEEKDAYS_SHORT[0]];
    return base;
}

/** Week range heading: Chinese keeps the original format; English `Oct 5 – 11, 2026` (includes context across months/years) */
export function formatWeekRange(days: string[], locale: Locale): string {
    if (days.length === 0) {
        return "";
    }
    const a = days[0];
    const b = days[days.length - 1];
    const pa = parts(a);
    const pb = parts(b);
    if (locale === "zh_CN") {
        if (pa.m === pb.m && pa.y === pb.y) {
            return `${pa.y} 年 ${pa.m} 月 ${pa.d} – ${pb.d} 日`;
        }
        return `${pa.y} 年 ${pa.m} 月 ${pa.d} 日 – ${pb.m} 月 ${pb.d} 日`;
    }
    const aShort = `${EN_MONTHS_SHORT[pa.m - 1] ?? ""} ${pa.d}`;
    const bShort = `${EN_MONTHS_SHORT[pb.m - 1] ?? ""} ${pb.d}`;
    if (pa.y !== pb.y) {
        return `${aShort}, ${pa.y} – ${bShort}, ${pb.y}`;
    }
    if (pa.m !== pb.m) {
        return `${aShort} – ${bShort}, ${pb.y}`;
    }
    return `${aShort} – ${pb.d}, ${pb.y}`;
}
