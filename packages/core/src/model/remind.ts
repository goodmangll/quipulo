/**
 * Reminders: **store absolute times, not relative offsets**.
 *
 *   Storage (custom-quipulo-remind): `yyyyMMddHHmm`, space-separated for multiple entries
 *   Panel (UI layer):               offset semantics like "N days before at 09:00"
 *
 * Why not store offsets (like iCal TRIGGER, e.g. `-P2DT15H0M0S`):
 *   1. The reminder daemon is a **high-frequency library scan** path — an absolute time
 *      only needs `like '20260925%'`, while offsets must be computed every time;
 *   2. Changing the due date / recurring recurrence **already requires recomputation**, so
 *      recomputing remind as well costs nothing;
 *   3. Human-readable and editable in the block attribute panel.
 * Offset semantics remain in this module for the panel.
 *
 * Offset syntax:
 *   `0`            on time (original time when timed; 09:00 same day when all-day)
 *   `-15m`         15 minutes before
 *   `-2h`          2 hours before
 *   `-3d`          3 days before (keeps original time)
 *   `-2d09:00`     2 days before, at 09:00
 *   `0d09:00`      09:00 same day
 *   `-1w09:00`     1 week before at 09:00
 */

import { addDays, isAllDay, parseDate, toDateStr, toDateTimeStr } from "./date";

export const DEFAULT_HOUR = 9; // Default reminder hour when an all-day task has no time

const OFFSET_RE = /^(-?)(\d+)([mhdw])(?:(\d{1,2}):(\d{2}))?$/;
const DEFAULT_TIME = `${String(DEFAULT_HOUR).padStart(2, "0")}:00`;

interface ParsedOffset {
    negative: boolean;
    n: number;
    unit: "m" | "h" | "d" | "w";
    hh: number | null;
    mm: number | null;
}

export function parseOffset(input: string | null | undefined): ParsedOffset | null {
    if (typeof input !== "string") {
        return null;
    }
    const s = input.trim();
    const m = OFFSET_RE.exec(s);
    if (!m) {
        return null;
    }
    const hh = m[4] === undefined ? null : Number(m[4]);
    const mm = m[5] === undefined ? null : Number(m[5]);
    if (hh !== null && (hh > 23 || mm! > 59)) {
        return null;
    }
    return { negative: m[1] === "-", n: Number(m[2]), unit: m[3] as ParsedOffset["unit"], hh, mm };
}

/** Apply an offset to due to get absolute time `yyyyMMddHHmm`; null on failure */
export function offsetToAbsolute(due: string | null | undefined, offset: string | null | undefined): string | null {
    const base = parseDate(due);
    if (!base) {
        return null;
    }
    const allDay = isAllDay(due);

    // On time
    if (typeof offset === "string" && offset.trim() === "0") {
        return allDay
            ? toDateStr(base) + DEFAULT_TIME.replace(":", "")
            : toDateTimeStr(base);
    }

    const p = parseOffset(offset);
    if (!p) {
        return null;
    }

    // Minutes / hours: subtract directly from "date+time"
    if (p.unit === "m" || p.unit === "h") {
        const baseTime = allDay
            ? new Date(base.getFullYear(), base.getMonth(), base.getDate(), DEFAULT_HOUR, 0)
            : base;
        const mins = p.unit === "m" ? p.n : p.n * 60;
        const t = baseTime.getTime() - mins * 60 * 1000;
        return toDateTimeStr(new Date(t));
    }

    // Days / weeks: change the date; time comes from the offset or is kept
    const days = p.n * (p.unit === "w" ? 7 : 1);
    const day = p.negative ? addDays(base, -days) : addDays(base, days);
    if (p.hh !== null) {
        return `${toDateStr(day)}${String(p.hh).padStart(2, "0")}${String(p.mm).padStart(2, "0")}`;
    }
    return allDay
        ? toDateStr(day) + DEFAULT_TIME.replace(":", "")
        : toDateTimeStr(day);
}

// ── Serialization of multiple reminders ──────────────────────────────────────

export function parseOffsets(raw: string | null | undefined): string[] {
    if (typeof raw !== "string") {
        return [];
    }
    return raw
        .split(/[\s,]+/)
        .map(x => x.trim())
        .filter(x => /^\d{8}(?:\d{4})?$/.test(x));
}

export function formatOffsets(list: string[]): string {
    return list.filter(x => /^\d{8}(?:\d{4})?$/.test(x)).join(" ");
}

/**
 * Recompute multiple reminders from due.
 * Each entry in `rearm` is a "relative offset"; callers keep entries already expanded to
 * absolute times themselves.
 */
export function rearm(offsets: string[], due: string | null | undefined): string[] {
    return offsets
        .map(o => offsetToAbsolute(due, o))
        .filter((x): x is string => x !== null);
}

/**
 * Shift reminders: move them by however much the due date changed.
 *
 * This is the **compensation** for storing absolute times: users see "2 days before",
 * so reminders must follow when the due date changes. Without this, reminders stay put
 * and the semantics break. Used both when the panel changes the date and for recurring
 * task generation.
 */
export function shiftReminders(
    reminders: string[],
    oldDue: string | null | undefined,
    newDue: string | null | undefined,
): string[] {
    const from = parseDate(oldDue);
    const to = parseDate(newDue);
    const list = reminders ?? [];
    if (!from || !to || list.length === 0 || from.getTime() === to.getTime()) {
        return [...list];
    }

    const dayDelta = dayDiff(from, to);
    return list.map((r) => {
        const d = parseDate(r);
        if (!d) {
            return r;
        }
        if (isSameDay(d, from)) {
            // **Same-day** reminders = "5 minutes before", "on time", etc. — users mean
            // "how far from due", so keep the relative distance and move by the same amount.
            const offsetMin = Math.round((d.getTime() - from.getTime()) / 60000);
            return fmt(new Date(to.getTime() + offsetMin * 60000));
        }
        // **Cross-day** reminders = "N days before at 09:00", etc. — users mean
        // "09:00 on the Nth day before due", so shift by days and **keep the time of day**.
        //
        // Why this must be separate from the above: we only store absolute times, so the
        // original offset is lost. If everything shifted by minutes, changing "9/25 14:30"
        // to all-day "9/27" would compute +2 days 9.5 hours and push the reminder to
        // 9/26 18:30, a meaningless spot (observed on a real device).
        const shifted = new Date(d.getTime());
        shifted.setDate(shifted.getDate() + dayDelta);
        return fmt(shifted);
    });
}

/** Whether both are the same calendar day */
function isSameDay(a: Date, b: Date): boolean {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Number of calendar days between (local calendar days, avoiding time-of-day and DST interference) */
function dayDiff(a: Date, b: Date): number {
    const da = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    const db = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.round((db - da) / 86400000);
}

const p2 = (n: number): string => String(n).padStart(2, "0");

function fmt(d: Date): string {
    return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}`;
}

/**
 * Suggest a new stored `custom-quipulo-remind` value after a due-date change.
 *
 * Returns:
 *   - `undefined` when no patch is needed (no reminders, or shifted reminders unchanged)
 *   - `""` when due was cleared (reminders would point at a nonexistent date)
 *   - formatted absolute timestamps when reminders shift with the due date
 *
 * Shared by the UI date/range patches and the Agent update handler so both follow the same rule.
 */
export function shiftedRemindValue(
    rawRemind: string | null | undefined,
    oldDue: string | null | undefined,
    newDue: string,
): string | undefined {
    const existing = parseOffsets(rawRemind);
    if (existing.length === 0) {
        return undefined;
    }
    if (newDue === "") {
        return "";
    }
    if ((oldDue ?? "") === newDue) {
        return undefined;
    }
    const from = parseDate(oldDue);
    const to = parseDate(newDue);
    if (!from || !to) {
        return undefined;
    }
    // All-day <-> timed on the same calendar day keeps reminders put (matches patchAllDay):
    // shiftReminders' minute-offset branch would otherwise absorb the time-shape change.
    const sameDay = from.getFullYear() === to.getFullYear()
        && from.getMonth() === to.getMonth()
        && from.getDate() === to.getDate();
    if (sameDay && isAllDay(oldDue) !== isAllDay(newDue)) {
        return undefined;
    }
    const shifted = shiftReminders(existing, oldDue, newDue);
    if (shifted.join(" ") === existing.join(" ")) {
        return undefined;
    }
    return formatOffsets(shifted);
}
