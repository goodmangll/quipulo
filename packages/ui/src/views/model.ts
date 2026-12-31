/**
 * Rows → view models — **pure functions, all unit-testable**.
 *
 * View components only render these; all "what should this row actually look like" decisions live here.
 * Same reason as panelActions: decisions that can be tested shouldn't be buried in JSX.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { Priority } from "@quipulo/core/model/priority";
import type { I18n } from "@quipulo/i18n";
import { addDays, parseDate, toDateStr, toDateTimeStr } from "@quipulo/core/model/date";
import { parsePriority, priorityAttr, priorityKey } from "@quipulo/core/model/priority";
import { formatMonthDay, zhI18n } from "@quipulo/i18n";

/**
 * Raw row returned directly by SQL (column names match views/query.ts SELECT_COLS).
 *
 * ★ Task = document. The title is in `title` (= blocks.content; **a document block's markdown is empty**, verified on real devices).
 */
export interface TaskRow {
    id: string;
    /** Document title */
    title: string | null;
    hpath: string | null;
    updated?: string | null;
    pri: string | null;
    due: string | null;
    start: string | null;
    remind: string | null;
    repeat: string | null;
    lst: string | null;
    /** Completion time; non-empty means done */
    done: string | null;
    /** Pinned flag */
    pin: string | null;
    /** Tags (SiYuan native #tag#, comma-separated, from the spans table) */
    tags: string | null;
}

export interface ViewTask {
    id: string;
    /** Document title */
    title: string;
    /** Raw `yyyyMMdd[HHmm]` */
    due: string | null;
    start: string | null;
    /** 8-digit date for the calendar and day grouping */
    day: string | null;
    priority: Priority;
    /** List name; empty string when absent (= Inbox) */
    list: string;
    repeat: string | null;
    hasReminder: boolean;
    path: string;
    /** Completion time (yyyyMMddHHmm); non-empty means done */
    done: string | null;
    /** Whether pinned */
    pinned: boolean;
    /** Tags (SiYuan native #tag#) */
    tags: string[];
    isToday: boolean;
    /** Strictly before today */
    overdue: boolean;
}

/**
 * Prefix for locally lit temporary ids (used to placeholder new tasks before the kernel document id arrives).
 * Real block ids are SiYuan's `yyyyMMddHHmmss-xxxxxxx` and never start with it.
 */
export const LOCAL_ID_PREFIX = "local:";

/** Whether this is a local placeholder row without a kernel id yet (no check / drag / open writes during this period) */
export function isLocalId(id: string): boolean {
    return id.startsWith(LOCAL_ID_PREFIX);
}

/** Take the first 8 digits as the "day". Non-8-digit values mean no day. */
/**
 * Extract **the day** from yyyyMMdd or yyyyMMddHHmm.
 *
 * ⚠️ Exported because "due may include a time" is easy to forget: comparing due directly to a day
 * never matches (on the calendar: empty day task list, no dot under the date). Don't slice the string manually elsewhere.
 */
export function toDay(v: string | null | undefined): string | null {
    const s = (v ?? "").trim();
    return /^\d{8}/.test(s) ? s.slice(0, 8) : null;
}

/** All calendar days a task overlaps: `[startDay, dueDay]` inclusive (single due day when start is absent). */
export function taskDays(task: Pick<ViewTask, "start" | "day">): string[] {
    const endDay = task.day;
    if (!endDay) {
        return [];
    }
    const startDay = toDay(task.start) ?? endDay;
    if (startDay >= endDay) {
        return [endDay];
    }
    const start = parseDate(startDay);
    const end = parseDate(endDay);
    if (!start || !end) {
        return [endDay];
    }
    const out: string[] = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    for (let i = 0; i < 366; i++) {
        const day = toDateStr(cursor);
        if (day > endDay) {
            break;
        }
        out.push(day);
        cursor.setDate(cursor.getDate() + 1);
    }
    if (!out.includes(endDay)) {
        out.push(endDay);
    }
    return out;
}

/**
 * @param row    One raw row (block id + attributes)
 * @param today  Today as `yyyyMMdd`; `overdue` / `isToday` are relative to it
 *
 * ⚠️ **The list comes entirely from `custom-quipulo-list`, unrelated to the document's notebook.**
 *    Do not fall back to the notebook name: the drawer, counts and queries all read SQL's
 *    `attributes` table, which only knows attributes, so a JS-only fallback gives one task two
 *    names. Default is empty string = **Inbox**.
 */
export function toViewTask(row: TaskRow, today: string): ViewTask {
    const due = (row.due ?? "").trim() || null;
    const day = toDay(due);
    return {
        id: row.id,
        // Document title is already `title`; no kramdown cleaning needed (only the old model needed that)
        title: (row.title ?? "").trim(),
        due,
        start: (row.start ?? "").trim() || null,
        day,
        priority: parsePriority(row.pri ?? undefined),
        // List = explicit custom-quipulo-list; missing means empty string (Inbox)
        list: (row.lst ?? "").trim(),
        repeat: (row.repeat ?? "").trim() || null,
        hasReminder: (row.remind ?? "").trim() !== "",
        path: row.hpath ?? "",
        done: (row.done ?? "").trim() || null,
        pinned: (row.pin ?? "").trim() !== "",
        tags: (row.tags ?? "").split(",").map(x => x.trim()).filter(Boolean),
        // Overdue is judged **by day**: today 14:30 passing its time is not overdue
        overdue: day !== null && day < today,
        isToday: day === today,
    };
}

/**
 * New task → view row (for **optimistic insert**).
 *
 * Why needed: writes have a ~2.5s visibility delay in SQL (see top of `store/taskStore`),
 * so the UI must first display **this locally computed row**, or on real devices it's "created but invisible".
 *
 * Why not hand-write fields: `day` / `isToday` / `overdue` are **derived** from `due`,
 * and priority must be written back to attribute values 1/2/3 and parsed again. These derivation rules exist in one place only,
 * so this goes through `toViewTask` with exactly the same semantics as SQL rows.
 *
 * @param id    Document id returned by the kernel (callers shouldn't call this on failure)
 * @param input The fields the user filled in
 * @param today Today as `yyyyMMdd` (same source as queries)
 */
export function fromNewTask(id: string, input: NewTask, today: string): ViewTask {
    return toViewTask({
        id,
        title: input.title,
        // Placeholder rows need a parseable top-level path too: the list uses `buildTree` on hpath to rebuild hierarchy,
        // and an empty path makes it its own parent and drops it (on real devices: optimistic new tasks didn't appear).
        // i18n-exempt: optimistic placeholder path data fallback (never persisted)
        hpath: `/${(input.title ?? "").replace(/\//g, " ").trim() || "未命名"}`,
        pri: priorityAttr(input.priority ?? "none"),
        due: input.due ?? null,
        start: input.start ?? null,
        remind: null,
        repeat: input.repeat ?? null,
        // Empty string and "not given" are different in SiYuan (see the hard rule in `core/model/newTask`) —
        // this is display only: missing list means Inbox (`toViewTask` treats empty string as Inbox)
        lst: input.list?.trim() || null,
        done: null,
        pin: null,
        tags: (input.tags ?? []).join(","),
    }, today);
}

/**
 * Batch mapping.
 *
 * ⚠️ This used to accept an extra "notebook id → name" table as a list fallback. Now **that parameter is gone**:
 *    as long as notebook identity could come in, the fallback would regrow — removed at the type level.
 *
 * @param rows  Raw rows (may be null — that's what upstream passes when fetching fails)
 * @param today Today as `yyyyMMdd`
 */
export function toViewTasks(
    rows: TaskRow[] | null | undefined,
    today: string,
): ViewTask[] {
    return (rows ?? []).map(r => toViewTask(r, today));
}

/**
 * A rescheduled task (computed locally for optimistic updates).
 *
 * Why a dedicated function: `day` / `isToday` / `overdue` are **derived** from `due`;
 * if callers only write `{...t, due: newDay}`, those three fields stay old —
 * the calendar buckets by the old day and the matrix judges urgency by the old date.
 * "Whoever derives, recomputes" lives here in one place.
 */
export function withDue(task: ViewTask, due: string | null, today: string): ViewTask {
    const d = (due ?? "").trim() || null;
    const day = toDay(d);
    return {
        ...task,
        due: d,
        day,
        overdue: day !== null && day < today,
        isToday: day === today,
    };
}

/** Change start → end (`start`/`due` may each be null); `due` decides which day the calendar buckets it into */
export function withRange(task: ViewTask, start: string | null, due: string | null, today: string): ViewTask {
    const s = (start ?? "").trim() || null;
    return { ...withDue(task, due, today), start: s };
}

/** Add minutes to `yyyyMMddHHmm` (stays 12 digits; for default end times / preserving duration on drag) */
export function addMinutes(stamp: string, minutes: number): string {
    const d = parseDate(stamp);
    if (!d) {
        return stamp;
    }
    return toDateTimeStr(new Date(d.getTime() + minutes * 60_000));
}

/** Minutes into the day for `yyyyMMddHHmm` (00:00 = 0); null for invalid/all-day */
export function minutesOfStamp(stamp: string | null | undefined): number | null {
    if (!stamp || stamp.length < 12) {
        return null;
    }
    const h = Number(stamp.slice(8, 10));
    const m = Number(stamp.slice(10, 12));
    return Number.isFinite(h) && Number.isFinite(m) && h < 24 && m < 60 ? h * 60 + m : null;
}

export interface TaskGroup {
    key: string;
    title: string;
    tasks: ViewTask[];
}

/**
 * Name for tasks without a list name (= Inbox).
 *
 * ★ This is not a notebook and not a specific list; it's "not assigned to a list" itself.
 *   Board empty columns, the empty bucket in stats' "by list" distribution, and the last item in the mobile list picker
 *   **must share one name** — three different names on three screens (Inbox / Unset / No list)
 *   make users think they are three different things.
 */
// i18n-exempt: SQL/grouping data sentinel, never translated directly as display copy
export const INBOX_TITLE = "收件箱";

/** Display copy for Inbox (data key remains empty string) */
export function inboxLabel(i18n: I18n = zhI18n): string {
    return i18n.t("list.inbox");
}

/** Board group title: empty key (Inbox) uses locale, custom list names as-is */
export function groupTitle(group: { key: string; title: string }, i18n: I18n = zhI18n): string {
    if (group.key === "") {
        return inboxLabel(i18n);
    }
    if (group.key === "high" || group.key === "medium" || group.key === "low" || group.key === "none") {
        return i18n.t(priorityKey(group.key));
    }
    return group.title || group.key;
}

export type Quadrant = "q1" | "q2" | "q3" | "q4";

/** "Urgent" criterion: has a due date within 3 days from today (including overdue) */
const URGENT_WITHIN_DAYS = 3;

export function quadrantLabel(q: Quadrant, i18n: I18n = zhI18n): string {
    return i18n.t(`matrix.${q}`);
}

/**
 * Quadrant placement. Important = high or medium priority; urgent = due within 3 days.
 * This is a **convention**, not objective truth — users can change priority to adjust placement.
 */
export function matrixCell(task: ViewTask, today: string): Quadrant {
    const important = task.priority === "high" || task.priority === "medium";
    const urgent = isUrgent(task, today);
    if (important && urgent) return "q1";
    if (important) return "q2";
    if (urgent) return "q3";
    return "q4";
}

function isUrgent(task: ViewTask, today: string): boolean {
    if (task.day === null) {
        return false;
    }
    const base = parseDate(today);
    if (!base) {
        return false;
    }
    return task.day < toDateStr(addDays(base, URGENT_WITHIN_DAYS + 1));
}

/** `yyyyMMdd` → `MM-DD`; `yyyyMMddHHmm` also adds ` HH:mm` */
function dayLabel(v: string): string {
    const md = `${v.slice(4, 6)}-${v.slice(6, 8)}`;
    return v.length >= 12 ? `${md} ${v.slice(8, 10)}:${v.slice(10, 12)}` : md;
}

function daysBetween(from: string, to: string): number | null {
    const a = parseDate(from);
    const b = parseDate(to);
    return a && b ? Math.round((b.getTime() - a.getTime()) / 86400000) : null;
}

/**
 * Human-readable due date. Lists/cards show this.
 *
 * Relative wording (today/tomorrow/yesterday/N days ago) is only used **within the same year** — calling a cross-year "today +1" tomorrow would mislead.
 */
export function formatDue(task: ViewTask, today: string, i18n: I18n = zhI18n): string {
    if (!task.day) {
        return "";
    }
    const diff = daysBetween(today, task.day);
    const sameYear = task.day.slice(0, 4) === today.slice(0, 4);
    if (diff === null || !sameYear) {
        return `${task.day.slice(0, 4)}-${task.day.slice(4, 6)}-${task.day.slice(6, 8)}`;
    }
    const hm = task.due && task.due.length >= 12 ? ` ${task.due.slice(8, 10)}:${task.due.slice(10, 12)}` : "";
    if (diff === 0) return `${i18n.t("list.today")}${hm}`;
    if (diff === 1) return `${i18n.t("list.tomorrow")}${hm}`;
    if (diff === -1) return i18n.t("list.yesterday");
    if (diff < -1) return i18n.t("list.daysAgo", { count: -diff });
    return i18n.locale === "zh_CN" ? dayLabel(task.due ?? task.day) : `${formatMonthDay(task.day, i18n.locale)}${hm}`;
}

/** Alternative grouping dimension for the board */
export type BoardGroupBy = "list" | "priority";

const PRI_ORDER: Priority[] = ["high", "medium", "low", "none"];

/**
 * Group by priority. **Always 4 columns, empty ones kept** — a missing column makes people think they can't drop there.
 * Titles stay as stable keys; `groupTitle` localizes them for display.
 */
export function groupByPriority(tasks: ViewTask[]): TaskGroup[] {
    return PRI_ORDER.map(p => ({
        key: p,
        title: p,
        tasks: tasks.filter(t => t.priority === p),
    }));
}

/**
 * Board columns: **known lists ∪ lists appearing in tasks**, with Inbox always first.
 *
 * Using only "lists appearing in tasks" isn't enough — a list with no tasks yet would never appear,
 * and users **couldn't drag cards into it** (hit on real devices: the whole board had 1 column, all cards piled in Inbox).
 */
export function listColumns(tasks: ViewTask[], knownLists: string[]): TaskGroup[] {
    const seen = new Set<string>(knownLists);
    for (const t of tasks) {
        seen.add(t.list);
    }
    const keys = [...seen]
        .filter(k => k !== "")
        .sort((a, b) => a.localeCompare(b, "zh"));
    return ["", ...keys].map(key => ({
        key,
        title: key === "" ? INBOX_TITLE : key,
        tasks: tasks.filter(t => t.list === key),
    }));
}

/** Group by the board's current grouping dimension */
export function boardColumns(tasks: ViewTask[], knownLists: string[], by: BoardGroupBy): TaskGroup[] {
    return by === "priority" ? groupByPriority(tasks) : listColumns(tasks, knownLists);
}
