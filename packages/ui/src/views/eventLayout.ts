/**
 * Pure layout functions for calendar events: multi-day ranges, week/month bar lanes, week/day overlapping time-block lanes.
 *
 * Components only render the `gridColumn` / percentage widths computed here;
 * multi-day clipping, week start, cross-week splitting and overlapping-event side-by-side layout are all pinned in this layer.
 */

import type { ExternalEvent } from "./host";
import { addDaysStr, parseDate, toDateStr } from "@quipulo/core/model/date";

/** Dates an event covers (inclusive, all `yyyyMMdd`) */
export interface EventDayRange {
    startDay: string;
    endDay: string;
}

/**
 * Date range an event covers. `DTEND` is exclusive (for all-day events); missing/zero duration counts as 1 day;
 * timed events use the date of their end time; an end exactly at next-day 00:00 does not count as the next day.
 */
export function eventDayRange(ev: ExternalEvent): EventDayRange {
    const startDay = ev.start.slice(0, 8);
    if (ev.allDay) {
        const endDayExclusive = ev.end?.slice(0, 8) || startDay;
        if (endDayExclusive <= startDay) {
            return { startDay, endDay: startDay };
        }
        const last = addDaysStr(endDayExclusive, -1);
        return { startDay, endDay: last < startDay ? startDay : last };
    }
    const end = parseDate(ev.end || ev.start);
    if (!end) {
        return { startDay, endDay: startDay };
    }
    let endDay = toDateStr(end);
    if (end.getHours() === 0 && end.getMinutes() === 0 && endDay > startDay) {
        endDay = addDaysStr(endDay, -1);
    }
    return { startDay, endDay: endDay < startDay ? startDay : endDay };
}

/** Every day an event covers (`yyyyMMdd`); capped at 366 days to prevent infinite loops on dirty data */
export function eventDays(ev: ExternalEvent): string[] {
    const { startDay, endDay } = eventDayRange(ev);
    const out: string[] = [];
    let cur = startDay;
    for (let i = 0; i < 366 && cur <= endDay; i++) {
        out.push(cur);
        cur = addDaysStr(cur, 1);
    }
    return out;
}

export interface BarPlacement {
    event: ExternalEvent;
    /** Starting column in the days array (0-based) */
    startCol: number;
    /** Number of columns spanned */
    span: number;
    /** Vertical lane (0-based) */
    lane: number;
    /** Event started before this week / continues after this week */
    continuesBefore: boolean;
    continuesAfter: boolean;
}

/**
 * Lay out a set of events into consecutive date columns (7 per week view / 7 per month-view week).
 *
 * Multi-day events crossing weeks appear as a segment in each week (`continuesBefore/After` marks clipping),
 * and overlapping events in the same week are automatically assigned different lanes.
 */
export function layoutRangeBars(
    days: string[],
    events: ExternalEvent[],
    opts: { allDayOnly?: boolean } = {},
): BarPlacement[] {
    if (days.length === 0) {
        return [];
    }
    const first = days[0];
    const last = days[days.length - 1];
    const placed: Omit<BarPlacement, "lane">[] = [];
    for (const ev of events) {
        if (opts.allDayOnly && !ev.allDay) {
            continue;
        }
        const range = eventDayRange(ev);
        if (range.endDay < first || range.startDay > last) {
            continue;
        }
        let startCol = -1;
        for (let i = 0; i < days.length; i++) {
            if (days[i] >= range.startDay) {
                startCol = i;
                break;
            }
        }
        if (startCol < 0) {
            continue;
        }
        let endCol = -1;
        for (let i = days.length - 1; i >= 0; i--) {
            if (days[i] <= range.endDay) {
                endCol = i;
                break;
            }
        }
        if (endCol < startCol) {
            continue;
        }
        placed.push({
            event: ev,
            startCol,
            span: endCol - startCol + 1,
            continuesBefore: range.startDay < first,
            continuesAfter: range.endDay > last,
        });
    }
    placed.sort((a, b) => (a.startCol - b.startCol) || (b.span - a.span)
        || a.event.name.localeCompare(b.event.name, "zh") || a.event.id.localeCompare(b.event.id));
    const laneEnds: number[] = [];
    const out: BarPlacement[] = [];
    for (const item of placed) {
        const endCol = item.startCol + item.span - 1;
        let lane = laneEnds.findIndex(end => end < item.startCol);
        if (lane < 0) {
            lane = laneEnds.length;
            laneEnds.push(endCol);
        } else {
            laneEnds[lane] = endCol;
        }
        out.push({ ...item, lane });
    }
    return out;
}

export interface TimeBlock {
    id: string;
    /** Minutes into the day, 0..1440 */
    start: number;
    /** Minutes into the day; closed endpoint for lane layout (end is exclusive) */
    end: number;
}

export interface LaneInfo {
    lane: number;
    lanes: number;
}

/**
 * Overlapping time blocks on the same day → which lane each block takes and how many lanes total.
 * Non-overlapping blocks form their own group and always span the full row; only an overlapping group sits side by side.
 */
export function layoutLanes(blocks: TimeBlock[]): Map<string, LaneInfo> {
    const result = new Map<string, LaneInfo>();
    if (blocks.length === 0) {
        return result;
    }
    const sorted = blocks.map(b => (b.end > b.start ? b : { ...b, end: b.start + 15 }))
        .sort((a, b) => (a.start - b.start) || (b.end - a.end) || a.id.localeCompare(b.id));
    let cluster: TimeBlock[] = [];
    let clusterEnd = -1;

    const flush = (): void => {
        if (cluster.length === 0) {
            return;
        }
        const ends: number[] = [];
        const assigned: { id: string; lane: number }[] = [];
        for (const b of cluster) {
            let lane = ends.findIndex(end => end <= b.start);
            if (lane < 0) {
                lane = ends.length;
                ends.push(b.end);
            } else {
                ends[lane] = b.end;
            }
            assigned.push({ id: b.id, lane });
        }
        for (const a of assigned) {
            result.set(a.id, { lane: a.lane, lanes: ends.length });
        }
        cluster = [];
        clusterEnd = -1;
    };

    for (const block of sorted) {
        if (cluster.length > 0 && block.start >= clusterEnd) {
            flush();
        }
        cluster.push(block);
        clusterEnd = Math.max(clusterEnd, block.end);
    }
    flush();
    return result;
}
