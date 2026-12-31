/**
 * Adapter for "the same task editor" on the view host:
 * - when full attrsOf is unavailable, reconstruct editable attributes from ViewTask (for tests/old hosts);
 * - write TaskEditorDialog changes back to ViewHost on demand (attributes/tags/title/notebook).
 */
import type { I18n } from "@quipulo/i18n";
import type { TaskStore } from "../store/taskStore";
import type { TaskLocation, ViewHost } from "./host";
import type { TaskRow, ViewTask } from "./model";
import type { TaskEditorChange } from "./TaskEditorDialog";
import { ATTR } from "@quipulo/core/model/attrs";
import { priorityAttr } from "@quipulo/core/model/priority";
import { toViewTask } from "./model";

export function taskAttrsFromViewTask(task: ViewTask): Record<string, string> {
    return {
        [ATTR.task]: "1",
        ...(task.due ? { [ATTR.due]: task.due } : {}),
        ...(task.start ? { [ATTR.start]: task.start } : {}),
        ...(task.priority !== "none" ? { [ATTR.pri]: priorityAttr(task.priority) ?? "" } : {}),
        ...(task.list ? { [ATTR.list]: task.list } : {}),
        ...(task.repeat ? { [ATTR.repeat]: task.repeat } : {}),
    };
}

/**
 * Compute the row the UI should display right after an editor save, before SQL catches up.
 *
 * The editor's attribute patch carries raw `custom-quipulo-*` values; rebuilding through
 * `toViewTask` keeps derived fields (`day`, `priority`, `overdue`, `isToday`) consistent with SQL rows.
 */
export function editorChangeToViewTask(task: ViewTask, change: TaskEditorChange, today: string): ViewTask {
    const patch = change.attrsPatch ?? {};
    const has = (key: string): boolean => patch[key] !== undefined;
    const row: TaskRow = {
        id: task.id,
        title: change.title ?? task.title,
        hpath: task.path,
        pri: has(ATTR.pri) ? patch[ATTR.pri] : (priorityAttr(task.priority) ?? ""),
        due: has(ATTR.due) ? patch[ATTR.due] : task.due,
        start: has(ATTR.start) ? patch[ATTR.start] : task.start,
        remind: has(ATTR.remind) ? patch[ATTR.remind] : (task.hasReminder ? "1" : ""),
        repeat: has(ATTR.repeat) ? patch[ATTR.repeat] : task.repeat,
        lst: has(ATTR.list) ? patch[ATTR.list] : (task.list || null),
        done: task.done,
        pin: task.pinned ? "1" : null,
        tags: (change.tags ?? task.tags).join(","),
    };
    return toViewTask(row, today);
}

/** Previous values needed to compensate a multi-step save when a later step fails. */
export interface TaskEditorPrevious {
    attrs?: Record<string, string>;
    title?: string;
    tags?: string[];
    location?: TaskLocation | null;
}

/** Save the task editor change through the optimistic store path, so the view updates before SQL catches up. */
export async function saveTaskEditorChange(
    store: TaskStore,
    host: ViewHost,
    task: ViewTask,
    change: TaskEditorChange,
    today: string,
    i18n: I18n,
    previous?: TaskEditorPrevious,
): Promise<void> {
    const after = editorChangeToViewTask(task, change, today);
    await store.mutate(task.id, after, async () => applyTaskEditorChange(host, task.id, change, i18n, previous), {
        rethrow: true,
        waitForRefresh: false,
    });
}

export async function applyTaskEditorChange(
    host: ViewHost,
    id: string,
    change: TaskEditorChange,
    i18n: I18n,
    previous?: TaskEditorPrevious,
): Promise<void> {
    const undo: { name: string; run: () => Promise<unknown> }[] = [];
    try {
        if (change.attrsPatch && Object.keys(change.attrsPatch).length > 0) {
            if (!host.writeAttrs) {
                throw new Error(i18n.t("error.writeFailed"));
            }
            await host.writeAttrs(id, change.attrsPatch);
            if (previous?.attrs) {
                const inverse: Record<string, string> = {};
                for (const key of Object.keys(change.attrsPatch)) {
                    inverse[key] = previous.attrs[key] ?? "";
                }
                undo.push({ name: "attributes", run: async () => host.writeAttrs!(id, inverse) });
            }
        }
        if (change.tags) {
            await host.setTags(id, change.tags);
            if (previous?.tags) {
                const oldTags = [...previous.tags];
                undo.push({ name: "tags", run: async () => host.setTags(id, oldTags) });
            }
        }
        if (change.title !== undefined) {
            await host.renameTask(id, change.title);
            if (previous?.title !== undefined) {
                const oldTitle = previous.title;
                undo.push({ name: "title", run: async () => host.renameTask(id, oldTitle) });
            }
        }
        if (change.notebookId !== undefined) {
            if (!host.moveToLocation) {
                throw new Error(i18n.t("error.writeFailed"));
            }
            await host.moveToLocation(id, {
                notebookId: change.notebookId,
                parentDocId: change.parentDocId ?? null,
            });
            if (previous?.location) {
                const oldLocation = previous.location;
                undo.push({
                    name: "location",
                    run: async () => host.moveToLocation!(id, {
                        notebookId: oldLocation.notebookId,
                        parentDocId: oldLocation.parentDocId ?? null,
                    }),
                });
            }
        }
    } catch (e) {
        const failed: string[] = [];
        for (const step of undo.reverse()) {
            try {
                await step.run();
            } catch {
                failed.push(step.name);
            }
        }
        if (failed.length > 0) {
            const fields = failed.map(name => i18n.t(`error.field.${name}` as "error.field.attributes")).join(", ");
            throw new Error(i18n.t("error.save.rollbackFailed", {
                detail: (e as Error)?.message ?? String(e),
                fields,
            }));
        }
        throw e;
    }
}
