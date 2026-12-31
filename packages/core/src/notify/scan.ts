/**
 * Scan the library -> events pending push.
 *
 * Due checks use **string comparison**: lexicographic order of `yyyyMMddHHmm` equals
 * chronological order, so there is no need to parse into Date or handle time zones.
 */

import type { RemindEvent, TaskRow } from "./types";
import { parsePriority } from "../model/priority";

export type { RemindEvent, TaskRow } from "./types";

/** Accept only `yyyyMMddHHmm`; anything else is treated as absent */
const AT_RE = /^\d{12}$/;

export function parseRemindList(raw: string | null | undefined): string[] {
    if (typeof raw !== "string") {
        return [];
    }
    return raw.split(/[\s,]+/).map(x => x.trim()).filter(x => AT_RE.test(x));
}

/**
 * Select events that are "due and not yet pushed".
 *
 * - `now` / `cursor` are both `yyyyMMddHHmm`
 * - The range is **(cursor, now]**: `cursor` is the last pushed time, and including it
 *   would push duplicates
 *
 * Results are sorted by `remindAt` ascending (tie-broken by blockId) for stable push order.
 */
export function dueEvents(
    tasks: TaskRow[],
    now: string,
    cursor: string,
): RemindEvent[] {
    const out: RemindEvent[] = [];
    for (const t of tasks ?? []) {
        for (const at of parseRemindList(t.remind)) {
            if (at <= now && at > cursor) {
                out.push({
                    blockId: t.id,
                    title: t.title ?? "",
                    remindAt: at,
                    due: t.due || undefined,
                    pri: parsePriority(t.pri),
                    list: t.list || undefined,
                });
            }
        }
    }
    out.sort((a, b) => a.remindAt.localeCompare(b.remindAt) || a.blockId.localeCompare(b.blockId));
    return out;
}

/**
 * Advance the cursor to "the maximum time among pushed events".
 *
 * **Do not advance with `now`**: if the local clock moves backward, `now` is less than
 * the previous `cursor`, making `(cursor, now]` empty or negative and permanently
 * dropping reminders in between. Advancing only to actually-pushed times risks at worst
 * one duplicate push, which is safer than dropping.
 */
export function advanceCursor(cursor: string, events: RemindEvent[]): string {
    let max = cursor;
    for (const e of events ?? []) {
        if (e.remindAt > max) {
            max = e.remindAt;
        }
    }
    return max;
}

/** Parse `yyyyMMddHHmm` local time to ms, or null when invalid. */
function stampMs(v: string): number | null {
    if (!/^\d{12}$/.test(v)) {
        return null;
    }
    const y = Number(v.slice(0, 4));
    const mo = Number(v.slice(4, 6));
    const d = Number(v.slice(6, 8));
    const h = Number(v.slice(8, 10));
    const mi = Number(v.slice(10, 12));
    const t = new Date(y, mo - 1, d, h, mi).getTime();
    return Number.isFinite(t) ? t : null;
}

/**
 * Whether a persisted cursor is so old that replaying every missed reminder would flood
 * channels (e.g. SiYuan was closed for days). In that case the daemon skips the backlog
 * and advances the cursor to now.
 */
export function isStaleCursor(cursor: string, now: string, maxGapMs = 60 * 60 * 1000): boolean {
    const c = stampMs(cursor);
    const n = stampMs(now);
    return c !== null && n !== null && n - c > maxGapMs;
}
