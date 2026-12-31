/**
 * Pure calendar logic: month grid, month shifting, titles.
 *
 * Calendars are a hotbed of boundary bugs (year rollover, leap years, the 31st moving into a 30-day month…),
 * so none of this goes in components — all pure functions + unit tests.
 */

import type { Locale } from "@quipulo/i18n";
import type { ViewTask } from "./model";
import { moveDueTo, parseDate } from "@quipulo/core/model/date";
import { formatMonthYear, weekdayHeadersByLocale } from "@quipulo/i18n";
import { addMinutes, minutesOfStamp, taskDays, toDay } from "./model";

/** Header: starts on Monday by default (Chinese convention), Sunday when `weekStart = 0`; locale decides language */
export function weekdayHeaders(weekStart: 0 | 1 = 1, locale: Locale = "zh_CN"): readonly string[] {
    return weekdayHeadersByLocale(weekStart, locale);
}

/** Always 6 rows — varying row count per month makes the whole grid jump */
const ROWS = 6;

export interface GridCell {
    /** `yyyyMMdd` */
    day: string;
    /** Whether it belongs to the displayed month (others are dimmed) */
    inMonth: boolean;
}

const pad = (n: number): string => String(n).padStart(2, "0");
const fmt = (d: Date): string => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;

/** Get midnight of a day, avoiding DST / time-of-day interference with arithmetic */
function atMidnight(y: number, m: number, d: number): Date {
    return new Date(y, m, d);
}

/**
 * Month grid. The anchor can be any day in that month.
 *
 * The start backs up to the **week start of the week containing the 1st** (Monday by default, Sunday when `weekStart = 0`),
 * then lays out 6×7 consecutive days.
 */
export function monthGrid(anchor: string, weekStart: 0 | 1 = 1): GridCell[][] {
    const y = Number(anchor.slice(0, 4));
    const m = Number(anchor.slice(4, 6)) - 1;
    const first = atMidnight(y, m, 1);

    // JS getDay(): 0=Sunday. Convert to "days from week start"
    const offset = (first.getDay() - weekStart + 7) % 7;
    const start = atMidnight(y, m, 1 - offset);

    const cells: GridCell[][] = [];
    for (let r = 0; r < ROWS; r++) {
        const row: GridCell[] = [];
        for (let c = 0; c < 7; c++) {
            const d = atMidnight(start.getFullYear(), start.getMonth(), start.getDate() + r * 7 + c);
            row.push({ day: fmt(d), inMonth: d.getMonth() === m && d.getFullYear() === y });
        }
        cells.push(row);
    }
    return cells;
}

/**
 * Shift months. The anchor day **clamps to the last day of the target month** instead of overflowing.
 *
 * Otherwise: 1/31 plus one month → JS `new Date(2026, 1, 31)` becomes 3/3,
 * so clicking "next month" skips February entirely.
 */
export function shiftMonth(anchor: string, delta: number): string {
    const y = Number(anchor.slice(0, 4));
    const m = Number(anchor.slice(4, 6)) - 1;
    const d = Number(anchor.slice(6, 8));

    const target = new Date(y, m + delta, 1);
    const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    return fmt(atMidnight(target.getFullYear(), target.getMonth(), Math.min(d, lastDay)));
}

/** `yyyyMMdd` → localized month-and-year label, e.g. `September 2026` */
export function monthLabel(anchor: string, locale: Locale = "zh_CN"): string {
    return formatMonthYear(anchor, locale);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Calendar view data fetching and filtering — also all pure functions.
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Date range covered by the grid, **start inclusive, end exclusive** (last cell +1 day).
 *
 * Queries use this range: an exclusive end includes the last cell exactly without one extra day.
 * This used to live in the component (untested); extracted because its boundaries (year rollover, month-end +1)
 * are exactly where bugs happen.
 */
export function gridRange(grid: GridCell[][]): { from: string; to: string } {
    const flat = grid.flat();
    const first = flat[0].day;
    const last = flat[flat.length - 1].day;
    const y = Number(last.slice(0, 4));
    const m = Number(last.slice(4, 6));
    const d = Number(last.slice(6, 8)) + 1;
    return { from: first, to: fmt(new Date(y, m - 1, d)) };
}

/** Whether a day belongs to `anchor`'s month (compare the first 6 digits, year+month) */
export function isInMonth(day: string, anchor: string): boolean {
    return day.slice(0, 6) === anchor.slice(0, 6);
}

/**
 * Task count for this month — only the anchor's month; leading/trailing cells from other months don't count.
 *
 * The header used to show the "all open tasks" total, making users think "there are N tasks but none drawn".
 */
export function monthTaskCount(tasks: ViewTask[], anchor: string): number {
    return tasks.filter(t => taskDays(t).some(day => isInMonth(day, anchor))).length;
}

/** Overdue and not done, ascending by due date (earliest first) */
export function overdueTasks(tasks: ViewTask[]): ViewTask[] {
    return tasks
        .filter(t => t.overdue)
        .sort((a, b) => (a.day ?? "").localeCompare(b.day ?? ""));
}

/** Add days to an `yyyyMMdd` day string (calendar-local helper). */
export function shiftDay(day: string, delta: number): string {
    const d = parseDate(day);
    if (!d) {
        return day;
    }
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
    const pad = (n: number): string => String(n).padStart(2, "0");
    return `${x.getFullYear()}${pad(x.getMonth() + 1)}${pad(x.getDate())}`;
}

function dayDiff(from: string, to: string): number {
    const a = parseDate(from);
    const b = parseDate(to);
    if (!a || !b) {
        return 0;
    }
    return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86_400_000);
}

/** Move a task to another day (and optionally a time-grid minute), preserving multi-day spans. */
export function moveTaskToDay(task: Pick<ViewTask, "start" | "due" | "day">, day: string, minutes: number | null): { start: string | null; due: string } {
    const startDay = toDay(task.start) ?? toDay(task.due);
    const dueDay = toDay(task.due) ?? startDay;
    const spanDays = startDay && dueDay && startDay < dueDay ? dayDiff(startDay, dueDay) : 0;
    if (minutes !== null) {
        const sMin = minutesOfStamp(task.start);
        const dMin = minutesOfStamp(task.due);
        const duration = sMin !== null && dMin !== null && dMin > sMin ? dMin - sMin : 30;
        const nextStart = addMinutes(`${day}0000`, minutes);
        if (spanDays > 0 && task.due && task.due.length >= 12) {
            const dueDate = parseDate(shiftDay(day, spanDays));
            return { start: nextStart, due: dueDate ? moveDueTo(task.due, dueDate) : task.due };
        }
        return { start: nextStart, due: addMinutes(nextStart, duration) };
    }
    const dueShift = dueDay && dueDay !== day ? dayDiff(dueDay, day) : 0;
    const newStartDay = task.start && startDay ? shiftDay(startDay, dueShift) : null;
    const newStartDate = newStartDay ? parseDate(newStartDay) : null;
    const newDueDate = parseDate(day);
    if ((task.start && task.start.length >= 12) || (task.due && task.due.length >= 12)) {
        return {
            start: task.start && newStartDate ? moveTaskToDate(task.start, newStartDate) : null,
            due: task.due && newDueDate ? moveTaskToDate(task.due, newDueDate) : day,
        };
    }
    return { start: newStartDay, due: day };
}

function moveTaskToDate(stamp: string, date: Date): string {
    const d = parseDate(stamp);
    if (!d) {
        return stamp;
    }
    const x = new Date(date.getFullYear(), date.getMonth(), date.getDate(), d.getHours(), d.getMinutes());
    const pad = (n: number): string => String(n).padStart(2, "0");
    return `${x.getFullYear()}${pad(x.getMonth() + 1)}${pad(x.getDate())}${pad(x.getHours())}${pad(x.getMinutes())}`;
}

/**
 * Resize the end of a timed task on a day. Cross-day tasks can only be resized on their
 * due day and keep their original start; returns null when not applicable.
 */
export function resizeTaskOnDay(task: Pick<ViewTask, "start" | "due" | "day">, day: string, startMinutes: number, endMinutes: number): { start: string; due: string } | null {
    if (endMinutes <= startMinutes) {
        return null;
    }
    const startDay = toDay(task.start) ?? task.day;
    const dueDay = task.day ?? startDay;
    const crossDay = !!startDay && !!dueDay && startDay < dueDay;
    if (crossDay && day !== dueDay) {
        return null;
    }
    const start = crossDay && task.start ? task.start : addMinutes(`${day}0000`, startMinutes);
    const due = addMinutes(`${day}0000`, endMinutes);
    return { start, due };
}
