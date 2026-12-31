/**
 * Cross-layer local write hints.
 *
 * Block menus, the title menu, the task doc bar and task promotion may change task attributes while
 * the task views Tab is open (possibly in another split). Those writes live outside the Tab's
 * `TaskStore`, so they cannot call `store.mutate()` directly. Instead they publish a lightweight
 * intent here; the Tab subscriber applies it to the store's pending overlay immediately, and the
 * ordinary kernel snapshot reconciliation removes it once SQL catches up.
 *
 * Writers must publish `cancel` if their write fails so the overlay rolls back.
 */
import type { ViewTask } from "./model";

export type LocalWriteIntent
    = | { kind: "patch"; id: string; attrsPatch?: Record<string, string>; title?: string; tags?: string[] }
        | { kind: "toggleDone"; id: string }
        | { kind: "remove"; id: string }
        | { kind: "add"; after: ViewTask }
        | { kind: "cancel"; id: string };

export interface LocalWriteHub {
    publish: (intent: LocalWriteIntent) => void;
    subscribe: (fn: (intent: LocalWriteIntent) => void) => () => void;
}

export function createLocalWriteHub(): LocalWriteHub {
    const listeners = new Set<(intent: LocalWriteIntent) => void>();
    return {
        publish(intent) {
            for (const fn of [...listeners]) {
                fn(intent);
            }
        },
        subscribe(fn) {
            listeners.add(fn);
            return () => {
                listeners.delete(fn);
            };
        },
    };
}
