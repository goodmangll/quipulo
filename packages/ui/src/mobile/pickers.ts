import type { Priority } from "@quipulo/core/model/priority";
import { addDays, moveDueTo, toDateStr, today as todayOf } from "@quipulo/core/model/date";
/**
 * **Pure logic** for the detail page's four pickers (date / priority / list / repeat).
 *
 * This only computes "what value gets written on click", not how it looks — styling stays in the shell.
 * Split this way to allow TDD: the RN app isn't in the pnpm workspace and has no test runner.
 *
 * **No date/priority/repeat algorithm is reimplemented here**: everything forwards to @quipulo/core,
 * the single shared copy for plugin and App (a copied version would eventually disagree with the plugin).
 */
import { PRIORITY, priorityLabel } from "@quipulo/core/model/priority";
import { formatRule, fromPreset, parseRule, PRESETS } from "@quipulo/core/model/repeat";
import { INBOX_TITLE } from "../views/model";

/**
 * One item in a picker.
 *
 * `value === null` always means "clear this attribute"; callers delete the attribute rather than writing an empty string.
 */
export interface PickOption<T> {
    id: string;
    label: string;
    /** Subtitle, e.g. "10-13" for date options */
    hint?: string;
    value: T | null;
    current: boolean;
    /** Selecting it is pointless (e.g. clicking "Clear" when already empty) */
    disabled?: boolean;
}

/** Quick date options. `now` must be passed in, otherwise tests around midnight fail randomly. */
export function dueOptions(current: string | null, now: Date): PickOption<string>[] {
    const t = todayOf(now);
    const mk = (id: string, label: string, d: Date): PickOption<string> => ({
        id,
        label,
        hint: `${d.getMonth() + 1}-${d.getDate()}`,
        // Moving dates preserves time: all-day stays all-day, 18:00 stays 18:00, no date becomes all-day.
        // The semantics live in core's moveDueTo (shared with the PC panel and recurrence generation).
        value: moveDueTo(current, d),
        current: !!current && toDateStr(d) === current.slice(0, 8),
    });
    return [
        mk("today", "今天", t),
        mk("tomorrow", "明天", addDays(t, 1)),
        // "Next week" = 7 days later. No "next Monday" word games — plain language.
        mk("after", "后天", addDays(t, 2)),
        mk("nextweek", "下周", addDays(t, 7)),
        { id: "clear", label: "清除", value: null, current: false, disabled: !current },
    ];
}

/** Four priority levels (high / medium / low / none). "None" writes null, i.e. deletes the attribute. */
export function priorityOptions(current: Priority): PickOption<Priority>[] {
    const order: Priority[] = [PRIORITY.high, PRIORITY.medium, PRIORITY.low, PRIORITY.none];
    return order.map(p => ({
        id: p,
        label: priorityLabel(p),
        value: p === PRIORITY.none ? null : p,
        current: p === current,
    }));
}

/**
 * Recurrence presets.
 *
 * **Don't hand-write the rule table**: use core's `PRESETS` + `fromPreset(id, anchor)`.
 * A hand-written version broke in two ways:
 *   1. "Weekly" lost its anchor weekday — a Tuesday task recurred as "every Monday";
 *   2. It would inevitably drift from the PC panel's preset table (which uses the same core function).
 * `anchor` = the task's own due date, or today if it has none.
 */

/**
 * Normalize the stored rule to determine "which option is currently selected".
 *
 * Can't compare strings directly: attribute order may differ (`FREQ=WEEKLY;INTERVAL=1;BYDAY=TU`),
 * and literal comparison shows "weekly is set but not selected in the picker".
 */
function normalized(rule: string | null | undefined): string | null {
    const parsed = parseRule(rule);
    return parsed ? formatRule(parsed) : null;
}

export function repeatOptions(current: string | null, anchor: Date): PickOption<string>[] {
    const cur = normalized(current);
    const opts: PickOption<string>[] = PRESETS.map((p) => {
        const value = fromPreset(p.id, anchor);
        return { id: p.id, label: p.label, value, current: cur === value };
    });
    opts.push({ id: "clear", label: "清除", value: null, current: false, disabled: !current });
    return opts;
}

/**
 * Lists: existing lists in original order, with an "Inbox" item always last.
 *
 * The name comes from `INBOX_TITLE` — board empty columns, stats empty bucket and here must all agree.
 */
export function listOptions(current: string | null, lists: string[]): PickOption<string>[] {
    return [
        ...lists.map(l => ({ id: `list:${l}`, label: l, value: l, current: l === current })),
        { id: "list:none", label: INBOX_TITLE, value: null, current: !current },
    ];
}
