/**
 * Recurring task recurrence: from a completed task -> what the next incomplete task looks like.
 *
 * **Pure function**: touches no SiYuan API or DOM; only computes "what the new task's
 * attributes should be". Actual write-back (create document + write attributes) is in the
 * task operation layer (`packages/siyuan-client/src/taskOps.ts`).
 *
 * On RRULE anchor: **no extra "series start date" needs storing**.
 * Each generated due is itself an occurrence, so using it as the anchor keeps the phase
 * correct forever — biweekly `INTERVAL=2` does not drift (9/25 -> 10/9 -> 10/23). One
 * fewer attribute.
 */

import type { Priority } from "./priority";
import type { RepeatRule } from "./repeat";
import { moveDueTo, parseDate } from "./date";
import { shiftReminders } from "./remind";
import { formatRule, nextOccurrence } from "./repeat";

export interface RepeatTaskMeta {
    /** Current task's due date */
    due?: string;
    /** Current task's start time */
    start?: string;
    /** Current task's reminders (absolute times) */
    remind: string[];
    /** Recurrence rule; null means not a recurring task */
    repeat: RepeatRule | null;
    /** `due` (recur from due date, default) or `done` (recur from completion date) */
    repeatFrom?: string;
    list?: string;
    pri: Priority;
}

export interface NextRepeatTask {
    /** Next task's due date */
    due?: string;
    /** Next task's start time */
    start?: string;
    /** Next task's reminders (shifted by delta) */
    remind: string[];
    /** Updated RRULE (COUNT decremented) */
    repeat: string;
}

/** Date -> local 00:00 of that day (recurrence is day-based; time is restored later) */
function toDay(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Date string -> local Date at year/month/day (time dropped; recurrence is day-based) */
function dayOf(v: string | undefined, fallback: Date): Date {
    const d = parseDate(v);
    if (!d) {
        return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
    }
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Recur. Returning null means **the series has ended** (no rule / UNTIL passed / COUNT
 * exhausted / no next occurrence found).
 *
 * `doneAt` is this completion's time, used only when `repeatFrom === "done"`.
 */
export function nextRepeatTask(meta: RepeatTaskMeta, doneAt: Date): NextRepeatTask | null {
    const rule = meta.repeat;
    if (!rule || typeof rule !== "object" || typeof rule.freq !== "string") {
        return null;
    }

    const dueDate = parseDate(meta.due);
    const anchor = dueDate ?? doneAt;
    const from = meta.repeatFrom === "done" ? doneAt : (dueDate ?? doneAt);

    // Note: must use `from` itself here, not fall back to meta.due —
    // otherwise repeatFrom="done" would be silently ignored (that was once the bug; tests caught it)
    const next = nextOccurrence(rule, toDay(from), toDay(anchor));
    if (!next) {
        return null;
    }

    // Preserve the original due's "shape": all-day stays all-day, timed stays timed.
    // * Go through `core/date.ts`'s `moveDueTo` instead of `slice(8, 12)` here —
    //   that was a second implementation of the same semantic, and either fix would miss
    //   the other (panel, reminder, and recurrence must share one "change date, keep time" rule).
    const nextDue = moveDueTo(meta.due, next);

    // Shift start / remind by the same delta as due
    const oldDay = dayOf(meta.due, from);
    const newDay = dayOf(nextDue, next);
    const shift = (v: string): string => {
        const d = parseDate(v);
        if (!d) {
            return v;
        }
        const deltaMin = Math.round((newDay.getTime() - oldDay.getTime()) / 60000);
        const t = new Date(d.getTime() + deltaMin * 60000);
        const pad = (n: number): string => String(n).padStart(2, "0");
        return `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}${pad(t.getHours())}${pad(t.getMinutes())}`;
    };

    const nextRule: RepeatRule = { ...rule };
    if (typeof rule.count === "number") {
        nextRule.count = rule.count - 1;
    }

    return {
        due: nextDue,
        start: meta.start ? shift(meta.start) : undefined,
        // Without a current due we cannot know "how far before", so keep unchanged (known limitation, noted in tests)
        remind: meta.due ? shiftReminders(meta.remind ?? [], meta.due, nextDue) : [...(meta.remind ?? [])],
        repeat: formatRule(nextRule),
    };
}
