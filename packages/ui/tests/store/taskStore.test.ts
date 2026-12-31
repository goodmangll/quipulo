import type { TaskStoreDeps } from "@quipulo/ui/store/taskStore";
import type { ViewTask } from "@quipulo/ui/views/model";
import { createTaskStore } from "@quipulo/ui/store/taskStore";
import { describe, expect, it, vi } from "vitest";

const TODAY = "20260926";

function task(over: Partial<ViewTask> = {}): ViewTask {
    return {
        id: "T1", title: "Task One", due: TODAY, start: null, day: TODAY,
        priority: "none", list: "", repeat: null, hasReminder: false,
        path: "/Task One", done: null, pinned: false,
        overdue: false, isToday: true, tags: [],
        ...over,
    };
}

function deps(opts: { open?: ViewTask[]; done?: ViewTask[] } = {}) {
    const state = { open: [...(opts.open ?? [])], done: [...(opts.done ?? [])] };
    const d = {
        today: () => TODAY,
        now: () => `${TODAY}2300`,
        onMutateError: vi.fn(),
        sql: () => state,
        // ★ tests must also fetch in one call: real host does exactly that,
        //   splitting the mock into two calls would miss misaligned-query bugs
        load: vi.fn(async (v: string) =>
            v === "done" ? [...state.done] : v === "all" ? [...state.open]
                : [...state.open].filter(t => t.due === TODAY)),
        counts: vi.fn(),
        loadWithCounts: vi.fn(async (v: string) => ({
            tasks: v === "done" ? [...state.done] : v === "all" ? [...state.open]
                : [...state.open].filter(t => t.due === TODAY),
            counts: {
                today: state.open.filter(t => t.due === TODAY).length,
                tomorrow: 0, next7: 0, inbox: 0,
                all: state.open.length, done: state.done.length,
            },
        })),
    };
    return d as unknown as TaskStoreDeps & {
        sql: () => { open: ViewTask[]; done: ViewTask[] };
        load: ReturnType<typeof vi.fn>;
        counts: ReturnType<typeof vi.fn>;
        loadWithCounts: ReturnType<typeof vi.fn>;
        onMutateError: ReturnType<typeof vi.fn>;
    };
}

const never = async () => new Promise<void>(() => {});

describe("TaskStore · today is read dynamically", () => {
    it("refresh and membership use the current day after midnight", async () => {
        let day = "20260926";
        const loadWithCounts = vi.fn(async () => ({
            tasks: [] as ViewTask[],
            counts: { today: 0, tomorrow: 0, next7: 0, inbox: 0, all: 0, done: 0 },
        }));
        const s = createTaskStore({
            today: () => day,
            now: () => `${day}2300`,
            loadWithCounts,
            onMutateError: () => {},
        });
        await s.refresh();
        expect(loadWithCounts).toHaveBeenLastCalledWith("today", "20260926");
        day = "20260927";
        await s.refresh();
        expect(loadWithCounts).toHaveBeenLastCalledWith("today", "20260927");
    });
});

describe("TaskStore · derived view: render = base + pending", () => {
    it("a just-completed task disappears from Today and appears in Done immediately", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        expect(s.items().map(t => t.id)).toEqual(["T1"]);

        void s.mutate("T1", task({ done: `${TODAY}2300` }), never);

        expect(s.items()).toEqual([]);
        s.setView("done");
        expect(s.items().map(t => t.id)).toEqual(["T1"]);
    });

    it("sidebar counts stay in sync: today -1, all -1, done +1", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        void s.mutate("T1", task({ done: `${TODAY}2300` }), never);
        const c = s.counts();
        expect(c.today).toBe(0);
        expect(c.all).toBe(0);
        expect(c.done).toBe(1);
    });

    it("added rows sort first (a just-completed task is the newest in Done anyway)", async () => {
        const d = deps({ done: [task({ id: "OLD", done: `${TODAY}1000` })] });
        const s = createTaskStore(d);
        s.setView("done");
        await s.refresh();
        void s.mutate("NEW", task({ id: "NEW", done: `${TODAY}2300` }), never);
        expect(s.items().map(t => t.id)).toEqual(["NEW", "OLD"]);
    });

    it("board shows only open tasks: completed task disappears from board immediately", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        s.setView("board");
        await s.refresh();
        expect(s.items()).toHaveLength(1);
        void s.mutate("T1", task({ done: `${TODAY}2300` }), never);
        expect(s.items()).toHaveLength(0);
    });

    it("delete (after=null) → immediately disappears from all lists", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        void s.mutate("T1", null, never);
        expect(s.items()).toEqual([]);
        expect(s.counts().today).toBe(0);
    });
});

describe("TaskStore · settle and reconcile", () => {
    it("refreshes once after write settles; pending removed and SQL becomes source of truth", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();

        await s.mutate("T1", task({ done: `${TODAY}2300` }), async () => {
            await new Promise(r => setTimeout(r, 5));
            const st = d.sql();
            st.open.length = 0;
            st.done.push(task({ done: `${TODAY}2300` }));
        });

        s.setView("done");
        await new Promise(r => setTimeout(r, 10));
        expect(s.items().map(t => t.id)).toEqual(["T1"]);
        expect(s.counts().done).toBe(1);
    });

    it("★ a refresh started before the click must not overwrite the optimistic result", async () => {
        const d = deps({ open: [task()] });
        let slow = false;
        d.load.mockImplementation(async (v: string) => {
            const snap = v === "done" ? [] : [task()];
            if (slow) {
                await new Promise(r => setTimeout(r, 40));
            }
            return snap;
        });
        const s = createTaskStore(d);
        await s.refresh();

        slow = true;
        void s.refresh();
        void s.mutate("T1", task({ done: `${TODAY}2300` }), never);

        await new Promise(r => setTimeout(r, 80));
        expect(s.items()).toEqual([]);
    });

    it("failed write rolls back optimistic change and hands error to caller", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();

        await s.mutate("T1", task({ done: `${TODAY}2300` }), async () => {
            throw new Error("Network failed");
        });

        // errors are handled by caller (toast), not stored in view loading state —
        // stored there, the next successful refresh overwrites it; on device the error flashes by
        expect(d.onMutateError).toHaveBeenCalledTimes(1);
        expect(((d.onMutateError as ReturnType<typeof vi.fn>).mock.calls[0][0] as Error).message).toBe("Network failed");
        expect(s.status().state).toBe("ready");
        expect(s.items().map(t => t.id)).toEqual(["T1"]); // back to open
        expect(s.counts().today).toBe(1);
    });

    it("rethrow option lets the editor report failures instead of toasting and closing", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();

        await expect(s.mutate("T1", task({ title: "New title" }), async () => {
            throw new Error("Save failed");
        }, { rethrow: true })).rejects.toThrow("Save failed");

        expect(d.onMutateError).not.toHaveBeenCalled();
        expect(s.items()[0]?.title).toBe("Task One");
    });

    it("stale refresh results do not apply (earlier request finishing later must not overwrite)", async () => {
        const d = deps({ open: [task()] });
        let first = true;
        d.load.mockImplementation(async (v: string) => {
            if (v === "done") {
                return [];
            }
            if (first) {
                first = false;
                await new Promise(r => setTimeout(r, 40));
                return [];
            }
            return [task()];
        });
        const s = createTaskStore(d);
        void s.refresh();
        s.setView("all");
        await new Promise(r => setTimeout(r, 80));
        expect(s.items().map(t => t.id)).toEqual(["T1"]);
    });

    it("kernel push triggers refresh, and same-batch pushes coalesce into one", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        const before = d.loadWithCounts.mock.calls.length;
        s.pokeKernelChange();
        s.pokeKernelChange();
        s.pokeKernelChange();
        await new Promise(r => setTimeout(r, 250));
        expect(d.loadWithCounts.mock.calls.length).toBe(before + 1);
    });
});

describe("TaskStore · applyPending: for range-fetching views like calendar", () => {
    const mk = (id: string, day: string) => task({ id, due: day, day });

    it("returns input unchanged when nothing changed (hot path avoids copying)", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        const rows = [task()];
        expect(s.applyPending(rows)).toBe(rows);
    });

    it("rescheduled item appears on its new day (calendar buckets by t.day)", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        void s.mutate("T1", mk("T1", "20260930"), never);
        const out = s.applyPending([mk("T1", TODAY)]);
        expect(out.map(t => t.day)).toEqual(["20260930"]);
    });

    it("item moved in from outside range also appears (otherwise dragging outside month makes it vanish)", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        void s.mutate("T9", mk("T9", "20261005"), never);
        expect(s.applyPending([]).map(t => t.id)).toEqual(["T9"]);
    });

    it("deleted item is removed from results", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        void s.mutate("T1", null, never);
        expect(s.applyPending([mk("T1", TODAY)])).toEqual([]);
    });

    it("unrelated rows are untouched", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        void s.mutate("T1", mk("T1", "20260930"), never);
        expect(s.applyPending([mk("T1", TODAY), mk("OTHER", TODAY)]).map(t => t.id))
            .toEqual(["T1", "OTHER"]);
    });
});

describe("TaskStore · drop overlay only when data proves change took effect (root cause of occasional reverts)", () => {
    it("★ write settled but SQL still stale → **must not** bring back the just-completed task", async () => {
        // Real-device symptom: tap complete → row disappears → immediately reappears → vanishes again a second later.
        // Mechanism: dropping pending hands UI back to SQL, whose snapshot may still be
        // pre-write (index takes ~2.5s to catch up). Once old snapshot lands, row returns.
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        expect(s.items().map(t => t.id)).toEqual(["T1"]);

        // write "settled", but SQL side still has old value (simulates lagging index)
        await s.mutate("T1", task({ done: `${TODAY}2300` }), async () => { /* settled, but SQL unchanged */ });

        // assertion: no revert allowed
        expect(s.items()).toEqual([]);
    });

    it("after SQL catches up, overlay drops normally (must not linger)", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();

        await s.mutate("T1", task({ done: `${TODAY}2300` }), async () => { /* SQL still stale */ });
        expect(s.items()).toEqual([]);

        // index catches up: SQL now shows it as completed
        const st = d.sql();
        st.open.length = 0;
        st.done.push(task({ done: `${TODAY}2300` }));
        await s.refresh();
        await s.refresh(); // refresh again to confirm overlay is removed
        expect(s.items()).toEqual([]);
        // and it really is in Done, not hidden behind the overlay
        s.setView("done");
        await new Promise(r => setTimeout(r, 10));
        expect(s.items().map(t => t.id)).toEqual(["T1"]);
    });

    it("same for uncomplete: SQL still stale (row still marked done) → must not hide it", async () => {
        const d = deps({ done: [task({ id: "T1", done: `${TODAY}2300` })] });
        const s = createTaskStore(d);
        s.setView("done");
        await s.refresh();
        expect(s.items().map(t => t.id)).toEqual(["T1"]);

        await s.mutate("T1", task({ done: null }), async () => { /* SQL unchanged */ });
        // it should disappear from Done (locally changed to open) —
        // but SQL still says completed, so overlay must stay or it pops back
        expect(s.items()).toEqual([]);
    });

    it("★ same for rename: SQL still has old title → no revert (or user thinks edit failed)", async () => {
        // Real scenario (reproduced on device): edit title in detail page → back to list → list still shows old title,
        // though DB is already correct; **only restarting the app shows the new title**.
        // Mechanism is identical to complete, except the changed field isn't done — exposing a narrow criterion:
        // when row still exists it only compared done, so changes not touching done were treated as applied and dropped early.
        const d = deps({ open: [task({ title: "Old title" })] });
        const s = createTaskStore(d);
        await s.refresh();
        expect(s.items()[0].title).toBe("Old title");

        await s.mutate("T1", task({ title: "New title" }), async () => { /* SQL still stale */ });

        expect(s.items()[0].title).toBe("New title");
    });

    it("★ same for reschedule: SQL still has old date → no revert", async () => {
        const d = deps({ open: [task({ due: TODAY, day: TODAY })] });
        const s = createTaskStore(d);
        s.setView("all");
        await s.refresh();

        await s.mutate("T1", task({ due: "20260927", day: "20260927" }), async () => { /* SQL still stale */ });

        expect(s.items()[0].due).toBe("20260927");
    });
});

describe("TaskStore · list and counts must be fetched in one call (root cause of occasional sidebar 2 vs list 1)", () => {
    it("★ refresh calls only loadWithCounts, not load and counts separately", async () => {
        // two separate queries can straddle index commit: counts sees the write, list does not yet.
        // overlay is correctly kept (list can't prove it), but delta is added to a base that already includes it
        // → double count. On device: sidebar says Done 2 while list has 1 row.
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        expect(d.loadWithCounts).toHaveBeenCalled();
        expect(d.counts).not.toHaveBeenCalled();
    });

    it("list and counts share one snapshot → self-consistent before and after overlay drops", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();

        // write settled but SQL not caught up: list says open, counts says done=0 + overlay = 1
        await s.mutate("T1", task({ done: `${TODAY}2300` }), async () => { /* SQL unchanged */ });
        expect(s.items()).toEqual([]);
        expect(s.counts().done).toBe(1);
        expect(s.counts().all).toBe(0);
    });
});

describe("TaskStore · dropping overlay must not rely on write-settled flag", () => {
    it("★ snapshot already includes change but write not yet settled → must not double count", async () => {
        // Real-device mechanism: setAttrsAndWait polls only every 120ms. After index commits at t,
        // SQL sees new value immediately, while settle flag lags by up to 120ms.
        // A refresh landing in that window sees base already includes change, overlay still present —
        // delta added a second time: list 1 row, sidebar 2.
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        s.setView("done");
        await s.refresh();
        expect(s.counts().done).toBe(0);

        let settleLater: () => void = () => undefined;
        const p = s.mutate("T1", task({ done: `${TODAY}2300` }), async () => new Promise<void>((r) => { settleLater = r; }));

        // SQL caught up first (index committed) while write promise has not resolved
        const st = d.sql();
        st.open.length = 0;
        st.done.push(task({ done: `${TODAY}2300` }));
        await s.refresh();

        // assertion: count must not be 2
        expect(s.items().map(t => t.id)).toEqual(["T1"]);
        expect(s.counts().done).toBe(1);

        settleLater();
        await p;
        expect(s.counts().done).toBe(1);
    });

    it("when snapshot hasn't caught up, overlay still adds delta (cannot drop early)", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        s.setView("done");
        await s.refresh();

        void s.mutate("T1", task({ done: `${TODAY}2300` }), async () => new Promise(() => {}));
        expect(s.counts().done).toBe(1);
        expect(s.items().map(t => t.id)).toEqual(["T1"]);
    });
});

/**
 * Creating = **optimistic insert**.
 *
 * Why its own group: `mutate()` only edits rows already in snapshot; create has no old row,
 * and writes take ~2.5s to become visible in SQL (hard constraint at top of `taskStore`).
 * Creating used to "write then refresh once" — that refresh always hits the lag window and returns a snapshot **without it**,
 * after which nothing triggers another refresh (App-side `subscribe` is a no-op, no polling).
 * Real-device symptom: after creating, back in list/calendar **the task is gone**; only app restart shows it.
 *
 * So `add()` follows the same rule as `mutate()`: apply locally computed result to UI first,
 * then reconcile with SQL — dropping the overlay still requires snapshot proving it exists.
 */
describe("TaskStore · creating uses optimistic insert (otherwise task is invisible during index lag)", () => {
    it("★ new task appears immediately in its view, and refresh returning stale snapshot does not remove it", async () => {
        const d = deps({ open: [] });
        const s = createTaskStore(d);
        await s.refresh();
        expect(s.items()).toEqual([]);

        s.add(task({ id: "NEW", title: "Just created" }));

        // `add()` starts its own reconcile refresh; SQL doesn't have it yet (index lag)
        await new Promise(r => setTimeout(r, 10));
        expect(s.items().map(t => t.id)).toEqual(["NEW"]);
        expect(s.items()[0]?.title).toBe("Just created");
    });

    it("★ sidebar counts immediately +1, no double count after SQL catches up", async () => {
        const d = deps({ open: [] });
        const s = createTaskStore(d);
        await s.refresh();

        s.add(task({ id: "NEW", title: "Just created" }));
        expect(s.counts().today).toBe(1);
        expect(s.counts().all).toBe(1);

        // SQL caught up: base includes it → overlay must be dropped, count stays 1 (not 2)
        d.sql().open.push(task({ id: "NEW", title: "Just created" }));
        await s.refresh();
        expect(s.counts().today).toBe(1);
        expect(s.counts().all).toBe(1);
        expect(s.items().map(t => t.id)).toEqual(["NEW"]);
    });

    it("new task not belonging to current view (different date) does not leak in", async () => {
        const d = deps({ open: [] });
        const s = createTaskStore(d);
        await s.refresh();

        s.add(task({ id: "FAR", due: "20261001", day: "20261001", isToday: false }));

        expect(s.items()).toEqual([]);
    });

    it("★ calendar (range-fetching view): applyPending must layer new tasks on top", async () => {
        // calendar uses `host.loadRange`; SQL doesn't have it yet — without pending layer, new task missing from calendar
        const d = deps({ open: [] });
        const s = createTaskStore(d);
        await s.refresh();

        s.add(task({ id: "NEW", title: "Just created" }));

        expect(s.applyPending([]).map(t => t.id)).toEqual(["NEW"]);
    });

    it("after SQL catches up, SQL wins (title changed elsewhere must be shown)", async () => {
        const d = deps({ open: [] });
        const s = createTaskStore(d);
        await s.refresh();

        s.add(task({ id: "NEW", title: "Just created" }));

        // another device/plugin changed title simultaneously, SQL shows new title first
        d.sql().open.push(task({ id: "NEW", title: "Changed elsewhere" }));
        await s.refresh();
        expect(s.items()[0]?.title).toBe("Changed elsewhere");
    });
});

describe("TaskStore · view switch readiness", () => {
    it("does not expose the old snapshot while the new view is loading", async () => {
        const d = deps({ open: [task()] });
        let release: () => void = () => {};
        type Loaded = Awaited<ReturnType<TaskStoreDeps["loadWithCounts"]>>;
        const load = d.loadWithCounts as unknown as (v: string) => Promise<Loaded>;
        d.loadWithCounts = vi.fn(async (v: string): Promise<Loaded> => {
            if (v === "tomorrow") {
                await new Promise<void>((resolve) => { release = resolve; });
                return {
                    tasks: [task({ id: "T2", title: "Tomorrow task", due: "20260927", day: "20260927", isToday: false })],
                    counts: { today: 0, tomorrow: 1, next7: 1, inbox: 0, all: 1, done: 0 },
                };
            }
            return load(v);
        });
        const s = createTaskStore(d);
        await s.refresh();
        expect(s.viewReady()).toBe(true);
        expect(s.items().map(t => t.title)).toEqual(["Task One"]);

        s.setView("tomorrow");
        expect(s.viewReady()).toBe(false);
        expect(s.items()).toEqual([]);

        release();
        await vi.waitFor(() => expect(s.viewReady()).toBe(true));
        expect(s.items().map(t => t.title)).toEqual(["Tomorrow task"]);
    });

    it("keeps local pending changes visible across a view switch", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        void s.mutate("T1", task({ done: `${TODAY}2300` }), never);
        expect(s.items()).toEqual([]);

        s.setView("done");
        expect(s.viewReady()).toBe(false);
        expect(s.items().map(t => t.id)).toEqual(["T1"]);
    });
});

describe("TaskStore · background refresh for editor saves", () => {
    it("waitForRefresh:false resolves after the write while SQL reconciliation is still pending", async () => {
        const d = deps({ open: [task()] });
        const s = createTaskStore(d);
        await s.refresh();
        type Loaded = Awaited<ReturnType<TaskStoreDeps["loadWithCounts"]>>;
        const baseLoad = d.loadWithCounts as unknown as (v: string) => Promise<Loaded>;
        let release: () => void = () => {};
        d.loadWithCounts = vi.fn(async (): Promise<Loaded> => {
            await new Promise<void>((resolve) => { release = resolve; });
            return baseLoad("today");
        });

        let resolved = false;
        const promise = s.mutate("T1", task({ title: "New title" }), async () => {}, { waitForRefresh: false });
        void promise.then(() => { resolved = true; });
        await new Promise(r => setTimeout(r, 0));
        expect(resolved).toBe(true);
        expect(s.items()[0]?.title).toBe("New title");
        expect(release).toBeTypeOf("function");
        release();
        await vi.waitFor(() => expect(s.status().state).toBe("ready"));
    });
});
