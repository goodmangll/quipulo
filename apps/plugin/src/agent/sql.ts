/**
 * SQL builders for Agent read tools.
 *
 * Attribute names always come from `ATTR`; user-provided strings go through `sqlString`.
 * The SQL is deliberately kept in pure functions so escaping/filter semantics are unit-tested
 * and the same helpers feed list, list_lists, and tests against a real kernel.
 */

import type { ListFilters } from "./input";
import { ATTR } from "@quipulo/core/model/attrs";

/** SQLite string literal (user data can contain single quotes) */
export function sqlString(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

export function attrSql(key: keyof typeof ATTR): string {
    return `(select value from attributes where block_id=b.id and name='${ATTR[key]}')`;
}

export const TAGS_SQL = `(select group_concat(s.content, ',') from spans s
        where s.type='tag' and s.root_id=b.id)`;

export const TASK_SQL_COLUMNS = `b.id, b.content as title, b.hpath,
       ${attrSql("pri")} as pri, ${attrSql("due")} as due, ${attrSql("start")} as start,
       ${attrSql("remind")} as remind, ${attrSql("repeat")} as repeat,
       ${attrSql("list")} as lst, ${attrSql("done")} as done, ${attrSql("pin")} as pin,
       ${attrSql("abandoned")} as abandoned, ${TAGS_SQL} as tags`;

export interface SqlTaskRow {
    id: string;
    title: string | null;
    hpath: string | null;
    pri: string | null;
    due: string | null;
    start: string | null;
    remind: string | null;
    repeat: string | null;
    lst: string | null;
    done: string | null;
    pin: string | null;
    abandoned: string | null;
    tags: string | null;
}

const TASK_MARK_SQL = `exists (select 1 from attributes a where a.block_id=b.id and a.name='${ATTR.task}' and a.value='1')`;

/** Task predicate + not done + not abandoned; shared by list_lists and list status=open */
export function openTasksWhere(): string {
    return [
        "b.type='d'",
        TASK_MARK_SQL,
        `(${attrSql("done")} is null or ${attrSql("done")} = '')`,
        `(${attrSql("abandoned")} is null or ${attrSql("abandoned")} != '1')`,
    ].join(" and ");
}

function statusWhere(status: ListFilters["status"]): string[] {
    const done = attrSql("done");
    const abandoned = attrSql("abandoned");
    switch (status) {
        case "open":
            return [`(${done} is null or ${done} = '')`, `(${abandoned} is null or ${abandoned} != '1')`];
        case "done":
            return [`${done} is not null and ${done} != ''`, `(${abandoned} is null or ${abandoned} != '1')`];
        case "abandoned":
            return [`${abandoned} = '1'`];
        case "all":
            return [];
    }
}

function priorityWhere(priority: NonNullable<ListFilters["priority"]>): string {
    const pri = attrSql("pri");
    switch (priority) {
        case "high":
            return `${pri} = '1'`;
        case "medium":
            return `${pri} = '2'`;
        case "low":
            return `${pri} = '3'`;
        case "none":
            return `(${pri} is null or ${pri} not in ('1', '2', '3'))`;
    }
}

/** `list` action SQL. Fetches one extra row to compute `hasMore`. */
export function buildListSql(filters: ListFilters): string {
    const where: string[] = ["b.type='d'", TASK_MARK_SQL, ...statusWhere(filters.status)];
    const list = attrSql("list");
    if (filters.listName !== undefined) {
        where.push(filters.listName === "" ? `(${list} is null or ${list} = '')` : `${list} = ${sqlString(filters.listName)}`);
    }
    if (filters.priority !== undefined) {
        where.push(priorityWhere(filters.priority));
    }
    const due = attrSql("due");
    if (filters.unscheduled) {
        where.push(`(${due} is null or ${due} = '')`);
    }
    if (filters.dueFrom !== undefined) {
        where.push(`substr(${due}, 1, 8) >= ${sqlString(filters.dueFrom)}`);
    }
    if (filters.dueTo !== undefined) {
        where.push(`substr(${due}, 1, 8) <= ${sqlString(filters.dueTo)}`);
    }
    const order = `case when ${due} is null or ${due} = '' then 1 else 0 end asc, ${due} asc, b.updated desc, b.id asc`;
    return `select ${TASK_SQL_COLUMNS}
from blocks b
where ${where.join(" and ")}
order by ${order}
limit ${filters.limit + 1} offset ${filters.offset}`;
}

/** Lists that contain at least one task, with their open-task counts */
export const LISTS_SQL = `select la.value as name,
       count(case when ${openTasksWhere()} then 1 end) as openTasks
from blocks b
join attributes la on la.block_id=b.id and la.name='${ATTR.list}' and la.value is not null and la.value != ''
where ${TASK_MARK_SQL}
group by la.value
order by la.value`;

/** Open tasks that are not assigned to any list (= Inbox) */
export const INBOX_OPEN_SQL = `select count(*) as c
from blocks b
where ${openTasksWhere()}
  and (${attrSql("list")} is null or ${attrSql("list")} = '')`;
