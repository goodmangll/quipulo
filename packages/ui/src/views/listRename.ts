/**
 * Pure state transforms for renaming a whole list.
 *
 * A list is not a record: it is the `list` field on each task. Renaming therefore maps every
 * task carrying the old name to the new one; an existing target list merges naturally.
 */
import type { ViewTask } from "./model";

export interface PendingListRename {
    from: string;
    to: string;
}

/** Replace the old list name in a list-name array, deduplicating against an existing target list. */
export function renameListNames(names: string[], rename: PendingListRename | null): string[] {
    if (!rename) {
        return names;
    }
    let hadOld = false;
    const out: string[] = [];
    for (const name of names) {
        if (name === rename.from) {
            hadOld = true;
            continue;
        }
        if (name && !out.includes(name)) {
            out.push(name);
        }
    }
    if (hadOld && !out.includes(rename.to)) {
        out.push(rename.to);
    }
    return out;
}

/** Apply a pending list rename to task rows, keeping object identity for unaffected rows. */
export function renameTasksInList(tasks: ViewTask[], rename: PendingListRename | null): ViewTask[] {
    if (!rename) {
        return tasks;
    }
    let changed = false;
    const out = tasks.map((task) => {
        if (task.list !== rename.from) {
            return task;
        }
        changed = true;
        return { ...task, list: rename.to };
    });
    return changed ? out : tasks;
}

/**
 * Carry hidden-state to the new name only when the target list did not already exist.
 * When merging into an existing list, keep that target's existing visibility and drop the old name.
 */
export function renameHiddenLists(hidden: string[], from: string, to: string, targetExists: boolean): string[] {
    const withoutOld = hidden.filter(name => name !== from);
    if (!hidden.includes(from) || targetExists) {
        return withoutOld;
    }
    return withoutOld.includes(to) ? withoutOld : [...withoutOld, to];
}
