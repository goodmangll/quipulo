/**
 * Task field patch layer: **user changes a field → which attribute to write**.
 *
 * Pure functions, no DOM, no SiYuan API; components only pass the return value to `setBlockAttrs`.
 * Goal: move all field "decisions" somewhere testable.
 */

import type { Priority } from "@quipulo/core/model/priority";
import type { PresetId } from "@quipulo/core/model/repeat";
import { ATTR } from "@quipulo/core/model/attrs";
import { addDays, isAllDay, moveDueTo, parseDate } from "@quipulo/core/model/date";
import { priorityAttr } from "@quipulo/core/model/priority";
import { formatOffsets, offsetToAbsolute, parseOffsets, shiftedRemindValue } from "@quipulo/core/model/remind";
import { fromPreset } from "@quipulo/core/model/repeat";

export type Attrs = Record<string, string>;

export type Patch = Record<string, string>;

/**
 * Shift reminders along with date changes — `patchDue` and `patchRange` **share this logic**.
 *
 * These paths used to be separate, so "quick buttons shifted reminders, typing a date didn't".
 * That duplication must not appear a third time.
 *
 * @param patch  Updated in place with the remind key
 * @param attrs  Current task attributes (reminder offsets read from `custom-quipulo-remind`)
 * @param oldDue Due date before the change
 * @param newDue Due date after the change (empty string = cleared)
 */
function withShiftedRemind(patch: Patch, attrs: Attrs, oldDue: string | undefined, newDue: string): Patch {
    const shifted = shiftedRemindValue(attrs[ATTR.remind], oldDue, newDue);
    if (shifted !== undefined) {
        patch[ATTR.remind] = shifted;
    }
    return patch;
}

// ── Dates ────────────────────────────────────────────────────────────────────

export type DueKind = "today" | "tomorrow" | "dayAfter" | "nextWeek" | "clear";

/**
 * Date patch. **Preserves the original shape**: all-day in, all-day out; timed in, timed out.
 * Existing reminders shift by the due-date delta (see `shiftReminders`).
 */
export function patchDue(attrs: Attrs, kind: DueKind, now: Date): Patch {
    const old = attrs[ATTR.due];
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = kind === "today" ? base
        : kind === "tomorrow" ? addDays(base, 1)
            : kind === "dayAfter" ? addDays(base, 2)
                : kind === "nextWeek" ? addDays(base, 7)
                    : base;

    const value = kind === "clear"
        ? ""
        : moveDueTo(old, target); // Shared with the App detail page and recurrence generation

    return withShiftedRemind({ [ATTR.due]: value }, attrs, old, value);
}

/**
 * Time range: sets start and due together (shared by the task edit dialog and calendar time blocks).
 *
 * **Must shift reminders like `patchDue`** — reminders store absolute times;
 * if the due date changes while reminders don't, the user's "1 day before, 09:00" becomes meaningless.
 * This was once missed: quick buttons shifted, typed dates didn't.
 */
export function patchRange(attrs: Attrs, start: string, due: string): Patch {
    const oldDue = attrs[ATTR.due];
    const newDue = (due ?? "").trim();
    return withShiftedRemind(
        { [ATTR.start]: (start ?? "").trim(), [ATTR.due]: newDue },
        attrs, oldDue, newDue,
    );
}

/** Default time added when turning off all-day */
const DEFAULT_TIME = "0900";

/**
 * All-day toggle.
 *
 * "All-day" is not a separately stored field — **it is the shape of due**: 8 digits = all-day, 12 digits = timed.
 * So this only converts shape: on → strip time; off → add `DEFAULT_TIME`.
 *
 * **Reminders stay put**: the date didn't change, only the time shape. Calling shiftReminders here
 * would turn a 14:30 due into all-day, compute a -14.5h offset, and move all reminders to the previous day.
 */
export function patchAllDay(attrs: Attrs, allDay: boolean): Patch {
    const patch: Patch = {};
    for (const key of [ATTR.due, ATTR.start]) {
        const v = attrs[key];
        if (!v) {
            continue;
        }
        if (allDay) {
            patch[key] = v.slice(0, 8);
        } else if (isAllDay(v)) {
            patch[key] = v.slice(0, 8) + DEFAULT_TIME;
        }
    }
    return patch;
}

// ── Priority ─────────────────────────────────────────────────────────────────

export function patchPriority(level: Priority): Patch {
    return { [ATTR.pri]: priorityAttr(level) ?? "" };
}

// ── Reminders ────────────────────────────────────────────────────────────────

export interface RemindPreset {
    id: string;
    labelKey: "remind.preset.at0" | "remind.preset.d1" | "remind.preset.d2" | "remind.preset.d3"
        | "remind.preset.w1" | "remind.preset.m5" | "remind.preset.ontime";
    /** Offset syntax relative to due, see model/remind */
    offset: string;
}

export const REMIND_PRESETS: RemindPreset[] = [
    { id: "at0", labelKey: "remind.preset.at0", offset: "0d09:00" },
    { id: "d1", labelKey: "remind.preset.d1", offset: "-1d09:00" },
    { id: "d2", labelKey: "remind.preset.d2", offset: "-2d09:00" },
    { id: "d3", labelKey: "remind.preset.d3", offset: "-3d09:00" },
    { id: "w1", labelKey: "remind.preset.w1", offset: "-1w09:00" },
    { id: "m5", labelKey: "remind.preset.m5", offset: "-5m" },
    { id: "ontime", labelKey: "remind.preset.ontime", offset: "0" },
];

/** Preset reminder: expands relative to due into an absolute time and merges into the list. Returns null without due (UI prompts). */
export function patchRemindPreset(attrs: Attrs, presetId: string): Patch | null {
    const due = attrs[ATTR.due];
    if (!due) {
        return null;
    }
    const preset = REMIND_PRESETS.find(p => p.id === presetId);
    if (!preset) {
        return null;
    }
    const at = offsetToAbsolute(due, preset.offset);
    if (!at) {
        return null;
    }
    return withRemind(attrs, list => [...list, at]);
}

/** Custom absolute time: merge into the list */
export function patchRemindAdd(attrs: Attrs, at: string): Patch | null {
    if (!/^\d{8}(?:\d{4})?$/.test((at ?? "").trim())) {
        return null;
    }
    return withRemind(attrs, list => [...list, at.trim()]);
}

/** Remove one */
export function patchRemindRemove(attrs: Attrs, at: string): Patch {
    return withRemind(attrs, list => list.filter(x => x !== at));
}

/** Clear all */
export function patchRemindClear(): Patch {
    return { [ATTR.remind]: "" };
}

function withRemind(attrs: Attrs, fn: (list: string[]) => string[]): Patch {
    const list = fn(parseOffsets(attrs[ATTR.remind]));
    const uniq = [...new Set(list)].sort();
    return { [ATTR.remind]: formatOffsets(uniq) };
}

// ── Recurrence ───────────────────────────────────────────────────────────────

/** Preset recurrence. anchor uses current due; today if no due. */
export function patchRepeatPreset(attrs: Attrs, id: PresetId, now: Date): Patch {
    const anchor = parseDate(attrs[ATTR.due]) ?? now;
    return { [ATTR.repeat]: fromPreset(id, anchor) };
}

export function patchRepeatClear(): Patch {
    return { [ATTR.repeat]: "" };
}

// ── List / abandon ───────────────────────────────────────────────────────────

export function patchList(name: string | null): Patch {
    const v = (name ?? "").trim();
    return { [ATTR.list]: v };
}

export function patchAbandon(on: boolean): Patch {
    return { [ATTR.abandoned]: on ? "1" : "" };
}
