/**
 * **Single source of truth** for task data (frontend side).
 *
 * ## Why this layer
 *
 * "Snapshot + local uncommitted changes + derivation + write lifecycle" used to be scattered in
 * `TabApp`: 11 `useState` / `useRef`s (base, pending, generation, settled set,
 * count baseline…) tangled with rendering, while Board / Calendar / Matrix simply had no optimistic updates —
 * every drag waited for SiYuan's ~2.5s index delay.
 *
 * So every new in-view writable action meant adding nearly identical logic somewhere.
 *
 * After extracting it here, there is one rule:
 *
 * ```
 *   render = derive(base snapshot, pending changes)
 * ```
 *
 * All writes go through `mutate()`: apply locally computed result first → write to DB →
 * after it settles, refresh the snapshot and drop that pending entry.
 *
 * ## Two inviolable constraints (both discovered on real devices)
 *
 * 1. **Reads never wait for writes to settle.** SiYuan attribute writes have ~2.5s SQL visibility delay
 *    (measured 2495–2687ms); waiting would make every read waste 0.8s. So reads stay fast and
 *    pending covers the gap.
 * 2. **The criterion to drop pending is "this snapshot proves the change landed", not "the write settled".**
 *    A refresh started before the click returns the old snapshot; dropping then would hand the optimistic result back.
 *    And the "write settled" flag itself lags up to 120ms (`setAttrsAndWait` polling
 *    interval) — a refresh in that window sees "base already includes it, override still present",
 *    double-counting the delta (real device: 1 list row, sidebar says 2). Trust the data, not the flag.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { ViewId } from "../views/host";
import type { ViewTask } from "../views/model";
import type { SmartListId } from "../views/query";
import { fromNewTask, LOCAL_ID_PREFIX } from "../views/model";
import { smartListsOf } from "../views/query";

export interface TaskStoreDeps {
    /**
     * Fetch list and sidebar counts **in one call**.
     *
     * ⚠️ Must be **one call**: split into two queries they can straddle the index commit,
     * giving "counts already include the change, list doesn't yet", while the overlay is correctly kept
     * and the delta is added onto a base that already includes it → double count (real device: sidebar 2, list 1 row).
     */
    loadWithCounts: (view: ViewId, today: string) => Promise<{
        tasks: ViewTask[];
        counts: Record<SmartListId, number>;
    }>;
    /** Today, `yyyyMMdd` — read on every derivation so a page kept open across midnight stays correct. */
    today: () => string;
    /** Current time, `yyyyMMddHHmm` — for locally computing completion time */
    now: () => string;
    /**
     * A write failed.
     *
     * The caller decides how to tell the user (toast) — the store stays out of messaging,
     * otherwise "view load failed" and "this write failed" share one error slot,
     * overwriting each other on refresh (real-device symptom: the error flashes and vanishes).
     */
    onMutateError: (e: Error) => void;
}

/** A local change not yet settled */
export interface PendingChange {
    /** Before the change (to compute sidebar count deltas) */
    before: ViewTask | null;
    /** After the change; `null` = this row should disappear from all lists (deleted) */
    after: ViewTask | null;
    /**
     * **Which fields this change actually touched** — only these are compared when dropping the overlay.
     *
     * Why not compare all fields: `overdue` / `isToday` derive from "today" and are unrelated to this write;
     * using them would make the overlay never drop (UI keeps optimistic values forever, SQL never catches up).
     * Nor compare with `before`: `before` may come from a previous pending entry, not necessarily the SQL row.
     */
    keys: (keyof ViewTask)[];
}

/** Field-level equality — `tags` is an array, compare item by item */
function same(a: unknown, b: unknown): boolean {
    return Array.isArray(a) && Array.isArray(b)
        ? a.length === b.length && a.every((x, i) => x === b[i])
        : a === b;
}

export interface TaskStore {
    subscribe: (fn: () => void) => () => void;
    /**
     * Version number, +1 on each change.
     *
     * For `useSyncExternalStore`: it needs a **stable comparable** snapshot;
     * returning `items()` directly (a new array each time) would re-render forever.
     */
    version: () => number;
    getView: () => ViewId;
    setView: (v: ViewId) => void;
    /** Rows the current view should render (with uncommitted changes overlaid) */
    items: () => ViewTask[];
    /** Whether the latest snapshot belongs to the current view (false while switching views) */
    viewReady: () => boolean;
    /** Increments only when a server snapshot lands (not on local optimistic changes) */
    baseVersion: () => number;
    /** Sidebar counts (with uncommitted changes overlaid) */
    counts: () => Record<SmartListId, number>;
    status: () => StoreStatus;
    /** Fetch a snapshot */
    refresh: () => Promise<void>;
    /**
     * One local change.
     *
     * `after` is provided by the caller as the "locally computed result" — it determines both what the UI immediately becomes
     * and which lists this change affects. `null` means the row should disappear (deleted).
     */
    mutate: (id: string, after: ViewTask | null, run: () => Promise<unknown>, options?: { rethrow?: boolean; waitForRefresh?: boolean }) => Promise<void>;
    /**
     * A task was created → **optimistic insert**.
     *
     * `mutate()` can only edit rows "already in the snapshot"; creation has no old row, so it used to
     * "write then refresh once". But writes have ~2.5s SQL visibility delay, so that refresh necessarily
     * returned a snapshot **without it**, and nothing triggered another refresh (App's `subscribe` is a no-op,
     * no polling) → real-device symptom: "created, invisible until restart".
     *
     * So creation follows the same rule as `mutate()`: apply the locally computed result first, then let SQL reconcile.
     */
    add: (row: ViewTask) => void;
    /**
     * Create a task — **effective the instant Enter is pressed**.
     *
     * First put `fromNewTask(input)` in the overlay with a local temp id (kernel round-trip of hundreds of ms / seconds
     * shouldn't leave users staring at an empty calendar); when `run()` gets the real document id, re-attach the placeholder to it,
     * then reconcile with SQL as usual; if `run()` returns null or throws, drop the placeholder.
     */
    create: (input: NewTask, run: () => Promise<string | null>) => Promise<boolean>;
    /** External (kernel push) says data changed — debounced refresh */
    pokeKernelChange: () => void;
    /** Cancel a local change **not yet settled** (e.g. delayed delete undone within grace period) */
    cancelPending: (id: string) => void;
    /** Apply a change written by another layer (block menu / title menu / task doc bar / task promotion), to be reconciled by SQL */
    observeExternal: (id: string, after: ViewTask | null) => void;
    /** Roll back an external optimistic change whose write failed */
    cancelExternal: (id: string) => void;
    /**
     * Overlay uncommitted changes onto **any set of rows**.
     *
     * Smart lists/board/matrix are fine with `items()`, but the calendar uses its own
     * `loadRange` (one month only), so callers must overlay pending —
     * otherwise after dragging a date, the cell still shows it in the old place (hit on real devices).
     */
    applyPending: (rows: ViewTask[]) => ViewTask[];
}

export interface StoreStatus {
    state: "loading" | "ready" | "error";
    error: string;
}

const EMPTY_COUNTS: Record<SmartListId, number> = {
    today: 0, tomorrow: 0, next7: 0, inbox: 0, all: 0, done: 0,
};

/**
 * Whether this task should currently appear in this view.
 *
 * Smart lists have date/completion membership (see `smartListsOf`);
 * board and matrix only show open tasks; calendar and stats aren't filtered here
 * (their data comes from other SQL; see README).
 */
export function belongsTo(task: ViewTask, view: ViewId, today: string): boolean {
    if (view === "board" || view === "matrix") {
        return task.done === null;
    }
    if (view === "calendar" || view === "stats") {
        return true;
    }
    return smartListsOf(task, today).includes(view);
}

/**
 * Derive rows to render: **pending overrides base**.
 *
 * - In base and pending → use the pending version; if pending says it no longer belongs
 *   to this view, omit it (e.g. a just-completed task leaves "Today")
 * - Not in base, only pending → add it, **at the front**
 */
export function deriveTasks(
    base: ViewTask[],
    pending: Map<string, PendingChange>,
    view: ViewId,
    today: string,
): ViewTask[] {
    if (pending.size === 0) {
        return base;
    }
    const out: ViewTask[] = [];
    for (const r of base) {
        if (pending.has(r.id)) {
            continue; // handled below via pending
        }
        out.push(r);
    }
    const add: ViewTask[] = [];
    for (const [id, p] of pending) {
        if (!p.after) {
            continue; // deleted
        }
        if (!belongsTo(p.after, view, today)) {
            continue;
        }
        const at = out.findIndex(t => t.id === id);
        if (at >= 0) {
            out[at] = p.after; // replace in place, preserving sort position
        } else {
            add.push(p.after);
        }
    }
    return add.length ? [...add, ...out] : out;
}

/**
 * **Does this snapshot already reflect** this uncommitted change?
 *
 * Dropping pending is "handing the UI back to SQL". But the SQL snapshot may not have caught up —
 * one refresh carrying a **pre-write snapshot** landing after the drop would redisplay the old row.
 * Real-device symptom: click complete → row disappears → immediately reappears → disappears again after a second or two.
 *
 * So the invariant is: **only when data proves the change landed may the overlay be dropped.**
 *
 * ⚠️ "Row not in results" is evidence only when **the old state would have appeared in this view**.
 *    Otherwise "this view never contained it" is misread as "landed", dropping the overlay early.
 *
 * ⚠️ The criterion must not depend on "write settled": `setAttrsAndWait` **polls only every 120ms**,
 *    so even after SQL sees the new value the flag may be up to 120ms late. A refresh in that window
 *    sees "base already includes the change, overlay not dropped" → delta added twice
 *    (real device: 1 list row, sidebar says 2). Trusting data instead of the flag avoids this.
 */
function snapshotReflects(
    id: string,
    p: PendingChange,
    rows: ViewTask[],
    view: ViewId,
    today: string,
): boolean {
    const row = rows.find(t => t.id === id);
    const couldHaveBeenListed = !!p.before && belongsTo(p.before, view, today);
    if (!p.after) {
        return !row && couldHaveBeenListed; // deleted
    }
    if (row) {
        // Row still present: check whether **the fields this change touched** caught up.
        //
        // This used to compare only `done`, so changes that don't touch done (rename / reschedule / priority)
        // were misread as "landed" on the first refresh with a pre-write snapshot, the overlay dropped early,
        // and the UI reverted to old values. Real-device repro: title edited successfully on the detail page, DB correct,
        // list still showed the old title — **only restarting the App showed the new one**.
        const after = p.after;
        return p.keys.every(k => same(row[k], after[k]));
    }
    // Row gone: only "the old state should have been in this view" proves it was filtered out
    return couldHaveBeenListed;
}

/** Apply pending deltas onto sidebar counts (counts come from SQL and may lag) */
export function deriveCounts(
    base: Record<SmartListId, number>,
    pending: Map<string, PendingChange>,
    today: string,
): Record<SmartListId, number> {
    if (pending.size === 0) {
        return base;
    }
    const next = { ...base };
    const bump = (t: ViewTask | null, sign: number): void => {
        if (!t) {
            return;
        }
        for (const id of smartListsOf(t, today)) {
            next[id] = Math.max(0, next[id] + sign);
        }
    };
    for (const p of pending.values()) {
        // Note: entries already acknowledged by a snapshot are removed from pending in refresh,
        // so everything reaching here is "not yet in base" — adding the delta directly is right
        bump(p.before, -1);
        bump(p.after, +1);
    }
    return next;
}

export function createTaskStore(deps: TaskStoreDeps): TaskStore {
    let view: ViewId = "today";
    let base: ViewTask[] = [];
    let baseView: ViewId | null = null;
    let baseVersion = 0;
    let baseCounts: Record<SmartListId, number> = { ...EMPTY_COUNTS };
    let status: StoreStatus = { state: "loading", error: "" };

    const pending = new Map<string, PendingChange>();
    /** Ids already settled whose pending can be dropped */
    /** Generation number: only the latest refresh result may land */
    let gen = 0;
    /** Sequence for local placeholder ids (only needs to be unique within this store's lifetime) */
    let localSeq = 0;
    let kernelTimer: ReturnType<typeof setTimeout> | null = null;
    const listeners = new Set<() => void>();
    let version = 0;

    const notify = (): void => {
        version += 1;
        for (const fn of [...listeners]) {
            fn();
        }
    };

    const refresh = async (): Promise<void> => {
        const mine = ++gen;
        try {
            const requestedView = view;
            const { tasks: rows, counts: c } = await deps.loadWithCounts(requestedView, deps.today());
            if (mine !== gen) {
                return; // A newer refresh exists; discard this one
            }
            base = rows;
            baseView = requestedView;
            baseVersion += 1;
            baseCounts = c;
            // ★ The criterion to drop the overlay is **whether this snapshot itself proves the change landed**,
            //   not "write settled" — the latter lags up to 120ms
            //   (setAttrsAndWait polling interval), and landing in that window double-counts
            //   (real device: 1 list row, sidebar says 2).
            for (const [id, p] of [...pending]) {
                if (snapshotReflects(id, p, rows, view, deps.today())) {
                    pending.delete(id); // base already includes it; drop the overlay
                }
            }
            status = { state: "ready", error: "" };
        } catch (e) {
            if (mine !== gen) {
                return;
            }
            status = { state: "error", error: (e as Error)?.message ?? String(e) };
        }
        notify();
    };

    return {
        subscribe(fn) {
            listeners.add(fn);
            return () => {
                listeners.delete(fn);
            };
        },

        version: () => version,

        getView: () => view,

        setView(v) {
            if (v === view) {
                return;
            }
            view = v;
            notify(); // Switch nav highlight first; data arrives after
            void refresh();
        },

        items: () => baseView === view
            ? deriveTasks(base, pending, view, deps.today())
            : deriveTasks([], pending, view, deps.today()),
        viewReady: () => baseView === view,
        baseVersion: () => baseVersion,

        applyPending(rows) {
            if (pending.size === 0) {
                return rows;
            }
            const out: ViewTask[] = [];
            for (const r of rows) {
                const p = pending.get(r.id);
                if (!p) {
                    out.push(r);
                } else if (p.after) {
                    out.push(p.after);
                }
                // p.after === null → deleted, drop it
            }
            const seen = new Set(out.map(t => t.id));
            for (const [id, p] of pending) {
                if (p.after && !seen.has(id)) {
                    out.push(p.after); // Moved in from outside the range must also appear
                }
            }
            return out;
        },
        counts: () => deriveCounts(baseCounts, pending, deps.today()),
        status: () => status,

        refresh,

        add(after) {
            /**
             * `keys: []` is **deliberate**: creation has no "fields before the change" to compare, so the only criterion
             * is "this row already appeared in the snapshot".
             *
             * Why not use title/due as conditions: `createTaskDoc`'s contract is
             * **write all attributes at once** (not "create then patch"), so there's no intermediate state
             * "row visible, attributes lagging"; conversely listing fields is risky — if one written value
             * differs from the optimistic value (e.g. tags comma order, unwritten `custom-*` as empty string),
             * the overlay would never drop and the UI would stay on local values forever.
             *
             * Once the row really appears, SQL wins (edits to the title from another device/plugin are visible too).
             */
            pending.set(after.id, { before: null, after, keys: [] });
            notify(); // UI effective immediately (calendar picks it up via `applyPending`)
            void refresh(); // Reconcile start: once SQL catches up this pending drops automatically
        },

        async create(input, run) {
            const tempId = `${LOCAL_ID_PREFIX}${++localSeq}`;
            const row = fromNewTask(tempId, input, deps.today());
            pending.set(tempId, { before: null, after: row, keys: [] });
            notify(); // Don't wait for the kernel: shown on the Enter frame
            return run().then((id) => {
                const p = pending.get(tempId);
                if (!p) {
                    return false;
                }
                pending.delete(tempId);
                if (id && p.after) {
                    // Re-attach to the real id: only then can SQL returning the real id drop this overlay
                    pending.set(id, { before: null, after: { ...p.after, id }, keys: [] });
                    notify();
                    void refresh();
                    return true;
                }
                notify(); // Failure (or caller already cancelled) → placeholder disappears; caller toasts the real error
                return false;
            }).catch((e) => {
                pending.delete(tempId);
                notify();
                deps.onMutateError(e as Error);
                return false;
            });
        },

        async mutate(id, after, run, options) {
            const known = deriveTasks(base, pending, view, deps.today()).find(t => t.id === id)
                ?? pending.get(id)?.after
                ?? null;
            // Reconcile only on fields that **actually changed** (see `PendingChange.keys`)
            const keys = after && known
                ? (Object.keys(after) as (keyof ViewTask)[]).filter(k => !same(after[k], known[k]))
                : [];
            pending.set(id, { before: pending.get(id)?.before ?? known, after, keys });
            notify(); // UI effective immediately
            try {
                await run();
            } catch (e) {
                // Write failed: drop this optimistic change, return to SQL truth, and tell the caller
                pending.delete(id);
                notify();
                if (options?.waitForRefresh === false) {
                    void refresh();
                } else {
                    await refresh();
                }
                if (options?.rethrow) {
                    throw e;
                }
                deps.onMutateError(e as Error);
                return;
            }
            if (options?.waitForRefresh === false) {
                void refresh();
                return;
            }
            await refresh();
        },

        cancelPending(id) {
            if (pending.delete(id)) {
                notify();
                void refresh();
            }
        },

        observeExternal(id, after) {
            const known = deriveTasks(base, pending, view, deps.today()).find(t => t.id === id)
                ?? pending.get(id)?.after
                ?? null;
            const keys = after && known
                ? (Object.keys(after) as (keyof ViewTask)[]).filter(k => !same(after[k], known[k]))
                : [];
            pending.set(id, { before: pending.get(id)?.before ?? known, after, keys });
            notify();
            void refresh();
        },

        cancelExternal(id) {
            if (pending.delete(id)) {
                notify();
                void refresh();
            }
        },

        pokeKernelChange() {
            if (kernelTimer !== null) {
                return; // Coalesce the same batch of changes
            }
            kernelTimer = setTimeout(() => {
                kernelTimer = null;
                void refresh();
            }, 150);
        },
    };
}
