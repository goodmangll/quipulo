/**
 * SQL construction for the view layer — **pure functions, all unit-testable**.
 *
 * ★ Model: **task = document** (`type='d'`), subtask = child document (hierarchy via `hpath`).
 *
 * ⚠️ **Not every `type='d'` is a task**: note libraries hold thousands of documents, only a few are tasks.
 *    Counting them all would flood views. So task documents need an **explicit mark**: `custom-quipulo-task="1"`.
 *
 * ⚠️ **Attributes are not on the blocks table, they're in the attributes table.** Writing `b.due` / `b.pri` anywhere
 *    yields `no such column: b.due` — hit on real devices. Always use subqueries in WHERE / ORDER BY.
 */

import { ATTR } from "@quipulo/core/model/attrs";
import { addDays, parseDate, toDateStr } from "@quipulo/core/model/date";

/**
 * Attribute subquery. `b` is the outer blocks alias.
 *
 * ★ Attribute names come from `ATTR` — **single source**: scattered literals let a rename
 *   silently break "writes use new name, queries read old name" without failing tests.
 */
export const attr = (key: keyof typeof ATTR): string =>
    `(select value from attributes where block_id=b.id and name='${ATTR[key]}')`;

/**
 * Tags subquery.
 *
 * SiYuan's native `#tag#` is **not in the blocks table** — it lives in `spans` (`type='tag'`),
 * keyed to the owning document by `root_id` (verified on real devices).
 * group_concat collapses them into a comma string, avoiding row multiplication in the main query.
 */
export const TAGS_SUB = `(select group_concat(s.content, ',') from spans s
        where s.type='tag' and s.root_id=b.id)`;

/** Shared selected columns. Document titles are in **content** (document blocks have empty markdown, verified on real devices). */
export const SELECT_COLS = `b.id, b.content as title, b.hpath, b.updated,
       ${attr("pri")} as pri, ${attr("due")} as due, ${attr("start")} as start,
       ${attr("remind")} as remind, ${attr("repeat")} as repeat,
       ${attr("list")} as lst, ${attr("done")} as done, ${attr("pin")} as pin,
       ${TAGS_SUB} as tags`;

/** Mark attribute: a document counts as a task only with this */
export const TASK_MARK = ATTR.task;

/**
 * Base predicate: **documents marked as tasks and not done**.
 *
 * No subtask exclusion predicate: subtask documents are tasks too; views indent them by
 * document path (`tree.ts`).
 */
export function openTasksWhere(): string {
    return [
        "b.type='d'",
        `exists (select 1 from attributes a where a.block_id=b.id and a.name='${TASK_MARK}' and a.value='1')`,
        `(${attr("done")} is null or ${attr("done")} = '')`,
        `(${attr("abandoned")} is null or ${attr("abandoned")} != '1')`,
    ].join(" and ");
}

export type SmartListId = "today" | "tomorrow" | "next7" | "inbox" | "all" | "done";

export function smartListIds(): SmartListId[] {
    return ["today", "tomorrow", "next7", "inbox", "all", "done"];
}

/** How many recent days "Completed" covers */
export const DONE_WINDOW_DAYS = 14;

export interface SqlOptions {
    /** Today, `yyyyMMdd`. Date comparison relies entirely on string prefixes. */
    today: string;
    limit?: number;
}

const DEFAULT_LIMIT = 500;

function plusDays(day: string, n: number): string {
    const d = parseDate(day);
    return d ? toDateStr(addDays(d, n)) : day;
}

const DUE = attr("due");

/** Date condition for smart lists. String comparison equals time comparison (due is yyyyMMdd / yyyyMMddHHmm). */
function smartDateWhere(id: SmartListId, today: string): string {
    switch (id) {
        case "today":
            // "Today" = due today **plus** overdue open tasks (overdue shouldn't disappear from view)
            return `(${DUE} like '${today}%' or ${DUE} < '${today}')`;
        case "tomorrow":
            return `${DUE} like '${plusDays(today, 1)}%'`;
        case "next7":
            return `(${DUE} >= '${plusDays(today, 1)}' and ${DUE} < '${plusDays(today, 8)}')`;
        case "inbox":
            return `(${DUE} is null or ${DUE} = '')`;
        case "all":
            return "1=1";
        case "done":
            // "Completed" doesn't use openTasksWhere, see doneTasksWhere
            return "1=1";
        default: {
            const never: never = id;
            // i18n-exempt: internal SQL dispatch/programming error (not user-facing copy)
            throw new Error(`Unknown smart list: ${String(never)}`);
        }
    }
}

/** Ordering: pinned → priority → due date → updated time */
function orderBy(): string {
    return `order by (${attr("pin")} is null or ${attr("pin")} = '') asc,
       (${attr("pri")} is null) asc, ${attr("pri")} asc, ${DUE} asc, b.updated desc`;
}

/**
 * Base predicate: **completed** task documents.
 *
 * Why it must be separate: completed tasks vanish from all "open" lists,
 * and without this view **there'd be no way to un-complete in the UI** (hit on real devices).
 */
export function doneTasksWhere(today: string, days = DONE_WINDOW_DAYS): string {
    const D = attr("done");
    return [
        "b.type='d'",
        `exists (select 1 from attributes a where a.block_id=b.id and a.name='${TASK_MARK}' and a.value='1')`,
        `${D} is not null and ${D} != ''`,
        `${D} >= '${plusDays(today, -days)}'`,
        `(${attr("abandoned")} is null or ${attr("abandoned")} != '1')`,
    ].join(" and ");
}

/**
 * Which smart lists this task currently belongs to.
 *
 * ⚠️ This is **a second implementation of the same definition** as the SQL predicates above (`smartDateWhere` / `doneTasksWhere`)
 *    and must agree with them. Placed right next to each other in one file so editing one shows the other.
 *    Its only reason to exist: after writing attributes, SiYuan takes **~1.3s** for SQL to see them (measured),
 *    and sidebar counts must update right after checking, not wait those 1.3s.
 *
 * Note the overlap between today and next7 is not a typo: in `smartDateWhere` "tomorrow" is
 * `like 'day+1%'` and "next 7 days" is `>= day+1 and < day+8`, so **tasks due tomorrow appear in both**.
 */
export function smartListsOf(
    t: { done: string | null; due: string | null },
    today: string,
): SmartListId[] {
    if (t.done) {
        // "Completed" only covers the last DONE_WINDOW_DAYS days
        return t.done.slice(0, 8) >= plusDays(today, -DONE_WINDOW_DAYS) ? ["done"] : [];
    }
    const due = t.due ?? "";
    const out: SmartListId[] = ["all"];
    if (!due) {
        out.push("inbox");
        return out;
    }
    // "Today" = due today **plus** overdue open tasks (consistent with SQL)
    if (due.startsWith(today) || due < today) {
        out.push("today");
    }
    const d1 = plusDays(today, 1);
    if (due.startsWith(d1)) {
        out.push("tomorrow");
    }
    if (due >= d1 && due < plusDays(today, 8)) {
        out.push("next7");
    }
    return out;
}

/** Full WHERE for a list */
function whereFor(id: SmartListId, today: string): string {
    return id === "done"
        ? doneTasksWhere(today)
        : `${openTasksWhere()} and ${smartDateWhere(id, today)}`;
}

function assertId(id: string): SmartListId {
    if (!smartListIds().includes(id as SmartListId)) {
        // i18n-exempt: internal SQL dispatch/programming error (not user-facing copy)
        throw new Error(`Unknown smart list: ${id}`);
    }
    return id as SmartListId;
}

export function listSql(id: string, opts: SqlOptions): string {
    const list = assertId(id);
    const limit = opts.limit ?? DEFAULT_LIMIT;
    return `select ${SELECT_COLS}
from blocks b
where ${whereFor(list, opts.today)}
${orderBy()}
limit ${limit}`;
}

/** Counts. **Condition shares the source with listSql**, otherwise sidebar numbers and the list disagree. */
export function countSql(id: string, opts: SqlOptions): string {
    const list = assertId(id);
    return `select count(*) as c
from blocks b
where ${whereFor(list, opts.today)}`;
}

/**
 * All 6 sidebar counts in **one SQL** (one round trip).
 * Conditions reuse the same `whereFor`, so they can't drift from `countSql`.
 */
export function countsSql(opts: SqlOptions): string {
    // ★ Aliases must be quoted: `all` is a SQL reserved word, `as all` is a syntax error.
    //   String assertion tests can't catch this — only running against the kernel blows up (hit on real devices).
    const parts = smartListIds().map(
        id => `(select count(*) from blocks b where ${whereFor(id, opts.today)}) as "${id}"`,
    );
    return `select ${parts.join(", ")}`;
}

/**
 * List and 6 counts in **one SQL** — same snapshot.
 *
 * Why: separate queries can straddle the index commit (counts see the write, the list
 * doesn't), and the optimistic overlay then double-counts. `left join ... on 1=1` hangs
 * counts on the list row: an empty list still returns one row (list columns all NULL) and
 * counts remain available. Count columns carry a `cnt_` prefix so `done` doesn't collide
 * with the list's `done`.
 */
export function listWithCountsSql(view: string, today: string, limit?: number): string {
    const n = limit ?? DEFAULT_LIMIT;
    const counts = smartListIds().map(
        // Quote aliases: consistent with countsSql, and guards reserved words if the prefix is ever removed
        k => `(select count(*) from blocks b where ${whereFor(k, today)}) as "cnt_${k}"`,
    ).join(", ");
    return `select t.*, c.* from (select ${counts}) c left join (${listSqlForView(view, today, n)}) t on 1=1`;
}

/** Extract the 6 counts from a `listWithCountsSql` result row */
export function countsFromRow(row: Record<string, unknown>): Record<SmartListId, number> {
    const out = {} as Record<SmartListId, number>;
    for (const k of smartListIds()) {
        out[k] = Number(row[`cnt_${k}`] ?? 0);
    }
    return out;
}

/** Calendar: fetch tasks within a date range (start inclusive, end exclusive). `includeDone` = include completed too (the "show completed" toggle). */
export function calendarSql(
    from: string,
    to: string,
    opts: { limit?: number; includeDone?: boolean } = {},
): string {
    const limit = opts.limit ?? 2000;
    const doneClause = opts.includeDone ? "" : `\n  and (${attr("done")} is null or ${attr("done")} = '')`;
    return `select ${SELECT_COLS}
from blocks b
where b.type='d'
  and exists (select 1 from attributes a where a.block_id=b.id and a.name='${TASK_MARK}' and a.value='1')
  and (${attr("abandoned")} is null or ${attr("abandoned")} != '1')
  and ${DUE} is not null and ${DUE} != ''
  and ((${DUE} >= '${from}' and ${DUE} < '${to}') or (${attr("start")} is not null and ${attr("start")} != '' and ${attr("start")} < '${to}' and ${DUE} >= '${from}'))${doneClause}
${orderBy()}
limit ${limit}`;
}

/** All list names ever used (board columns need them: taskless lists must still appear, or cards can't be dragged in) */
export function listsSql(): string {
    return `select distinct value as name from attributes
where name='${ATTR.list}' and value is not null and value != ''
order by value`;
}

/**
 * List name + **open** count — the number right of "My lists" in the drawer.
 *
 * Semantics must **share the source** with smart lists (`openTasksWhere`): both sets sit in the same drawer,
 * so if one counts "open" and the other "all", users can't compare them.
 *
 * Why `count(case when … then 1 end)` instead of `where …`: with a where filter,
 * **lists whose tasks are all done vanish from the drawer entirely** — that's a structure the user built,
 * and it must not disappear just because nothing is open right now. This keeps the row and lets the count be 0.
 *
 * The alias is `la`, not `a`: `openTasksWhere()` contains `select 1 from attributes a …`;
 * a duplicate alias wouldn't error, it would just silently miscount.
 */
export function listsWithCountsSql(): string {
    return `select la.value as name,
       count(case when ${openTasksWhere()} then 1 end) as c
from blocks b
join attributes la on la.block_id=b.id and la.name='${ATTR.list}' and la.value is not null and la.value != ''
group by la.value
order by la.value`;
}

/** Views whose components group by day / quadrant / grouping themselves — fetching uses "all open" */
const CLIENT_GROUPED = ["calendar", "matrix", "stats"];

/**
 * View id → smart list for fetching. **The single dispatch table.**
 *
 * Board / calendar / matrix / stats all fetch "all open": grouping is **computed by components**
 * (by list / by day / by quadrant), so the fetch layer neither needs to nor should pre-filter.
 */
function viewToList(view: string): SmartListId {
    if (view === "board" || CLIENT_GROUPED.includes(view)) {
        return "all";
    }
    return assertId(view);
}

/** List view id prefix — each list in the drawer is `list:<list name>` */
const LIST_PREFIX = "list:";

/**
 * Whether a view id is "some list"; if so return the list name (may be empty string), else null.
 *
 * A list is **not** a smart list: smart lists are views computed by date/completion state,
 * while a list is the `custom-quipulo-list` attribute on tasks. Both must resolve through `sqlForView`,
 * or clicking them yields "unknown smart list" on real devices.
 */
export function listNameOf(view: string): string | null {
    return view.startsWith(LIST_PREFIX) ? view.slice(LIST_PREFIX.length) : null;
}

/** SQL string literal — SQLite escapes with two single quotes. List names are user data; unescaped would break the statement */
function sqlStr(v: string): string {
    return `'${v.replace(/'/g, "''")}'`;
}

/**
 * Open tasks in a list.
 *
 * SELECT / ordering / "open" condition use the **same set** as smart lists (reusing SELECT_COLS / orderBy / openTasksWhere);
 * a copy would eventually drift from smart lists.
 */
function oneListSql(name: string, limit: number): string {
    return `select ${SELECT_COLS}
from blocks b
where ${openTasksWhere()}
  and ${attr("list")} = ${sqlStr(name)}
${orderBy()}
limit ${limit}`;
}

/**
 * **List SQL** for a view (including limit).
 *
 * `sqlForView` (single-view load) and `listWithCountsSql` (view + 6 counts in one SQL)
 * must both go through here — if each wrote its own, adding a view would only update one and
 * the other entry point would throw "unknown smart list" on real devices.
 */
function listSqlForView(view: string, today: string, limit: number): string {
    const name = listNameOf(view);
    if (name !== null) {
        return oneListSql(name, limit);
    }
    return listSql(viewToList(view), { today, limit });
}

/**
 * View id → SQL. **Every view must have a home here.**
 * Missing one costs an "unknown smart list" on real devices.
 */
export function sqlForView(view: string, today: string): string {
    return listSqlForView(view, today, DEFAULT_LIMIT);
}

/**
 * Reminder candidates: **open task documents with custom-quipulo-remind**.
 *
 * Frontend (toasts) and kernel (webhooks) **share this one** —
 * two SQL copies would eventually drift, producing oddities like "toasted in UI but webhook never sent".
 */
export function remindCandidatesSql(): string {
    return `select b.id, b.content as title,
       ${attr("remind")} as remind,
       ${attr("due")} as due,
       ${attr("pri")} as pri,
       ${attr("list")} as lst
from blocks b
where b.type='d'
  and exists (select 1 from attributes a where a.block_id=b.id and a.name='${TASK_MARK}' and a.value='1')
  and (${attr("done")} is null or ${attr("done")} = '')
  and (${attr("abandoned")} is null or ${attr("abandoned")} != '1')
  and ${attr("remind")} is not null and ${attr("remind")} != ''
limit 2000`;
}
