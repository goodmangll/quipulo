/**
 * **Synchronous** index of task ids.
 *
 * ## Why it's needed
 *
 * SiYuan's `click-blockicon` is a **synchronous** event: `menu.addItem` must be called before
 * the callback returns, or the menu has already rendered and later items won't appear.
 * Deciding "does this block belong to a task document" needs a DB query
 * (`custom-quipulo-task="1"`), which can't finish that fast.
 *
 * Deciding whether a block belongs to a task cannot be answered from the DOM: a task is a
 * document carrying `custom-quipulo-task="1"`, which lives in the database.
 *
 * So we keep an in-memory id set for synchronous lookups:
 *   - Load once at `onload` (task documents are scarce, one SQL query is enough)
 *   - Refresh when the kernel reports task data changed
 *   - Update in place when we change the marker ourselves (promote / demote)
 *
 * Better to refresh too often than miss: a miss shows up as "an item is missing from the menu"
 * and users can't tell why.
 */

export interface TaskIndexDeps {
    /** Load all task document ids */
    load: () => Promise<string[]>;
    onError?: (e: Error) => void;
}

export interface TaskIndex {
    /** Synchronous check: is this document a task */
    has: (id: string | null | undefined) => boolean;
    /** Reload everything */
    refresh: () => Promise<void>;
    /** Remember / forget in place (used after we change a marker, saves a query) */
    remember: (id: string) => void;
    forget: (id: string) => void;
    /** Number of known ids (for diagnostics) */
    size: () => number;
}

export function createTaskIndex(deps: TaskIndexDeps): TaskIndex {
    const ids = new Set<string>();
    return {
        has: id => !!id && ids.has(id),
        size: () => ids.size,
        remember: (id) => { ids.add(id); },
        forget: (id) => { ids.delete(id); },
        async refresh() {
            try {
                const list = await deps.load();
                ids.clear();
                for (const id of list) {
                    ids.add(id);
                }
            } catch (e) {
                deps.onError?.(e as Error);
            }
        },
    };
}
