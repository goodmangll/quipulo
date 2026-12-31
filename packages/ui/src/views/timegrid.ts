/**
 * Pure logic for week / day views: week grid, time parsing, splitting each day into "timed / all-day".
 *
 * All pure functions — timezone, month-crossing and year-crossing edges are pinned in this layer; components only render.
 */

import type { Locale } from "@quipulo/i18n";
import type { ViewTask } from "./model";
import { addDays, parseDate, toDateStr } from "@quipulo/core/model/date";
import { formatDayHeading, formatWeekdayShort, formatWeekRange } from "@quipulo/i18n";
import { gridRange, monthGrid, monthLabel, shiftMonth } from "./calendar";
import { minutesOfStamp, taskDays, toDay } from "./model";

/** Week start day: 0 = Sunday, 1 = Monday (default in China) */
export type WeekStart = 0 | 1;

/** `yyyyMMddHHmm` → minutes into the day; all-day (8 digits) or invalid values return null */
export function minutesOf(due: string | null): number | null {
    const s = (due ?? "").trim();
    if (!/^\d{12}$/.test(s)) {
        return null;
    }
    const h = Number(s.slice(8, 10));
    const m = Number(s.slice(10, 12));
    return h < 24 && m < 60 ? h * 60 + m : null;
}

/**
 * Time axis tick labels: `00:00` … `23:00`
 *
 * Observed on real devices: the component used to write `h > 0 ? ... : ""`, leaving **the 00:00 row with no label**,
 * so the time axis looked like it was missing a cell. A tick is a tick — every cell needs its own name.
 */
export function hourLabel(hour: number): string {
    return `${String(hour).padStart(2, "0")}:00`;
}

/** Whether the task carries a timed start or due (otherwise it is an all-day task). */
export function isTimedTask(task: ViewTask): boolean {
    return minutesOf(task.start) !== null || minutesOf(task.due) !== null;
}

/** Tasks overlapping this day that have a time, sorted ascending by time (same time sorted by title for stability) */
export function timedTasksOf(tasks: ViewTask[], day: string): ViewTask[] {
    return tasks
        .filter(t => taskDays(t).includes(day) && isTimedTask(t))
        .sort((a, b) => {
            const am = minutesOf(a.start) ?? minutesOf(a.due) ?? 0;
            const bm = minutesOf(b.start) ?? minutesOf(b.due) ?? 0;
            return am !== bm ? am - bm : a.title.localeCompare(b.title, "zh");
        });
}

/** Tasks overlapping this day that are all-day (no time) */
export function allDayTasksOf(tasks: ViewTask[], day: string): ViewTask[] {
    return tasks.filter(t => taskDays(t).includes(day) && !isTimedTask(t));
}

/** Task start/end minutes on one day of its span; cross-day tasks are clipped to [0, 24h) per day. */
export function taskRangeOnDay(task: ViewTask, day: string): { start: number; end: number } {
    const startDay = toDay(task.start) ?? task.day;
    const dueDay = task.day ?? startDay;
    if (startDay && dueDay && startDay < dueDay) {
        if (day === startDay) {
            return { start: minutesOfStamp(task.start) ?? 0, end: 24 * 60 };
        }
        if (day === dueDay) {
            const end = minutesOf(task.due);
            return { start: 0, end: end !== null && end > 0 ? end : 24 * 60 };
        }
        return { start: 0, end: 24 * 60 };
    }
    const due = minutesOf(task.due);
    const start = task.start && task.start.slice(0, 8) === day ? minutesOfStamp(task.start) : null;
    if (start !== null) {
        const end = due !== null && due > start ? due : Math.min(24 * 60, start + 30);
        return { start, end };
    }
    const base = due ?? 0;
    return { start: base, end: Math.min(24 * 60, base + 30) };
}

/** The week containing a day (inclusive, 7 days) */
export function weekDays(anchor: string, weekStart: WeekStart): string[] {
    const d = parseDate(anchor);
    if (!d) {
        return [];
    }
    const offset = (d.getDay() - weekStart + 7) % 7;
    const start = addDays(d, -offset);
    return Array.from({ length: 7 }, (_, i) => toDateStr(addDays(start, i)));
}

/** Week title: compressed when in one month like `October 5 – 11, 2026`, both ends spelled out across months */
export function weekLabel(days: string[], locale: Locale = "zh_CN"): string {
    return formatWeekRange(days, locale);
}

/* ────────────────────────────────────────────────────────────────────────────
 * Unified abstraction for the three views (month / week / day) — query range, paging, titles all converge here.
 * Components only care which layout to render.
 * ──────────────────────────────────────────────────────────────────────────── */

export type CalView = "month" | "week" | "day";

/** Date range a view currently needs to query (start inclusive, end exclusive) */
export function rangeForView(view: CalView, anchor: string, weekStart: WeekStart): { from: string; to: string } {
    if (view === "month") {
        return gridRange(monthGrid(anchor, weekStart));
    }
    if (view === "week") {
        const days = weekDays(anchor, weekStart);
        const last = days[days.length - 1];
        const d = parseDate(last);
        return { from: days[0], to: d ? toDateStr(addDays(d, 1)) : last };
    }
    const d = parseDate(anchor);
    return { from: anchor, to: d ? toDateStr(addDays(d, 1)) : anchor };
}

/** Paging: month via shiftMonth (with end-of-month clamping), week ±7 days, day ±1 day */
export function shiftView(view: CalView, anchor: string, delta: number): string {
    if (view === "month") {
        return shiftMonth(anchor, delta);
    }
    const d = parseDate(anchor);
    if (!d) {
        return anchor;
    }
    return toDateStr(addDays(d, view === "week" ? delta * 7 : delta));
}

/** View title: month → `October 2026`; week → range; day → `October 10, 2026 · Sat` */
export function viewLabel(view: CalView, anchor: string, weekStart: WeekStart, locale: Locale = "zh_CN"): string {
    if (view === "month") {
        return monthLabel(anchor, locale);
    }
    if (view === "week") {
        return weekLabel(weekDays(anchor, weekStart), locale);
    }
    return formatDayHeading(anchor, locale);
}

/** `yyyyMMdd` → localized short weekday, e.g. `Mon` / `Sat` */
export function weekdayShort(day: string, locale: Locale = "zh_CN"): string {
    return formatWeekdayShort(day, locale);
}
