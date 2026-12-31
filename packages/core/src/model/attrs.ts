/**
 * Attribute layer: translate a task document's block attribute map into a typed TaskMeta.
 *
 * Attributes live on the **task document** (the task block).
 *
 * Attribute naming:
 *   All 12 attributes share the namespace prefix `custom-quipulo-`, matching other plugins
 *   in the SiYuan ecosystem and avoiding collisions with their `custom-*` names.
 *
 *   ⚠️ Attribute names **always come from this constant, including in SQL**. Scattered
 *      literals let renames miss spots. Static gate tests guard this.
 */

import type { Priority } from "./priority";
import type { RepeatRule } from "./repeat";
import { isValidDateStr } from "./date";
import { parsePriority } from "./priority";
import { parseOffsets } from "./remind";
import { parseRule } from "./repeat";

/** Attribute names reserved by this plugin (SiYuan automatically adds the custom- prefix) */
export const ATTR = {
    /**
     * Task marker: a document only counts as a task with this set.
     * A notebook has thousands of documents; unmarked ones do not count — this is
     * the premise that makes "task = document" workable.
     */
    task: "custom-quipulo-task",
    /** Pin marker */
    pin: "custom-quipulo-pin",
    due: "custom-quipulo-due",
    start: "custom-quipulo-start",
    pri: "custom-quipulo-pri",
    remind: "custom-quipulo-remind",
    repeat: "custom-quipulo-repeat",
    repeatFrom: "custom-quipulo-repeat-from",
    list: "custom-quipulo-list",
    done: "custom-quipulo-done",
    abandoned: "custom-quipulo-abandoned",
    spent: "custom-quipulo-spent",
} as const;

export interface TaskMeta {
    /** `yyyyMMdd` or `yyyyMMddHHmm` */
    due?: string;
    start?: string;
    pri: Priority;
    /** List of absolute times, `yyyyMMddHHmm` */
    remind: string[];
    repeat: RepeatRule | null;
    /** `due` (recur from due date, default) or `done` (recur from completion date) */
    repeatFrom?: string;
    list?: string;
    done?: string;
    abandoned: boolean;
    spent?: number;
}

/** Read one attribute value; empty string / missing both return undefined */
export function readAttr(attrs: Record<string, string>, name: string): string | undefined {
    const v = attrs[name];
    return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

/** Attribute map -> TaskMeta; invalid values are treated as "absent" and never passed through */
export function toMeta(attrs: Record<string, string>): TaskMeta {
    const due = readAttr(attrs, ATTR.due);
    const start = readAttr(attrs, ATTR.start);
    const done = readAttr(attrs, ATTR.done);
    const repeatRaw = readAttr(attrs, ATTR.repeat);
    const spentRaw = readAttr(attrs, ATTR.spent);

    return {
        due: isValidDateStr(due) ? due : undefined,
        start: isValidDateStr(start) ? start : undefined,
        pri: parsePriority(readAttr(attrs, ATTR.pri)),
        remind: parseOffsets(readAttr(attrs, ATTR.remind)),
        repeat: repeatRaw ? parseRule(repeatRaw) : null,
        repeatFrom: readAttr(attrs, ATTR.repeatFrom),
        list: readAttr(attrs, ATTR.list),
        done: isValidDateStr(done) ? done : undefined,
        abandoned: readAttr(attrs, ATTR.abandoned) === "1",
        spent: spentRaw !== undefined && Number.isFinite(Number(spentRaw)) ? Number(spentRaw) : undefined,
    };
}
