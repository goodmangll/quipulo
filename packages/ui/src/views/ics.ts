/**
 * iCalendar (.ics) parsing and range expansion — pure functions, only fields the calendar needs.
 *
 * Supports: line unfolding, unescaping, all-day (`VALUE=DATE`), timed (`TZID` or `Z`),
 * end=start when `DTEND` is missing, ignoring non-event blocks such as `VTIMEZONE`;
 * recurring events support RRULE's FREQ/INTERVAL/BYDAY/BYMONTH/BYMONTHDAY/COUNT/UNTIL/WKST
 * and EXDATE, expanded within the query range (`expandIcsEvents`).
 */

import { addDays, moveDueTo, parseDate, toDateStr, toDateTimeStr } from "@quipulo/core/model/date";

export interface IcsEvent {
    uid: string;
    summary: string;
    /** `yyyyMMdd` (all-day) or `yyyyMMddHHmm` (timed) */
    start: string;
    /** Exclusive end; equals start when omitted */
    end: string;
    allDay: boolean;
    location: string;
    /** Raw RRULE string (without `RRULE:`); absent means non-recurring */
    rrule?: string;
    /** EXDATE converted to local date/datetime strings */
    exdates?: string[];
}

interface Line {
    name: string;
    value: string;
}

interface Draft {
    uid?: string;
    summary?: string;
    location?: string;
    start?: string;
    end?: string;
    allDay?: boolean;
    rrule?: string;
    exdates?: string[];
}

/** RFC 5545 folding: CRLF + single space/tab = continuation line */
function unfold(text: string): string {
    return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "");
}

/** Unescape ICS text */
function unescapeText(s: string): string {
    return s.replace(/\\([\\;,n])/gi, (_m, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

/** `NAME;PARAM=..:VALUE` → {name, value} (parameters are ignored here, which is enough) */
function parseLine(line: string): Line {
    const i = line.indexOf(":");
    if (i < 0) {
        return { name: line.toUpperCase(), value: "" };
    }
    const head = line.slice(0, i);
    const semi = head.indexOf(";");
    return {
        name: (semi < 0 ? head : head.slice(0, semi)).toUpperCase(),
        value: line.slice(i + 1),
    };
}

/** DTSTART/DTEND value → local date string */
function parseIcsDate(value: string): { str: string; allDay: boolean } | null {
    const v = value.trim();
    if (/^\d{8}$/.test(v)) {
        return { str: v, allDay: true };
    }
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
    if (!m) {
        return null;
    }
    if (m[7] === "Z") {
        const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
        return { str: toDateTimeStr(d), allDay: false };
    }
    return { str: `${m[1]}${m[2]}${m[3]}${m[4]}${m[5]}`, allDay: false };
}

/** Parse an ICS text → event array (invalid/empty input returns an empty array without throwing) */
export function parseIcs(text: string): IcsEvent[] {
    if (!text || !text.trim()) {
        return [];
    }
    const out: IcsEvent[] = [];
    let cur: Draft | null = null;
    for (const raw of unfold(text).split("\n")) {
        const line = raw.trim();
        if (line === "BEGIN:VEVENT") {
            cur = {};
            continue;
        }
        if (line === "END:VEVENT") {
            if (cur?.start) {
                out.push({
                    uid: cur.uid ?? "",
                    summary: cur.summary ?? "",
                    start: cur.start,
                    end: cur.end ?? cur.start,
                    allDay: cur.allDay ?? cur.start.length === 8,
                    location: cur.location ?? "",
                    ...(cur.rrule ? { rrule: cur.rrule } : {}),
                    ...(cur.exdates?.length ? { exdates: cur.exdates } : {}),
                });
            }
            cur = null;
            continue;
        }
        if (!cur) {
            continue;
        }
        const { name, value } = parseLine(line);
        if (name === "UID") {
            cur.uid = value.trim();
        } else if (name === "SUMMARY") {
            cur.summary = unescapeText(value);
        } else if (name === "LOCATION") {
            cur.location = unescapeText(value);
        } else if (name === "DTSTART") {
            const d = parseIcsDate(value);
            if (d) {
                cur.start = d.str;
                cur.allDay = d.allDay;
            }
        } else if (name === "DTEND") {
            const d = parseIcsDate(value);
            if (d) {
                cur.end = d.str;
            }
        } else if (name === "RRULE") {
            const rule = value.trim();
            if (rule) {
                cur.rrule = rule;
            }
        } else if (name === "EXDATE") {
            const xs = value.split(",").map(v => parseIcsDate(v)?.str).filter((x): x is string => Boolean(x));
            if (xs.length) {
                cur.exdates = [...(cur.exdates ?? []), ...xs];
            }
        }
    }
    return out;
}

// ── RRULE expansion ───────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const WEEK_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
type WeekCode = (typeof WEEK_CODES)[number];

interface ByDay { ord?: number; code: WeekCode }

interface RRule {
    freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
    interval: number;
    byDay?: ByDay[];
    byMonth?: number[];
    byMonthDay?: number[];
    count?: number;
    /** Local date/datetime string (8 or 12 digits) */
    until?: string;
    wkst: WeekCode;
}

function parseUntil(value: string): string | null {
    const d = parseIcsDate(value);
    return d ? d.str : null;
}

function parseByDay(token: string): ByDay | null {
    const m = /^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/i.exec(token.trim());
    if (!m) {
        return null;
    }
    const ord = m[1] === undefined ? undefined : Number(m[1]);
    return { ord, code: m[2].toUpperCase() as WeekCode };
}

function parseRRule(raw: string): RRule | null {
    const map = new Map<string, string>();
    for (const part of raw.split(";").filter(Boolean)) {
        const i = part.indexOf("=");
        if (i <= 0) {
            return null;
        }
        map.set(part.slice(0, i).toUpperCase(), part.slice(i + 1));
    }
    const freq = map.get("FREQ")?.toUpperCase();
    if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") {
        return null;
    }
    const intervalRaw = map.get("INTERVAL");
    const interval = intervalRaw === undefined ? 1 : Number(intervalRaw);
    if (!Number.isInteger(interval) || interval < 1) {
        return null;
    }
    const rule: RRule = { freq, interval, wkst: "MO" };

    if (map.has("BYDAY")) {
        const days = map.get("BYDAY")!.split(",").map(parseByDay);
        if (days.includes(null)) {
            return null;
        }
        rule.byDay = days as ByDay[];
    }
    if (map.has("BYMONTH")) {
        const months = map.get("BYMONTH")!.split(",").map(Number);
        if (months.some(m => !Number.isInteger(m) || m < 1 || m > 12)) {
            return null;
        }
        rule.byMonth = months;
    }
    if (map.has("BYMONTHDAY")) {
        const days = map.get("BYMONTHDAY")!.split(",").map(Number);
        if (days.some(d => !Number.isInteger(d) || d === 0 || d < -31 || d > 31)) {
            return null;
        }
        rule.byMonthDay = days;
    }
    if (map.has("COUNT")) {
        const c = Number(map.get("COUNT"));
        if (!Number.isInteger(c) || c < 1) {
            return null;
        }
        rule.count = c;
    }
    if (map.has("UNTIL")) {
        const u = parseUntil(map.get("UNTIL")!);
        if (!u) {
            return null;
        }
        rule.until = u;
    }
    if (map.has("WKST")) {
        const w = map.get("WKST")!.toUpperCase();
        if ((WEEK_CODES as readonly string[]).includes(w)) {
            rule.wkst = w as WeekCode;
        }
    }
    return rule;
}

function dayCode(d: Date): WeekCode {
    return WEEK_CODES[d.getDay()];
}

function daysInMonth(year: number, month1: number): number {
    return new Date(year, month1, 0).getDate();
}

function startOfWeek(d: Date, wkst: WeekCode): Date {
    const target = WEEK_CODES.indexOf(wkst);
    const delta = (d.getDay() - target + 7) % 7;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - delta);
}

function dayDiff(a: Date, b: Date): number {
    const x = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
    const y = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
    return Math.round((y - x) / DAY);
}

/** Which weekday occurrence in the month a day is (1-based positive / negative counts from month end) */
function weekdayOrdinal(d: Date): { nth: number; fromEnd: number } {
    const dim = daysInMonth(d.getFullYear(), d.getMonth() + 1);
    return {
        nth: Math.floor((d.getDate() - 1) / 7) + 1,
        fromEnd: -(Math.floor((dim - d.getDate()) / 7) + 1),
    };
}

function matchesByDay(d: Date, byDay: ByDay[], monthly: boolean): boolean {
    return byDay.some((b) => {
        if (dayCode(d) !== b.code) {
            return false;
        }
        if (b.ord === undefined) {
            return true;
        }
        if (!monthly) {
            return true;
        }
        const ord = weekdayOrdinal(d);
        return b.ord > 0 ? ord.nth === b.ord : ord.fromEnd === b.ord;
    });
}

function matchesDay(rule: RRule, d: Date, anchor: Date): boolean {
    if (d.getTime() < anchor.getTime()) {
        return false;
    }
    switch (rule.freq) {
        case "DAILY": {
            if (dayDiff(anchor, d) % rule.interval !== 0) {
                return false;
            }
            return rule.byDay ? matchesByDay(d, rule.byDay, false) : true;
        }
        case "WEEKLY": {
            const weeks = Math.round((startOfWeek(d, rule.wkst).getTime() - startOfWeek(anchor, rule.wkst).getTime()) / (7 * DAY));
            if (weeks < 0 || weeks % rule.interval !== 0) {
                return false;
            }
            const days = rule.byDay?.length ? rule.byDay : [{ code: dayCode(anchor) }];
            return matchesByDay(d, days, false);
        }
        case "MONTHLY": {
            const months = (d.getFullYear() - anchor.getFullYear()) * 12 + (d.getMonth() - anchor.getMonth());
            if (months < 0 || months % rule.interval !== 0) {
                return false;
            }
            let dayHit = true;
            if (rule.byMonthDay?.length) {
                const dim = daysInMonth(d.getFullYear(), d.getMonth() + 1);
                dayHit = rule.byMonthDay.some(v => (v > 0 ? v === d.getDate() : dim + v + 1 === d.getDate()));
            } else if (!rule.byDay?.length) {
                dayHit = d.getDate() === anchor.getDate();
            }
            if (!dayHit) {
                return false;
            }
            return rule.byDay?.length ? matchesByDay(d, rule.byDay, true) : true;
        }
        case "YEARLY": {
            const years = d.getFullYear() - anchor.getFullYear();
            if (years < 0 || years % rule.interval !== 0) {
                return false;
            }
            const months = rule.byMonth?.length ? rule.byMonth : [anchor.getMonth() + 1];
            if (!months.includes(d.getMonth() + 1)) {
                return false;
            }
            let dayHit = true;
            if (rule.byMonthDay?.length) {
                const dim = daysInMonth(d.getFullYear(), d.getMonth() + 1);
                dayHit = rule.byMonthDay.some(v => (v > 0 ? v === d.getDate() : dim + v + 1 === d.getDate()));
            } else if (!rule.byDay?.length) {
                dayHit = d.getDate() === anchor.getDate();
            }
            if (!dayHit) {
                return false;
            }
            return rule.byDay?.length ? matchesByDay(d, rule.byDay, true) : true;
        }
    }
}

function durationOf(ev: IcsEvent): { allDay: boolean; days: number; minutes: number } {
    const s = parseDate(ev.start);
    const e = parseDate(ev.end || ev.start);
    if (!s || !e) {
        return { allDay: ev.allDay, days: 1, minutes: 0 };
    }
    if (ev.allDay) {
        const days = Math.round((e.getTime() - s.getTime()) / DAY);
        return { allDay: true, days: days > 0 ? days : 1, minutes: 0 };
    }
    const minutes = Math.round((e.getTime() - s.getTime()) / 60000);
    return { allDay: false, days: 0, minutes: minutes > 0 ? minutes : 0 };
}

function occurrenceEnd(start: string, dur: { allDay: boolean; days: number; minutes: number }): string {
    if (dur.allDay) {
        const d = parseDate(start.slice(0, 8));
        return d ? toDateStr(addDays(d, dur.days)) : start;
    }
    const d = parseDate(start);
    if (!d) {
        return start;
    }
    return toDateTimeStr(new Date(d.getTime() + dur.minutes * 60000));
}

/** "Effective end" for range comparison: zero duration or missing DTEND still occupies at least 1 minimum unit */
function effectiveEnd(start: string, end: string, allDay: boolean): string {
    if (end > start) {
        return end;
    }
    if (allDay) {
        const d = parseDate(start.slice(0, 8));
        return d ? toDateStr(addDays(d, 1)) : start;
    }
    const d = parseDate(start);
    return d ? toDateTimeStr(new Date(d.getTime() + 60000)) : start;
}

function overlaps(evStart: string, evEnd: string, allDay: boolean, from: string, to: string): boolean {
    // Query bounds come in by day (8 digits); pad to 12 digits for half-open comparison
    const bound = (s: string): string => (s.length === 8 ? `${s}0000` : s);
    const rangeFrom = bound(from);
    const rangeTo = bound(to);
    const start = bound(evStart);
    const endRaw = effectiveEnd(evStart, evEnd, allDay);
    const end = bound(endRaw);
    return start < rangeTo && end > rangeFrom;
}

/**
 * Expand parsed events within the `[from, to)` range.
 *
 * - Events without RRULE are filtered directly by range (missing/zero-duration end counts as the minimum unit);
 * - Events with RRULE scan day by day per the rule, supporting COUNT/UNTIL/EXDATE;
 * - Each expanded occurrence gets `#<start time>` appended to its uid to keep it unique.
 */
export function expandIcsEvents(events: IcsEvent[], from: string, to: string): IcsEvent[] {
    if (!from || !to || from >= to) {
        return [];
    }
    const out: IcsEvent[] = [];
    const toDate = parseDate(to);
    const limitDay = toDate ? new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate()) : null;

    for (const ev of events) {
        const baseDate = parseDate(ev.start);
        if (!baseDate) {
            continue;
        }
        if (!ev.rrule) {
            if (overlaps(ev.start, ev.end, ev.allDay, from, to)) {
                out.push(ev);
            }
            continue;
        }
        const rule = parseRRule(ev.rrule);
        if (!rule) {
            if (overlaps(ev.start, ev.end, ev.allDay, from, to)) {
                out.push(ev);
            }
            continue;
        }
        const dur = durationOf(ev);
        const exdates = new Set(ev.exdates ?? []);
        const baseDay = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
        const maxDay = limitDay ?? new Date(baseDay.getTime() + 365 * 10 * DAY);
        let seen = 0;
        const cursor = new Date(baseDay.getTime());
        // Cap: stop generating after the query end day; scan at most 8 years (consistent with core repeat)
        const scanCap = new Date(baseDay.getFullYear() + 8, baseDay.getMonth(), baseDay.getDate());
        const stop = maxDay.getTime() < scanCap.getTime() ? maxDay : scanCap;

        for (let i = 0; i < 366 * 8; i++) {
            if (cursor.getTime() > stop.getTime()) {
                break;
            }
            if (matchesDay(rule, cursor, baseDay)) {
                const day = toDateStr(cursor);
                const start = moveDueTo(ev.start, cursor);
                if (rule.until && start.slice(0, rule.until.length) > rule.until) {
                    break;
                }
                if (rule.count !== undefined && seen >= rule.count) {
                    break;
                }
                seen++;
                if (!exdates.has(day) && !exdates.has(start)) {
                    const end = occurrenceEnd(start, dur);
                    if (overlaps(start, end, dur.allDay, from, to)) {
                        out.push({
                            ...ev,
                            uid: `${ev.uid || "event"}#${start}`,
                            start,
                            end,
                        });
                    }
                }
            }
            cursor.setDate(cursor.getDate() + 1);
        }
    }
    return out;
}
