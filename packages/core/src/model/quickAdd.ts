/**
 * Inline token parsing for "one-liner / quick capture" — `*date` `!priority` `#tag` `~list` `^repeat`.
 *
 * Why it exists: mobile quick capture must be **done one-handed within 3 seconds**, so
 * categorizing and scheduling cannot rely on tapping forms — it is done while typing.
 * The same goes for the input at the top of the desktop list.
 *
 * ## Why tokens instead of "natural natural language"
 *
 * We once tried tokenless input (typing the Chinese tomorrow keyword and morning 9 o'clock phrase
 * directly) and concluded **it is unacceptable**: titles mention the Chinese tomorrow word too often
 * (e.g. "confirm tomorrow's meeting time", "tomorrow's materials"), and
 * without a marker there is no way to distinguish "this is a date" from "this is part of
 * the title" — guessing wrong **silently changes the user's meaning**. Tokens (`* ~ ^ !`)
 * express explicit user intent: nothing extra, yet ambiguity disappears.
 *
 * Design principles:
 * - **Accept only clearly valid tokens**. Anything unrecognized stays in the title — never
 *   silently drop characters the user typed.
 * - **Order-independent**; tokens may appear in the middle of the title.
 * - Pure function, host-independent, usable on both ends (desktop quick input / mobile capture).
 */

import type { Priority } from "./priority";
import {
    addDays, dayAfterTomorrow, nextWeekSameDay, parseDate, toDateStr, today, tomorrow,
} from "./date";
import { ruleFromWord } from "./repeat";

export interface QuickAdd {
    /** Title after removing tokens */
    title: string;
    /** `yyyyMMdd` or `yyyyMMddHHmm` */
    due?: string;
    /** `"none"` for explicit `!0` / the Chinese no-priority keyword (means "no priority", distinct from "absent") */
    priority?: Priority | "none";
    tags?: string[];
    list?: string;
    /** RRULE string (from the Chinese daily / workday repeat keywords, …) */
    repeat?: string;
}

/** Chinese weekday characters, Sunday through Saturday — index matches `Date.getDay()` */
const WEEKDAYS = "日一二三四五六";
const EN_WEEKDAYS: Record<string, number> = {
    sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

/** Nearest weekday `idx` after today (if today is that day -> take the same day next week) */
function nextWeekday(now: Date, idx: number): Date {
    let delta = (idx - now.getDay() + 7) % 7;
    if (delta === 0) {
        delta = 7;
    }
    return addDays(now, delta);
}

/** Time-of-day words -> default hour for that period; `pm` means "PM-based, add 12 to the hour" */
const PERIODS: { re: RegExp; hour: number; pm: boolean }[] = [
    // ⚠️ **Do not add `^`**: period words attach after dates (e.g. a Chinese date followed by a morning period); matching only the start misses them
    { re: /(清晨|早上|早晨|上午)/, hour: 9, pm: false },
    { re: /(中午|正午)/, hour: 12, pm: false },
    { re: /(下午)/, hour: 14, pm: true },
    { re: /(傍晚)/, hour: 18, pm: true },
    { re: /(晚上|夜里|晚间)/, hour: 20, pm: true },
];

/**
 * Chinese clock notation (digits plus the Chinese hour marker, optionally the Chinese half-hour or
 * minute markers) -> `HHmm`; returns null when unrecognized.
 * Chinese notation is the smoothest to type on desktop (no need to switch to a colon).
 */
function parseChineseClock(s: string): { hhmm: string; rest: string } | null {
    const m = /^(\d{1,2})\s*[点時时](半|\d{1,2}\s*分?)?/.exec(s);
    if (!m) {
        return null;
    }
    const h = Number(m[1]);
    const mi = !m[2] ? 0 : m[2].startsWith("半") ? 30 : Number(m[2].replace(/\D/g, ""));
    if (h > 24 || mi > 59) {
        return null;
    }
    const hh = h === 24 ? 0 : h;
    return { hhmm: `${String(hh).padStart(2, "0")}${String(mi).padStart(2, "0")}`, rest: s.slice(m[0].length) };
}

/** `HH:mm` / `H:mm` -> `HHmm`; invalid returns null */
function parseClock(s: string): string | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(s);
    if (!m) {
        return null;
    }
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h > 23 || mi > 59) {
        return null;
    }
    return `${String(h).padStart(2, "0")}${String(mi).padStart(2, "0")}`;
}

/** `9am` / `9:30pm` -> `HHmm`; invalid returns null */
function parseEnglishClock(s: string): string | null {
    const m = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/i.exec(s);
    if (!m) {
        return null;
    }
    let h = Number(m[1]);
    const mi = m[2] === undefined ? 0 : Number(m[2]);
    if (h < 1 || h > 12 || mi > 59) {
        return null;
    }
    const suffix = m[3].toLowerCase();
    if (suffix === "am") {
        h = h === 12 ? 0 : h;
    } else {
        h = h === 12 ? 12 : h + 12;
    }
    return `${String(h).padStart(2, "0")}${String(mi).padStart(2, "0")}`;
}

/**
 * Parse the date part after `*` (excluding `*`). Returns null when unrecognized.
 * Supports: the Chinese today/tomorrow/day-after-tomorrow/next-week/weekday keywords
 * (plus English today/tomorrow/day-after-tomorrow/next-week/mon..sun/next-mon..) ·
 * `YYYY-MM-DD` · `MM-DD` · the Chinese month-day form, each optionally followed by `HH:mm` / `9am` / `9:30pm`.
 */
function parseDateSpec(spec: string, now: Date): string | null {
    let body = spec;
    let clock: string | null = null;
    /** Afternoon/evening -> add 12 to the hour */
    let pm = false;

    // English am/pm suffix: `tomorrow9am` / `tomorrow9:30pm`
    const ampm = /^(.*?)(\d{1,2}(?::\d{2})?(?:am|pm))$/i.exec(spec);
    if (ampm) {
        const c = parseEnglishClock(ampm[2]);
        if (c) {
            body = ampm[1];
            clock = c;
        }
    }

    // Strip the trailing time first: `14:30` or the Chinese clock form (9 o'clock / half past 9 / 9:30)
    if (clock === null) {
        const tm = /^(.*?)(\d{1,2}:\d{2})$/.exec(spec);
        if (tm) {
            const c = parseClock(tm[2]);
            if (c) {
                body = tm[1].replace(/T$/i, "");
                clock = c;
            }
        }
    }
    if (clock === null) {
        // Find the Chinese "N o'clock" form from right to left: a date followed by a time has the date first and time last;
        // forms like "9 o'clock meeting" with the date after the time are handled as a whole by the caller (below)
        const cm = /^(.*?)(\d{1,2}\s*[点時时](?:半|\d{1,2}\s*分?)?)$/.exec(spec);
        if (cm) {
            const c = parseChineseClock(cm[2]);
            if (c) {
                body = cm[1];
                clock = c.hhmm;
            }
        }
    }

    // Period words may follow a date (e.g. Chinese date + morning + 9 o'clock) or appear alone (date + morning).
    // Their position is unconstrained (morning + date is also recognized), so search the whole body, not just the start.
    for (const p of PERIODS) {
        const m = p.re.exec(body);
        if (!m) {
            continue;
        }
        pm = p.pm;
        body = body.slice(0, m.index) + body.slice(m.index + m[0].length);
        if (clock === null) {
            // Period without a clock time -> use the period's default hour
            clock = `${String(p.hour).padStart(2, "0")}00`;
        }
        break;
    }
    if (clock !== null && pm) {
        const h = Number(clock.slice(0, 2));
        // 12 PM is 12, do not add up to 24
        clock = `${String(h < 12 ? h + 12 : h).padStart(2, "0")}${clock.slice(2)}`;
    }

    let d: Date | null = null;
    const en = body.toLowerCase();
    if (body === "今天" || en === "today") {
        d = today(now);
    } else if (body === "明天" || en === "tomorrow") {
        d = tomorrow(now);
    } else if (body === "后天" || en === "day-after-tomorrow") {
        d = dayAfterTomorrow(now);
    } else if (body === "下周" || en === "next-week") {
        d = nextWeekSameDay(now);
    // eslint-disable-next-line e18e/prefer-object-has-own -- ES2020/goja-safe
    } else if (Object.prototype.hasOwnProperty.call(EN_WEEKDAYS, en)) {
        d = nextWeekday(now, EN_WEEKDAYS[en]);
    // eslint-disable-next-line e18e/prefer-object-has-own -- ES2020/goja-safe
    } else if (en.startsWith("next-") && Object.prototype.hasOwnProperty.call(EN_WEEKDAYS, en.slice(5))) {
        d = nextWeekday(now, EN_WEEKDAYS[en.slice(5)]);
    } else if (/^周[日一二三四五六]$/.test(body)) {
        d = nextWeekday(now, WEEKDAYS.indexOf(body[1]));
    } else if (/^下周[日一二三四五六]$/.test(body)) {
        // The Chinese next-Monday and Monday keywords are **the same day** under these semantics: nextWeekday
        // takes "the nearest Monday after today" (same day next week if today is Monday) —
        // saying the Chinese next-Monday token or Monday token on a Friday refers to the same date. Accepted for fluency.
        d = nextWeekday(now, WEEKDAYS.indexOf(body[2]));
    } else if (/^\d{1,3}[天日周]后$/.test(body)) {
        const m = /^(\d{1,3})([天日周])后$/.exec(body) as RegExpExecArray;
        d = addDays(now, Number(m[1]) * (m[2] === "周" ? 7 : 1));
    } else {
        // Absolute dates: 2026-09-28 / 2026/9/28 / the Chinese year-month-day form
        let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(body)
            ?? /^(\d{4})年(\d{1,2})月(\d{1,2})日?$/.exec(body);
        if (m) {
            const [y, mm, dd] = [Number(m[1]), Number(m[2]), Number(m[3])];
            const exact = new Date(y, mm - 1, dd);
            // Overflow (Feb 30) is invalid — Date normalization would silently turn it into Mar 2
            d = exact.getMonth() === mm - 1 && exact.getDate() === dd ? exact : null;
        } else {
            // 09-28 / 9/28 — month/day only gets a year via monthDayOf
            m = /^(\d{1,2})[-/](\d{1,2})$/.exec(body);
            if (m) {
                d = monthDayOf(now, Number(m[1]), Number(m[2]));
            } else {
                // Chinese month-day form (month and day separated by the Chinese markers)
                m = /^(\d{1,2})月(\d{1,2})日$/.exec(body);
                if (m) {
                    d = monthDayOf(now, Number(m[1]), Number(m[2]));
                }
            }
        }
    }

    if (!d || Number.isNaN(d.getTime())) {
        return null;
    }
    return toDateStr(d) + (clock ?? "");
}

/**
 * Which year to fill for month/day only: **this year; next year if already past**.
 *
 * Both forms (`9-1` and the Chinese month-day form) must share this rule — otherwise the same date lands in
 * different years depending on spelling.
 * This rule is also the premise for "an overdue task line still round-trips": if a past
 * day parsed as this year, an untouched overdue task would jump to next year in quick input.
 */
function monthDayOf(now: Date, mm: number, dd: number): Date | null {
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) {
        return null;
    }
    const todayStr = toDateStr(now);
    for (let year = now.getFullYear(); year <= now.getFullYear() + 8; year++) {
        const candidate = new Date(year, mm - 1, dd);
        if (candidate.getMonth() !== mm - 1 || candidate.getDate() !== dd) {
            continue; // e.g. Feb 29 in a non-leap year / Feb 30
        }
        if (toDateStr(candidate) >= todayStr) {
            return candidate;
        }
    }
    return null;
}

const PRIORITY_WORDS = new Map<string, Priority | "none">([
    ["1", "high"], ["2", "medium"], ["3", "low"], ["0", "none"],
    ["高", "high"], ["中", "medium"], ["低", "low"], ["无", "none"],
    ["high", "high"], ["medium", "medium"], ["low", "low"], ["none", "none"],
]);

/**
 * Parse one "quick capture" input.
 *
 * `now` is injectable for testing relative dates — and it **accepts a date string**
 * (`yyyyMMdd` / `yyyyMMddHHmm`).
 *
 * Why strings must be accepted: all three callers only have "today" as a **string**
 * (from `ViewHost.today()` / the host's `host.now()`), and **using `new Date()` in tests
 * ties assertions to the wall clock**: the Chinese tomorrow token yields different results today and tomorrow
 * — my own test once failed across midnight exactly this way.
 */
export function parseQuickAdd(input: string, now: Date | string = new Date()): QuickAdd {
    const at = typeof now === "string" ? (parseDate(now) ?? new Date()) : now;
    const out: QuickAdd = { title: "" };
    const tokens = (input ?? "").trim().split(/\s+/).filter(Boolean);
    const keep: string[] = [];
    const tags: string[] = [];
    let dueSet = false;
    let listSet = false;

    for (const tk of tokens) {
        // `*date`
        if (!dueSet && tk.startsWith("*") && tk.length > 1) {
            const due = parseDateSpec(tk.slice(1), at);
            if (due) {
                out.due = due;
                dueSet = true;
                continue;
            }
        }
        // `!priority`
        if (out.priority === undefined && tk.startsWith("!") && tk.length > 1) {
            const word = tk.slice(1);
            const p = PRIORITY_WORDS.get(word) ?? PRIORITY_WORDS.get(word.toLowerCase());
            if (p !== undefined) {
                out.priority = p;
                continue;
            }
        }
        // `#tag` (exclude pure digits so titles like "Question #1" are not eaten)
        if (tk.startsWith("#") && tk.length > 1) {
            const name = tk.slice(1);
            if (!/^\d+$/.test(name) && !name.includes("#")) {
                if (!tags.includes(name)) {
                    tags.push(name);
                }
                continue;
            }
        }
        // `~list` (take only the first)
        if (!listSet && tk.startsWith("~") && tk.length > 1) {
            out.list = tk.slice(1);
            listSet = true;
            continue;
        }
        // `^repeat`: word -> rule goes through core's **single source** (= the same `fromPreset`
        // used by view presets), so the Chinese weekly repeat token writes exactly the same string as the view's Chinese weekly preset
        if (out.repeat === undefined && tk.startsWith("^") && tk.length > 1) {
            const rule = ruleFromWord(tk.slice(1), at);
            if (rule) {
                out.repeat = rule;
                continue;
            }
        }
        keep.push(tk);
    }

    out.title = keep.join(" ").trim();
    if (tags.length) {
        out.tags = tags;
    }
    return out;
}
