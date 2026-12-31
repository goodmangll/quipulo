/**
 * Input for creating a task, and the rules for turning it into block attributes.
 *
 * ## Why a separate module
 *
 * Creation originally accepted only `(title, due)`, so "create with priority / list" was
 * implemented separately in each UI layer (the input at the top of the list, the calendar
 * creation box, the panel), and the rules would inevitably diverge.
 * Now there is **only this one copy**: `newTaskAttrs` is the single answer to "how should
 * a new task's attributes be written".
 *
 * ## One hard rule: never write a single character for absent fields
 *
 * An empty string is **semantically meaningful** in SiYuan (`attrs.ts` notes: an explicit
 * empty string on a task block means "deleted"). So "write empty strings for unfilled
 * fields while we're at it" becomes a silent attribute wipe.
 * Timestamp fields are especially fatal — `done=""` and "not completed" are different in SQL.
 *
 * Note that state fields (`done` / `abandoned` / `spent` / `start` / `remind` / `pin` /
 * `repeatFrom`) are **not here**: a new task is necessarily incomplete, not abandoned, and
 * untimed; giving callers a way to pass them would only open wrong entry points.
 */

import type { Priority } from "./priority";
import type { QuickAdd } from "./quickAdd";
import { ATTR } from "./attrs";
import { parseQuickAdd } from "./quickAdd";

export interface NewTask {
    title: string;
    /** `yyyyMMdd` (all-day) or `yyyyMMddHHmm` (with time) */
    due: string | null;
    /** Start time: `yyyyMMdd` (all-day) or `yyyyMMddHHmm`; optional, omitted = no start time */
    start?: string | null;
    priority?: Priority;
    /** List name; empty/blank means no list */
    list?: string;
    /** RRULE string */
    repeat?: string;
    /** SiYuan tags (without `#`) */
    tags?: string[];
    /** Creation-only: notebook id to place into; omitted = default task notebook */
    notebook?: string;
    /**
     * Creation-only per-task parent document override.
     * Omitted together with no notebook = follow the default task location in settings;
     * `null`/empty = notebook root; a document id = store under that document.
     */
    parentDocId?: string | null;
}

/**
 * Normalize user-entered subtask/create input: bare strings support the same quick-add
 * syntax as the main quick-capture dialog (`*date`, `!priority`, `~list`, `^repeat`, `#tag`).
 */
export function newTaskFromInput(input: NewTask | string, now: Date | string = new Date()): NewTask {
    if (typeof input !== "string") {
        return input;
    }
    return newTaskFrom(parseQuickAdd(input, now), null);
}

/**
 * Normalize: **a string is also a valid input** (equivalent to "title only").
 *
 * Keeps signature changes from silently creating a wrong name: a caller still passing a bare
 * title degrades to "title only" instead of supplying `undefined` fields.
 */
export function asNewTask(input: NewTask | string): NewTask {
    return typeof input === "string" ? { title: input, due: null } : input;
}

/**
 * A new task -> block attribute patch.
 *
 * The return value **always** includes `custom-quipulo-task = 1` (otherwise the block
 * does not count as a task in SQL); other fields appear only when present.
 */
export function newTaskAttrs(t: NewTask): Record<string, string> {
    const patch: Record<string, string> = { [ATTR.task]: "1" };

    if (t.due) {
        patch[ATTR.due] = t.due;
    }
    if (t.start) {
        patch[ATTR.start] = t.start;
    }
    // `none` means "unset" — writing it would add a fake bucket to the priority distribution
    if (t.priority && t.priority !== "none") {
        patch[ATTR.pri] = t.priority === "high" ? "1" : t.priority === "medium" ? "2" : "3";
    }
    const list = t.list?.trim();
    if (list) {
        patch[ATTR.list] = list;
    }
    if (t.repeat) {
        patch[ATTR.repeat] = t.repeat;
    }
    const tags = [...new Set((t.tags ?? []).map(x => x.trim()).filter(Boolean))];
    if (tags.length) {
        // SiYuan built-in attribute, no custom- prefix
        patch.tags = tags.join(",");
    }
    return patch;
}

/**
 * "One-liner" parse result -> creation input.
 *
 * ## Why this mapping lives in core
 *
 * There are two "quick capture" entry points: the desktop quick input and mobile quick
 * capture. They parse into the same thing (`QuickAdd`), so there must also be only one way
 * to turn it into a new task — otherwise "does the Chinese tomorrow token count" would have three different
 * answers across three entry points.
 *
 * Two rules:
 * 1. **User-specified values win; fallback applies only when absent** (`fallbackDue` is the
 *    default date from list semantics: the "Today" list -> today). Typing the Chinese next-Monday token inside
 *    "Today" should of course follow the user.
 * 2. **Never write empty values** (empty list / repeat become `undefined`, not `""`) — an
 *    empty string is **semantically meaningful** in SiYuan attributes (see `attrs.ts`:
 *    explicit empty string means "deleted"), so writing it casually is a silent wipe.
 */
export function newTaskFrom(q: QuickAdd, fallbackDue: string | null): NewTask {
    return {
        title: q.title,
        due: q.due ?? fallbackDue,
        // `undefined` (absent) and `"none"` (the Chinese no-priority token written) both mean "no priority" on new tasks
        priority: q.priority ?? "none",
        list: q.list || undefined,
        repeat: q.repeat || undefined,
        tags: q.tags,
    };
}
