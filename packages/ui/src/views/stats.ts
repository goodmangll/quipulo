/**
 * Pure logic for the stats view: date axis, zero-filling, bar chart geometry, distribution SQL.
 *
 * Charts **deliberately avoid a chart library** — bars are drawn with inline SVG only.
 * Reason: this plugin ships and runs alongside SiYuan, so every chart library adds upgrade burden;
 * all we draw is "N days of bars", using less than 1% of a library.
 */

import { addDays, parseDate, toDateStr } from "@quipulo/core/model/date";
import { INBOX_TITLE } from "./model";
import { attr, openTasksWhere, TASK_MARK } from "./query";

/** Date axis for the last N days, earliest to latest, ending with today */
export function recentDays(today: string, n: number): string[] {
    const base = parseDate(today);
    if (!base) {
        return [];
    }
    const out: string[] = [];
    for (let i = n - 1; i >= 0; i--) {
        out.push(toDateStr(addDays(base, -i)));
    }
    return out;
}

export interface SeriesPoint {
    day: string;
    value: number;
}

/**
 * Spread "raw rows grouped by day" across the full date axis, filling missing days with 0.
 *
 * Without zero-filling, line/bar charts would break on empty days — and "no work that day" is itself important information.
 */
export function fillSeries(
    rows: { d: string; c: number }[],
    days: string[],
): SeriesPoint[] {
    const map = new Map<string, number>();
    for (const r of rows) {
        // May be 8 digits or 12 digits with time; take the first 8 uniformly
        const key = (r.d ?? "").slice(0, 8);
        map.set(key, (map.get(key) ?? 0) + (r.c ?? 0));
    }
    return days.map(day => ({ day, value: map.get(day) ?? 0 }));
}

export interface Bar {
    x: number;
    w: number;
    h: number;
}

/** Bar chart geometry: equal widths, heights normalized to max. All zeros → all heights 0 (no division by zero). */
export function barLayout(values: number[], width: number, height: number): Bar[] {
    const n = values.length;
    if (n === 0) {
        return [];
    }
    const max = Math.max(...values);
    const w = width / n;
    return values.map((v, i) => ({
        x: i * w,
        w,
        h: max > 0 ? (v / max) * height : 0,
    }));
}

/** Distribution by list */
export function listDistSql(): string {
    // Empty list = Inbox: uses the **same constant** as board empty columns (`INBOX_TITLE`)
    return `select coalesce(nullif(${attr("list")}, ''), '${INBOX_TITLE}') as name, count(*) as c
from blocks b
where ${openTasksWhere()}
group by name
order by c desc`;
}

/** Distribution by priority */
export function priorityDistSql(): string {
    return `select coalesce(${attr("pri")}, '0') as p, count(*) as c
from blocks b
where ${openTasksWhere()}
group by p
order by p asc`;
}

/**
 * The "is a task" condition — same criterion as `views/query`'s `openTasksWhere`:
 * **document (`type='d'`) + task mark**.
 *
 * ⚠️ This used to be `b.type='i' and b.subtype='t'` (**list item**) — the "task = list item" era.
 * After the model changed to "task = document", all queries in `views/query` were updated,
 * but these two trend SQLs were missed, so both trend charts **never drew a single bar**.
 *
 * Real-device scene: just created 13 tasks with the "one line" input, yet stats still said
 * "no tasks created in the last 14 days"; querying the DB confirmed all 13 were `type='d'` with zero `type='i'`.
 *
 * So this explicitly reuses the same criterion and converges "is a task" into one place —
 * otherwise the next model change will be missed again.
 */
function taskWhere(): string {
    return `b.type='d'
  and exists (select 1 from attributes a where a.block_id=b.id and a.name='${TASK_MARK}' and a.value='1')`;
}

/**
 * Completion trend: grouped by the date in `custom-quipulo-done`.
 *
 * The range is **end-exclusive** (consistent with views/query range semantics).
 */
export function doneTrendSql(from: string, to: string): string {
    return `select substr(${attr("done")}, 1, 8) as d, count(*) as c
from blocks b
where ${taskWhere()}
  and ${attr("done")} is not null and ${attr("done")} != ''
  and substr(${attr("done")}, 1, 8) >= '${from}'
  and substr(${attr("done")}, 1, 8) < '${to}'
group by d
order by d asc`;
}

/** Creation trend: grouped by block created date (counts tasks only, not plain documents) */
export function createdTrendSql(from: string, to: string): string {
    return `select substr(b.created, 1, 8) as d, count(*) as c
from blocks b
where ${taskWhere()}
  and substr(b.created, 1, 8) >= '${from}'
  and substr(b.created, 1, 8) < '${to}'
group by d
order by d asc`;
}

// ── Chart readability ────────────────────────────────────────────────────────

export interface Scale {
    /** Y-axis upper bound (not below the data maximum) */
    max: number;
    /** Tick values from 0 to max */
    ticks: number[];
}

/**
 * Y-axis scale.
 *
 * ## Why it's required
 *
 * The old chart had **only the bars**: a full-height bar could be 1 or 40;
 * two slightly different bars didn't tell you the difference. On real devices the stats page was
 * impossible to read numbers from — and reading numbers is the entire point of the page.
 *
 * ## Rule
 *
 * Choose the smallest sufficient step among 1 / 2 / 2.5 / 5 / 10 × 10^k, then round up to a whole multiple.
 * Counts are integers, so the step is **at least 1** — otherwise you get unreadable ticks like `0.25`.
 */
export function axisScale(values: number[], tickCount = 4): Scale {
    const max = Math.max(0, ...values.filter(v => Number.isFinite(v)));
    if (max <= 0) {
        return { max: 0, ticks: [0] };
    }
    const raw = max / Math.max(1, tickCount);
    const mag = 10 ** Math.floor(Math.log10(raw));
    const norm = raw / mag;
    const step = Math.max(1, (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag);
    const top = Math.ceil(max / step) * step;
    const ticks: number[] = [];
    for (let v = 0; v <= top + 1e-9; v += step) {
        ticks.push(Math.round(v * 100) / 100);
    }
    return { max: top, ticks };
}

export interface DayTick {
    /** Index in the date axis */
    i: number;
    day: string;
    /** `MM-DD` */
    label: string;
}

/**
 * X-axis ticks.
 *
 * Previously only the ends said "09-28" and "Today" — the 12 days between had no reference,
 * so answering "how many completed on Wednesday" meant counting cells yourself.
 */
export function axisTicks(days: string[], want = 5): DayTick[] {
    const n = days.length;
    if (n === 0) {
        return [];
    }
    if (n <= want) {
        return days.map((day, i) => ({ i, day, label: labelOf(day) }));
    }
    const out: DayTick[] = [];
    for (let k = 0; k < want; k++) {
        const i = Math.round((k * (n - 1)) / (want - 1));
        if (out.length > 0 && out[out.length - 1].i === i) {
            continue;
        }
        out.push({ i, day: days[i], label: labelOf(days[i]) });
    }
    return out;
}

function labelOf(day: string): string {
    return `${day.slice(4, 6)}-${day.slice(6, 8)}`;
}

export interface SeriesSummary {
    total: number;
    peak: number;
    /** Earliest day the peak occurs; null when all zero */
    peakDay: string | null;
    allZero: boolean;
}

/**
 * Summary of one series.
 *
 * The title already had the "total", but not "which day was busiest / what's the daily peak" —
 * peak and peak day are the handles for reading a trend.
 */
export function seriesSummary(points: SeriesPoint[]): SeriesSummary {
    let total = 0;
    let peak = 0;
    let peakDay: string | null = null;
    for (const p of points) {
        total += p.value;
        // Ties keep the earliest day — predictable, no hidden "prefer latest" rule
        if (p.value > peak) {
            peak = p.value;
            peakDay = p.day;
        }
    }
    return { total, peak, peakDay, allZero: total === 0 };
}
