/**
 * Task attribute maps -> compact Agent-facing task objects.
 *
 * Output field names are stable domain names (`listName`, `due`, `repeat`, ...), not the
 * internal `custom-quipulo-*` attribute names. Invalid stored values are treated as absent,
 * matching the attribute contract.
 */

import type { Priority } from "@quipulo/core/model/priority";
import type { PresetId } from "@quipulo/core/model/repeat";
import type { SqlTaskRow } from "./sql";
import { ATTR } from "@quipulo/core/model/attrs";
import { parsePriority } from "@quipulo/core/model/priority";
import { isoFromInternal } from "./dates";
import { repeatPresetOfRule } from "./repeat";

export type TaskStatus = "open" | "done" | "abandoned";

export interface TaskSummary {
    id: string;
    title: string;
    status: TaskStatus;
    due: string | null;
    start: string | null;
    priority: Priority;
    listName: string | null;
    repeat: PresetId | "custom" | null;
    tags: string[];
}

export interface TaskDetail extends TaskSummary {
    doneAt: string | null;
    reminders: string[];
    pinned: boolean;
    subtaskProgress: { done: number; total: number };
    body?: string;
}

export function splitTags(raw: string | null | undefined): string[] {
    const out: string[] = [];
    for (const part of (raw ?? "").split(",")) {
        const tag = part.trim();
        if (tag && !out.includes(tag)) {
            out.push(tag);
        }
    }
    return out;
}

function statusOf(attrs: Record<string, string>): TaskStatus {
    // Abandoned wins over done: matches the UI's done filter, which excludes abandoned tasks.
    if ((attrs[ATTR.abandoned] ?? "").trim() === "1") {
        return "abandoned";
    }
    if ((attrs[ATTR.done] ?? "").trim() !== "") {
        return "done";
    }
    return "open";
}

export function toTaskSummary(
    id: string,
    title: string | null | undefined,
    attrs: Record<string, string>,
): TaskSummary {
    return {
        id,
        title: (title ?? "").trim(),
        status: statusOf(attrs),
        due: isoFromInternal(attrs[ATTR.due]),
        start: isoFromInternal(attrs[ATTR.start]),
        priority: parsePriority(attrs[ATTR.pri]),
        listName: (attrs[ATTR.list] ?? "").trim() || null,
        repeat: repeatPresetOfRule(attrs[ATTR.repeat]),
        tags: splitTags(attrs.tags),
    };
}

export function toTaskDetail(
    id: string,
    title: string | null | undefined,
    attrs: Record<string, string>,
    subtaskProgress: { done: number; total: number },
): TaskDetail {
    const reminders = (attrs[ATTR.remind] ?? "")
        .split(/[\s,]+/)
        .map(isoFromInternal)
        .filter((value): value is string => value !== null);
    return {
        ...toTaskSummary(id, title, attrs),
        doneAt: isoFromInternal(attrs[ATTR.done]),
        reminders,
        pinned: (attrs[ATTR.pin] ?? "").trim() === "1",
        subtaskProgress,
    };
}

/** SQL row -> attribute-shaped object so mapping has one implementation */
export function attrsFromSqlRow(row: SqlTaskRow): Record<string, string> {
    const out: Record<string, string> = {};
    const put = (key: string, value: string | null | undefined): void => {
        if (typeof value === "string" && value !== "") {
            out[key] = value;
        }
    };
    put(ATTR.pri, row.pri);
    put(ATTR.due, row.due);
    put(ATTR.start, row.start);
    put(ATTR.remind, row.remind);
    put(ATTR.repeat, row.repeat);
    put(ATTR.list, row.lst);
    put(ATTR.done, row.done);
    put(ATTR.pin, row.pin);
    put(ATTR.abandoned, row.abandoned);
    put(ATTR.task, "1");
    put("tags", row.tags);
    return out;
}
