/**
 * Recurrence rules: a subset of RFC 5545 RRULE, **all packed into one attribute**
 * `custom-quipulo-repeat`.
 *
 *   FREQ=DAILY
 *   FREQ=WEEKLY;BYDAY=FR
 *   FREQ=WEEKLY;INTERVAL=2;BYDAY=FR
 *   FREQ=MONTHLY;BYMONTHDAY=25
 *   FREQ=MONTHLY;BYMONTHDAY=-1          ← last day of each month
 *   FREQ=YEARLY;BYMONTH=9;BYMONTHDAY=25
 *   FREQ=DAILY;UNTIL=20261231
 *   FREQ=DAILY;COUNT=5
 *   FREQ=DAILY;EXDATE=20261001,20261002
 *
 * COUNT means "remaining occurrences"; the generator decrements and writes it back on each
 * recurrence. This module only enforces "no more occurrences once remaining is 0".
 *
 * Not supported: LUNAR, rare parts like BYWEEKNO / BYYEARDAY / BYSETPOS, and holidays
 * (which need a holiday data source).
 */

import type { Locale } from "@quipulo/i18n/core";
import { toDateStr } from "./date";

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

export interface RepeatRule {
    freq: Freq;
    interval: number;
    byDay?: string[];
    byMonth?: number[];
    byMonthDay?: number[];
    until?: string;
    count?: number;
    exDate?: string[];
}

const FREQS: Freq[] = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
const WEEK = 7 * 24 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
/** Recurrence search upper bound: 8 years. Enough; nobody looks further out. */
const MAX_SCAN_DAYS = 366 * 8;

/** Index 0 = Monday, matching RRULE BYDAY order */
const BYDAY_ORDER = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

/** Date -> BYDAY code */
export function dayCode(d: Date): string {
    return BYDAY_ORDER[(d.getDay() + 6) % 7];
}

function daysInMonth(year: number, month1: number): number {
    return new Date(year, month1, 0).getDate();
}

/** Week start with Monday as day 0 */
function weekStart(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

function diffDays(a: Date, b: Date): number {
    const x = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
    const y = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
    return Math.round((y - x) / DAY);
}

function monthIndex(d: Date): number {
    return d.getFullYear() * 12 + d.getMonth();
}

// ── Parsing / serialization ──────────────────────────────────────────────────

export function parseRule(input: string | null | undefined): RepeatRule | null {
    if (typeof input !== "string") {
        return null;
    }
    const s = input.trim();
    if (!s) {
        return null;
    }
    const parts = s.split(";").filter(Boolean);
    const map = new Map<string, string>();
    for (const p of parts) {
        const i = p.indexOf("=");
        if (i <= 0) {
            return null;
        }
        map.set(p.slice(0, i).toUpperCase(), p.slice(i + 1));
    }

    const freqRaw = (map.get("FREQ") ?? "").toUpperCase() as Freq;
    if (!FREQS.includes(freqRaw)) {
        return null;
    }

    const rule: RepeatRule = { freq: freqRaw, interval: 1 };

    if (map.has("INTERVAL")) {
        const n = Number(map.get("INTERVAL"));
        if (!Number.isInteger(n) || n < 1) {
            return null;
        }
        rule.interval = n;
    }
    if (map.has("BYDAY")) {
        const days = map.get("BYDAY")!.split(",").map(x => x.trim().toUpperCase());
        if (days.some(d => !(BYDAY_ORDER as readonly string[]).includes(d))) {
            return null;
        }
        rule.byDay = days;
    }
    if (map.has("BYMONTH")) {
        const ms = map.get("BYMONTH")!.split(",").map(Number);
        if (ms.some(m => !Number.isInteger(m) || m < 1 || m > 12)) {
            return null;
        }
        rule.byMonth = ms;
    }
    if (map.has("BYMONTHDAY")) {
        const ds = map.get("BYMONTHDAY")!.split(",").map(Number);
        if (ds.some(d => !Number.isInteger(d) || d === 0 || d < -31 || d > 31)) {
            return null;
        }
        rule.byMonthDay = ds;
    }
    if (map.has("UNTIL")) {
        const u = map.get("UNTIL")!.trim();
        if (!/^\d{8}$/.test(u)) {
            return null;
        }
        rule.until = u;
    }
    if (map.has("COUNT")) {
        const c = Number(map.get("COUNT"));
        if (!Number.isInteger(c) || c < 0) {
            return null;
        }
        rule.count = c;
    }
    if (map.has("EXDATE")) {
        const xs = map.get("EXDATE")!.split(",").map(x => x.trim()).filter(Boolean);
        if (xs.some(x => !/^\d{8}$/.test(x))) {
            return null;
        }
        rule.exDate = xs;
    }

    return rule;
}

export function formatRule(rule: RepeatRule): string {
    const out: string[] = [`FREQ=${rule.freq}`];
    if (rule.interval !== 1) {
        out.push(`INTERVAL=${rule.interval}`);
    }
    if (rule.byDay?.length) {
        out.push(`BYDAY=${rule.byDay.join(",")}`);
    }
    if (rule.byMonth?.length) {
        out.push(`BYMONTH=${rule.byMonth.join(",")}`);
    }
    if (rule.byMonthDay?.length) {
        out.push(`BYMONTHDAY=${rule.byMonthDay.join(",")}`);
    }
    if (rule.until) {
        out.push(`UNTIL=${rule.until}`);
    }
    if (rule.count !== undefined) {
        out.push(`COUNT=${rule.count}`);
    }
    if (rule.exDate?.length) {
        out.push(`EXDATE=${rule.exDate.join(",")}`);
    }
    return out.join(";");
}

// ── Presets ──────────────────────────────────────────────────────────────────

export type PresetId
    = | "daily" | "weekly" | "monthly" | "yearly"
        | "workday" | "weekend" | "biweekly" | "monthEnd";

export type PresetLabelKey
    = | "repeat.preset.daily" | "repeat.preset.weekly" | "repeat.preset.monthly"
        | "repeat.preset.yearly" | "repeat.preset.workday" | "repeat.preset.weekend"
        | "repeat.preset.biweekly" | "repeat.preset.monthEnd";

export const PRESETS: { id: PresetId; label: string; labelKey: PresetLabelKey }[] = [
    { id: "daily", label: "每天", labelKey: "repeat.preset.daily" },
    { id: "weekly", label: "每周", labelKey: "repeat.preset.weekly" },
    { id: "monthly", label: "每月", labelKey: "repeat.preset.monthly" },
    { id: "yearly", label: "每年", labelKey: "repeat.preset.yearly" },
    { id: "workday", label: "工作日", labelKey: "repeat.preset.workday" },
    { id: "weekend", label: "周末", labelKey: "repeat.preset.weekend" },
    { id: "biweekly", label: "隔周", labelKey: "repeat.preset.biweekly" },
    { id: "monthEnd", label: "每月最后一天", labelKey: "repeat.preset.monthEnd" },
];

/** Canonical parse words (decoupled from display labels; Chinese is the stable round-trip output) */
const WORD_ZH: Record<PresetId, string> = {
    daily: "每天", weekly: "每周", monthly: "每月", yearly: "每年",
    workday: "工作日", weekend: "周末", biweekly: "隔周", monthEnd: "每月最后一天",
};

/** Canonical English parse words (used for output) */
const WORD_EN: Record<PresetId, string> = {
    daily: "daily", weekly: "weekly", monthly: "monthly", yearly: "yearly",
    workday: "weekdays", weekend: "weekends", biweekly: "biweekly", monthEnd: "month-end",
};

/** Extra synonyms (both Chinese and English; English matches lowercase) */
const EXTRA_WORDS: { word: string; preset: PresetId }[] = [
    { word: "每日", preset: "daily" },
    { word: "每星期", preset: "weekly" },
    { word: "everyday", preset: "daily" },
    { word: "every-day", preset: "daily" },
    { word: "weekday", preset: "workday" },
    { word: "workday", preset: "workday" },
    { word: "workdays", preset: "workday" },
    { word: "weekend", preset: "weekend" },
    { word: "fortnightly", preset: "biweekly" },
    { word: "month-end", preset: "monthEnd" },
    { word: "monthend", preset: "monthEnd" },
    { word: "monthly-last-day", preset: "monthEnd" },
];

/**
 * Repeat words in quick-capture syntax ⇄ presets — **the only word table**.
 *
 * Words derive directly from `PRESETS` (whatever the panel can select can be typed in quick
 * capture), plus two Chinese synonyms (the alternate Chinese daily and weekly words).
 * "Word -> rule" always goes through `fromPreset`, so quick capture and the panel are
 * **guaranteed to write the same string** for the same word (e.g. the Chinese weekly word
 * and the panel both produce `FREQ=WEEKLY;BYDAY=FR`).
 */
export const REPEAT_WORDS: { word: string; preset: PresetId }[] = [
    ...PRESETS.map(p => ({ word: WORD_ZH[p.id], preset: p.id })),
    ...Object.values(WORD_EN).map((word, i) => ({ word, preset: Object.keys(WORD_EN)[i] as PresetId })),
    ...EXTRA_WORDS,
];

function wordOfPreset(id: PresetId, locale: Locale = "zh_CN"): string | null {
    return (locale === "en_US" ? WORD_EN : WORD_ZH)[id] ?? null;
}

/** Quick-capture repeat word -> RRULE string. Unrecognized words return null (callers keep them in the title). English is case-insensitive. */
export function ruleFromWord(word: string, anchor: Date): string | null {
    const raw = (word ?? "").trim();
    const lower = raw.toLowerCase();
    const hit = REPEAT_WORDS.find(w => w.word === raw || w.word.toLowerCase() === lower);
    return hit ? fromPreset(hit.preset, anchor) : null;
}

/**
 * Reverse lookup from preset face -> RRULE string, built **lazily**.
 *
 * Why "run fromPreset over a full year of anchors" instead of writing a lookup table:
 * a table would **copy the spelling again** (exactly what this change eliminates) and
 * drift from `fromPreset`. 2024 (leap year) covers all 7 weekdays / 12 months / 29–31 /
 * Feb 29.
 */
const wordByRule: Partial<Record<Locale, Map<string, string>>> = {};

function wordLookup(locale: Locale): Map<string, string> {
    let m = wordByRule[locale];
    if (!m) {
        m = new Map<string, string>();
        for (let i = 0; i < 366; i++) {
            const anchor = new Date(2024, 0, 1 + i);
            for (const p of PRESETS) {
                const rule = fromPreset(p.id, anchor);
                if (!m.has(rule)) {
                    m.set(rule, wordOfPreset(p.id, locale) ?? p.id);
                }
            }
        }
        wordByRule[locale] = m;
    }
    return m;
}

/**
 * RRULE string -> quick-capture repeat word; returns null when it cannot collapse into one
 * word (callers decide what to display).
 *
 * Rules with `UNTIL` / `COUNT` / `EXDATE` are **intentionally not simplified**: that detail
 * would be lost in a single word (the Chinese weekly word shows neither remaining count nor skipped dates).
 */
export function wordForRule(input: string | null | undefined, locale: Locale = "zh_CN"): string | null {
    const rule = parseRule(input);
    if (!rule) {
        return null;
    }
    if (rule.until || rule.count !== undefined || rule.exDate?.length) {
        return null;
    }
    // Normalize first (field order, default interval), then consult the lookup table
    return wordLookup(locale).get(formatRule(rule)) ?? null;
}
/**
 * Preset -> RRULE string. anchor determines "which weekday / day of month / month-day".
 * Note: `biweekly` uses both anchor's weekday and the "every other week" baseline (anchor's
 * week is week 0).
 */
export function fromPreset(id: PresetId, anchor: Date): string {
    const day = dayCode(anchor);
    switch (id) {
        case "daily":
            return formatRule({ freq: "DAILY", interval: 1 });
        case "weekly":
            return formatRule({ freq: "WEEKLY", interval: 1, byDay: [day] });
        case "monthly":
            return formatRule({ freq: "MONTHLY", interval: 1, byMonthDay: [anchor.getDate()] });
        case "yearly":
            return formatRule({
                freq: "YEARLY", interval: 1,
                byMonth: [anchor.getMonth() + 1], byMonthDay: [anchor.getDate()],
            });
        case "workday":
            return formatRule({ freq: "WEEKLY", interval: 1, byDay: ["MO", "TU", "WE", "TH", "FR"] });
        case "weekend":
            return formatRule({ freq: "WEEKLY", interval: 1, byDay: ["SA", "SU"] });
        case "biweekly":
            return formatRule({ freq: "WEEKLY", interval: 2, byDay: [day] });
        case "monthEnd":
            return formatRule({ freq: "MONTHLY", interval: 1, byMonthDay: [-1] });
    }
}

// ── Recurrence ───────────────────────────────────────────────────────────────

/** Whether a date matches the rule (excluding interruption conditions like until / exdate) */
function matches(rule: RepeatRule, d: Date, anchor: Date): boolean {
    switch (rule.freq) {
        case "DAILY":
            return diffDays(anchor, d) % rule.interval === 0;
        case "WEEKLY": {
            const days = rule.byDay?.length ? rule.byDay : [dayCode(anchor)];
            if (!days.includes(dayCode(d))) {
                return false;
            }
            const weeks = Math.round((weekStart(d).getTime() - weekStart(anchor).getTime()) / WEEK);
            return weeks % rule.interval === 0;
        }
        case "MONTHLY": {
            const dim = daysInMonth(d.getFullYear(), d.getMonth() + 1);
            const wanted = rule.byMonthDay?.length ? rule.byMonthDay : [anchor.getDate()];
            const hit = wanted.some(v => (v > 0 ? v === d.getDate() : dim + v + 1 === d.getDate()));
            if (!hit) {
                return false;
            }
            return (monthIndex(d) - monthIndex(anchor)) % rule.interval === 0;
        }
        case "YEARLY": {
            const months = rule.byMonth?.length ? rule.byMonth : [anchor.getMonth() + 1];
            const mds = rule.byMonthDay?.length ? rule.byMonthDay : [anchor.getDate()];
            if (!months.includes(d.getMonth() + 1)) {
                return false;
            }
            const dim = daysInMonth(d.getFullYear(), d.getMonth() + 1);
            if (!mds.some(v => (v > 0 ? v === d.getDate() : dim + v + 1 === d.getDate()))) {
                return false;
            }
            return (d.getFullYear() - anchor.getFullYear()) % rule.interval === 0;
        }
    }
}

/**
 * First recurrence date strictly after `from`; null when none exists.
 * `anchor` is the baseline date of this recurrence (usually the task's original due date);
 * RRULE INTERVAL counts from it as period 0.
 */
export function nextOccurrence(rule: RepeatRule, from: Date, anchor: Date): Date | null {
    if (rule.count !== undefined && rule.count <= 0) {
        return null;
    }
    const until = rule.until;
    const skip = new Set(rule.exDate ?? []);

    const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    for (let i = 0; i < MAX_SCAN_DAYS; i++) {
        cursor.setDate(cursor.getDate() + 1);
        const key = toDateStr(cursor);
        if (until && key > until) {
            return null;
        }
        if (!matches(rule, cursor, anchor)) {
            continue;
        }
        if (skip.has(key)) {
            continue;
        }
        return new Date(cursor.getTime());
    }
    return null;
}

/** Translate a rule into plain language (Chinese, App only; desktop UI uses i18n preset labels) */
// i18n-exempt: Chinese rule description used by the mobile App
export function describeRule(rule: RepeatRule): string {
    // * The prefix is uniformly the Chinese "every" word: interval 1 -> that word, otherwise "every N ".
    //   Non-DAILY branches all use this prefix.
    const every = rule.interval === 1 ? "每" : `每 ${rule.interval} `;
    const cnDay: Record<string, string> = {
        MO: "周一", TU: "周二", WE: "周三", TH: "周四", FR: "周五", SA: "周六", SU: "周日",
    };
    switch (rule.freq) {
        case "DAILY":
            return rule.interval === 1 ? "每天" : `${every}天`;
        case "WEEKLY": {
            const days = (rule.byDay ?? []).map(d => cnDay[d] ?? d);
            const joined = days.join("、");
            if (joined === "周一、周二、周三、周四、周五") {
                return rule.interval === 1 ? "工作日" : `${every}周的工作日`;
            }
            if (joined === "周六、周日") {
                return rule.interval === 1 ? "周末" : `${every}周的周末`;
            }
            // Empty `joined` = rule has no BYDAY: semantics are "on the anchor's day" (see
            // matches), i.e. the weekly / every-N-weeks form.
            //
            // Single-day and multi-day forms differ: at interval 1 `every` is already the
            // "every" word, so appending the week marker would yield a duplicated prefix;
            // at interval >1, the "every N " prefix **must** be followed by the week marker or
            // the result does not read correctly.
            if (!joined) {
                return rule.interval === 1 ? "每周" : `${every}周`;
            }
            return rule.interval === 1 ? `每${joined}` : `${every}周${joined}`;
        }
        case "MONTHLY": {
            const d = rule.byMonthDay?.[0];
            if (d === -1) {
                return `${every}月最后一天`;
            }
            return d === undefined ? `${every}月` : `${every}月 ${d} 日`;
        }
        case "YEARLY": {
            const m = rule.byMonth?.[0];
            const d = rule.byMonthDay?.[0];
            if (m === undefined || d === undefined) {
                return `${every}年`;
            }
            return `${every}年 ${m} 月 ${d} 日`;
        }
    }
}
