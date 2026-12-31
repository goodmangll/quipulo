/**
 * SiYuan's date convention: `yyyyMMdd` (all-day) or `yyyyMMddHHmm` (with time).
 *
 * Why strings instead of timestamps:
 *  1. SiYuan's own created / updated use this format, and string comparison equals time comparison;
 *  2. QueryView SQL can directly use >= / <= / like '20260925%';
 *  3. Human-readable, so manual edits in the block attribute panel are less error-prone.
 */

const DATE_RE = /^(\d{4})(\d{2})(\d{2})$/;
const DATETIME_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/;

const pad = (n: number): string => String(n).padStart(2, "0");

/** Date → `yyyyMMdd` */
export function toDateStr(d: Date): string {
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

/** Date → `yyyyMMddHHmm` */
export function toDateTimeStr(d: Date): string {
    return toDateStr(d) + pad(d.getHours()) + pad(d.getMinutes());
}

/**
 * `yyyyMMdd` / `yyyyMMddHHmm` -> Date (local time zone).
 * Invalid input returns null and never throws.
 */
export function parseDate(input: string | null | undefined): Date | null {
    if (typeof input !== "string") {
        return null;
    }
    const s = input.trim();

    let m = DATE_RE.exec(s);
    if (m) {
        const year = +m[1];
        const month = +m[2];
        const day = +m[3];
        const d = new Date(year, month - 1, day, 0, 0);
        // Read-back validation: reject impossible dates like 20261332, 20260230
        if (d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day) {
            return d;
        }
        return null;
    }

    m = DATETIME_RE.exec(s);
    if (m) {
        const year = +m[1];
        const month = +m[2];
        const day = +m[3];
        const hour = +m[4];
        const minute = +m[5];
        const d = new Date(year, month - 1, day, hour, minute);
        if (
            d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day
            && d.getHours() === hour && d.getMinutes() === minute
        ) {
            return d;
        }
        return null;
    }

    return null;
}

/** 8 digits = all-day; 12 digits = with time */
export function isAllDay(input: string | null | undefined): boolean {
    return typeof input === "string" && DATE_RE.test(input.trim());
}

/** Whether the date string is valid (8 or 12 digits) */
export function isValidDateStr(input: string | null | undefined): boolean {
    return parseDate(input) !== null;
}

/** Add days and return a new object (handles month/year rollover correctly) */
/**
 * `yyyyMMdd` + n days -> `yyyyMMdd`.
 *
 * Pure function (does not read the clock), for "compute relative dates during render" —
 * `new Date()` in a component makes render impure (react/purity), and `tomorrow()`'s
 * default argument reads the clock. Returns input unchanged when unparseable, never throws.
 */
export function addDaysStr(dateStr: string, n: number): string {
    const d = parseDate(dateStr);
    return d ? toDateStr(addDays(d, n)) : dateStr;
}

export function addDays(d: Date, n: number): Date {
    const r = new Date(d.getTime());
    r.setDate(r.getDate() + n);
    return r;
}

/** Same day next week */
export function nextWeekSameDay(d: Date): Date {
    return addDays(d, 7);
}

/** Today (local 00:00) */
export function today(now: Date = new Date()): Date {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Tomorrow */
export function tomorrow(now: Date = new Date()): Date {
    return addDays(today(now), 1);
}

/** Day after tomorrow */
export function dayAfterTomorrow(now: Date = new Date()): Date {
    return addDays(today(now), 2);
}

/**
 * Preserve the original time string's "shape": with time stays with time, all-day stays
 * all-day. Used for actions like "set to today" — never turn an all-day task into timed.
 */
export function reshape(oldValue: string | null | undefined, target: Date): string {
    return isAllDay(oldValue) ? toDateStr(target) : toDateTimeStr(target);
}

/**
 * Move the date to `target`'s day while **preserving the original time**.
 *
 * - Original with time (12 digits) -> time moves over as-is: `202610121800` moved to the 13th = `202610131800`
 * - Original all-day (8 digits) -> result is also all-day
 * - No original date -> all-day (**must not fill time from "now"**, which would invent a 21:30 for the user)
 *
 * Difference from `reshape`: `reshape` only guarantees matching "shape" (all-day/timed),
 * using target's own time (usually 00:00), so "set to today" turns 18:00 into 00:00.
 *
 * This semantic used to be hand-written separately in `repeatTask` and the PC panel;
 * it now lives here as the single copy.
 */
export function moveDueTo(oldValue: string | null | undefined, target: Date): string {
    if (!oldValue || isAllDay(oldValue)) {
        return toDateStr(target);
    }
    return toDateStr(target) + oldValue.slice(8, 12);
}
