/**
 * Shared view selection state: the left dock navigation and the task Tab share this single "current view".
 *
 * Why not keep the state in TabApp: once navigation moved to SiYuan's left dock, clicks happen in another
 * React root; separate copies would produce "nav highlights the board while the Tab is still on Today".
 *
 * Counts live here too: sidebar numbers computed by the store in the Tab (including optimistic overlays) are published here,
 * and the dock displays them directly instead of running its own SQL — otherwise right after marking something done
 * "the list updates but the left-side numbers don't". When no Tab is open, the dock can still fall back to host.counts().
 */

import type { ViewId } from "./host";
import type { SmartListId } from "./query";

export type ViewCounts = Record<SmartListId, number>;

export interface ViewNav {
    current: () => ViewId;
    setView: (view: ViewId) => void;
    subscribe: (fn: (view: ViewId) => void) => () => void;
    counts: () => ViewCounts | null;
    setCounts: (counts: ViewCounts) => void;
    subscribeCounts: (fn: (counts: ViewCounts | null) => void) => () => void;
    /** Remember "new task" clicked before the task tab/list mounted; consumed once on mount */
    requestNewTask: () => void;
    consumeNewTask: () => boolean;
}

function sameCounts(a: ViewCounts | null, b: ViewCounts): boolean {
    if (!a) {
        return false;
    }
    return (Object.keys(b) as SmartListId[]).every(k => a[k] === b[k]);
}

export function createViewNav(initial: ViewId = "today"): ViewNav {
    let view: ViewId = initial;
    let counts: ViewCounts | null = null;
    let newTaskPending = false;
    const viewListeners = new Set<(view: ViewId) => void>();
    const countListeners = new Set<(counts: ViewCounts | null) => void>();

    return {
        current: () => view,

        setView(next) {
            if (next === view) {
                return;
            }
            view = next;
            for (const fn of [...viewListeners]) {
                fn(view);
            }
        },

        subscribe(fn) {
            viewListeners.add(fn);
            return () => {
                viewListeners.delete(fn);
            };
        },

        counts: () => counts,

        setCounts(next) {
            if (!sameCounts(counts, next)) {
                counts = next;
            }
            // Notify on every publish (even if values are unchanged): the dock uses this signal to invalidate its in-flight fallback query,
            // otherwise the Tab's optimistic count would be overwritten by an older SQL result arriving right after.
            for (const fn of [...countListeners]) {
                fn(counts);
            }
        },

        subscribeCounts(fn) {
            countListeners.add(fn);
            return () => {
                countListeners.delete(fn);
            };
        },

        requestNewTask() {
            newTaskPending = true;
        },

        consumeNewTask() {
            if (!newTaskPending) {
                return false;
            }
            newTaskPending = false;
            return true;
        },
    };
}
