import type { ViewHost, ViewId } from "../../src/views/host";
import type { ViewTask } from "../../src/views/model";
import type { SmartListId } from "../../src/views/query";
import type { ViewNav } from "../../src/views/viewNav";
// @vitest-environment happy-dom
import { enI18n } from "@quipulo/i18n";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VIEW_TABS } from "../../src/views/host";
import { createLocalWriteHub } from "../../src/views/localWrites";
import { TabApp } from "../../src/views/TabApp";
import { createViewNav } from "../../src/views/viewNav";

afterEach(cleanup);

const TODAY = "20260926";

function task(over: Partial<ViewTask> = {}): ViewTask {
    return {
        id: "T1", title: "Task one", due: TODAY, start: null, day: TODAY,
        priority: "none", list: "", repeat: null, hasReminder: false,
        path: "/Task one", done: null, pinned: false,
        overdue: false, isToday: true, tags: [],
        ...over,
    };
}

/**
 * A fake host that **simulates SiYuan write latency**.
 *
 * It must simulate it, or the thing under test can't be reproduced: real host's `load` / `counts` first wait
 * for in-flight writes to settle (plugin's withWriteBarrier), and write settle means SQL has only just caught up.
 * If mock load returned fixed data immediately, "SQL snapshot older than local state" would be unreproducible.
 *
 * So we maintain two "SQL-eye" lists: open (not completed) and done (completed).
 * `toggleDone` resolve moves them between lists — SQL updates only then.
 */
function makeHost(opts: {
    /** initially open */
    open?: ViewTask[];
    /** initially done */
    done?: ViewTask[];
    /** write latency (about 1300ms on device) */
    writeDelay?: number;
    /** extra delay: simulate SQL query itself taking tens of ms */
    readDelay?: number;
} = {}): ViewHost & { __sql: () => { open: ViewTask[]; done: ViewTask[] }; __poke: () => void; __nav: ViewNav } {
    let open = [...(opts.open ?? [])];
    let done = [...(opts.done ?? [])];
    const viewNav = createViewNav("today");
    let inflight: Promise<unknown> = Promise.resolve();
    const subscribers: (() => void)[] = [];
    const delay = async (ms: number) => new Promise(r => setTimeout(r, ms));

    const host = {
        __sql: () => ({ open, done }),
        __poke: () => { for (const f of [...subscribers]) { f(); } },
        __nav: viewNav,
        currentView: () => viewNav.current(),
        subscribeView: (cb: (view: ViewId) => void) => viewNav.subscribe(cb),
        publishCounts: (counts: Record<SmartListId, number>) => viewNav.setCounts(counts),
        today: () => TODAY,
        nowStamp: () => "202609262300",
        // read: wait for in-flight writes to settle first (same as plugin's withWriteBarrier)
        load: vi.fn(async (view: ViewId) => {
            await inflight;
            // ★ snapshot is fixed **when query starts** and returned after delay — real SQL works this way.
            //   without this, "reload started before click lands with stale snapshot" is unreproducible.
            const snap = view === "done" ? [...done] : view === "all" ? [...open]
                : [...open].filter(t => t.due === TODAY);
            if (opts.readDelay) { await delay(opts.readDelay); }
            return snap;
        }),
        counts: vi.fn(),
        // ★ real host fetches "list + counts in one call" (same SQL, same snapshot).
        //   mock must do same, or bugs like "two queries straddle index commit" can't be tested:
        //   on device we caught "list 1 row, sidebar done=2" — counts already included change,
        //   list didn't yet, overlay stayed while delta was added again.
        loadWithCounts: vi.fn(async (view: ViewId) => {
            await inflight;
            const snap = view === "done" ? [...done] : view === "all" ? [...open]
                : [...open].filter(t => t.due === TODAY);
            if (opts.readDelay) { await delay(opts.readDelay); }
            return {
                tasks: snap,
                counts: {
                    today: open.filter(t => t.due === TODAY).length,
                    tomorrow: 0, next7: 0, inbox: 0,
                    all: open.length, done: done.length,
                },
            };
        }),
        toggleDone: vi.fn(async (id: string) => {
            const p = (async () => {
                // write to DB: attrs take this long to become visible to SQL
                await delay(opts.writeDelay ?? 0);
                const t = open.find(x => x.id === id);
                if (t) {
                    open = open.filter(x => x.id !== id);
                    done = [{ ...t, done: "202609262300" }, ...done];
                }
            })();
            inflight = p.then(() => undefined, () => undefined);
            return p;
        }),
        subscribe: (onChange: () => void) => {
            subscribers.push(onChange);
            return () => {
                const i = subscribers.indexOf(onChange);
                if (i >= 0) { subscribers.splice(i, 1); }
            };
        },
        lists: vi.fn(async () => []),
        listsWithCounts: vi.fn(async () => [] as { name: string; count: number }[]),
        loadRange: vi.fn(async () => []),
        trends: vi.fn(async () => ({ created: [], done: [] })),
        distributions: vi.fn(async () => ({ byList: [], byPriority: [] })),
        openBlock: vi.fn(),
        openDetail: vi.fn(),
        setDue: vi.fn(async () => {}),
        setPriority: vi.fn(async () => {}),
        setList: vi.fn(async () => {}),
        createTask: vi.fn(async () => {}),
        childTasks: vi.fn(async () => []),
        addSubTask: vi.fn(async () => {}),
        linkToParent: vi.fn(async () => {}),
        detach: vi.fn(async () => {}),
        renameTask: vi.fn(async () => {}),
        setTags: vi.fn(async () => {}),
    } as unknown as ViewHost & { __sql: () => { open: ViewTask[]; done: ViewTask[] }; __poke: () => void; __nav: ViewNav };
    return host;
}

async function clickNav(host: { __nav: ViewNav }, label: string): Promise<void> {
    const tab = VIEW_TABS.find(t => enI18n.t(t.labelKey) === label);
    if (!tab) {
        throw new Error(`Unknown view: ${label}`);
    }
    await act(async () => {
        host.__nav.setView(tab.id);
    });
}

/** "N items" in main area title */
function mainCount(): string {
    const tab = document.querySelector(".quipulo-tab");
    const m = /(\d+)\s*items?/.exec(tab?.textContent ?? "");
    return m ? m[1] : "(no N items)";
}

describe("TabApp · navigation moved to left dock", () => {
    it("Tab no longer renders persistent nav or title dropdown", () => {
        render(<TabApp host={makeHost({ open: [task()] })} initialView="today" />);
        expect(document.querySelector(".quipulo-tab nav")).toBeNull();
        expect(document.querySelectorAll(".quipulo-tab [data-quipulo-nav]").length).toBe(0);
        expect(document.querySelector(".quipulo-tab [data-quipulo-nav-toggle]")).toBeNull();
        expect(document.querySelector(".quipulo-tab strong")?.textContent).toContain("Today");
    });

    it("switching view in left dock makes Tab switch and render too", async () => {
        const host = makeHost({ open: [task()] });
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(mainCount()).toBe("1"));

        await act(async () => {
            host.__nav.setView("calendar");
        });
        await waitFor(() => expect(document.querySelector(".quipulo-tab strong")?.textContent).toContain("Calendar"));
        // calendar opens week view by default (7 columns)
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(7));
    });
});

describe("TabApp · switching view during write (race seen on device)", () => {
    it("reload after write resolves must use **current** view, not old view at click time", async () => {
        const host = makeHost({ open: [task()], writeDelay: 60 });
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(mainCount()).toBe("1"));

        await act(async () => {
            (document.querySelector(".quipulo-row input[type=checkbox]") as HTMLInputElement).click();
        });
        // write hasn't returned yet, user already switched to Done
        await act(async () => { await clickNav(host, "Completed"); });
        await act(async () => { await new Promise(r => setTimeout(r, 150)); });

        const views = (host.loadWithCounts as ReturnType<typeof vi.fn>).mock.calls.map(c => c[0] as string);
        expect(views[views.length - 1]).toBe("done");
        expect(mainCount()).toBe("1");
        await waitFor(() => expect(host.__nav.counts()?.done).toBe(1));
    });

    it("stale reload results do not apply (earlier request finishing later must not overwrite)", async () => {
        // manually make first `load` very slow, later ones fast
        const host = makeHost({ open: [task()] });
        let first = true;
        (host.loadWithCounts as ReturnType<typeof vi.fn>).mockImplementation(async (view: ViewId) => {
            if (first) {
                first = false;
                await new Promise(r => setTimeout(r, 80));
                return { tasks: [], counts: { today: 0, tomorrow: 0, next7: 0, inbox: 0, all: 0, done: 0 } };
            }
            const tasks = view === "done" ? [{ ...task(), done: "202609262300" }] : [];
            return { tasks, counts: { today: tasks.length, tomorrow: 0, next7: 0, inbox: 0, all: tasks.length, done: tasks.length } };
        });

        render(<TabApp host={host} initialView="today" />);
        await act(async () => {
            await clickNav(host, "Completed");
            await new Promise(r => setTimeout(r, 20));
        });
        expect(mainCount()).toBe("1");

        // the slow (stale) one only returns now and must not change UI back to 0
        await act(async () => { await new Promise(r => setTimeout(r, 120)); });
        expect(mainCount()).toBe("1");
    });
});

describe("TabApp · switching view before write settle (local completion must cover stale snapshot)", () => {
    it("tap complete then immediately switch to Done should show it **right away**, without waiting for SQL", async () => {
        // simulate device: SQL takes 1.3s to catch up, so load(done) is empty right now
        const host = makeHost({ open: [task()], done: [], writeDelay: 200 });
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(mainCount()).toBe("1"));

        await act(async () => {
            (document.querySelector(".quipulo-row input[type=checkbox]") as HTMLInputElement).click();
        });

        // write still in flight, immediately switch to Done
        await act(async () => {
            await clickNav(host, "Completed");
        });

        // assertion: **immediately** has content (from local completion state), not waiting for SQL
        expect(mainCount()).toBe("1");
        const rows = document.querySelectorAll(".quipulo-row");
        expect(rows.length).toBe(1);
        expect(rows[0].textContent).toContain("Task one");
        await waitFor(() => expect(host.__nav.counts()?.done).toBe(1));
    });

    it("after write settles and SQL catches up, UI must not revert", async () => {
        const host = makeHost({ open: [task()], done: [], writeDelay: 60, readDelay: 20 });
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(mainCount()).toBe("1"));

        await act(async () => {
            (document.querySelector(".quipulo-row input[type=checkbox]") as HTMLInputElement).click();
            await clickNav(host, "Completed");
        });
        expect(mainCount()).toBe("1");

        // write resolves and triggers reload (SQL may still be stale here)
        await act(async () => {
            await new Promise(r => setTimeout(r, 150));
        });
        expect(mainCount()).toBe("1");
    });
});

describe("TabApp · refresh started before click (stale snapshot must not land)", () => {
    it("optimistic result is not overwritten when stale snapshot returns (device: task reappears today)", async () => {
        // writeDelay intentionally large: so when stale snapshot lands there is **no** newer reload yet,
        // otherwise generation guard drops it and overlay layer wouldn't be tested
        const host = makeHost({ open: [task()], readDelay: 250, writeDelay: 2000 });
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(mainCount()).toBe("1"));

        // simulate `ws-main`: an external refresh (write hasn't happened yet; its snapshot says "1 item today")
        await act(async () => {
            host.__poke();
            await new Promise(r => setTimeout(r, 30));
        });

        // while this slow query is in flight, tap complete
        await act(async () => {
            (document.querySelector(".quipulo-row input[type=checkbox]") as HTMLInputElement).click();
        });
        expect(mainCount()).toBe("0");

        // wait for that stale snapshot to land — it carries "1 item today" and **must not** overwrite optimistic result
        await act(async () => {
            await new Promise(r => setTimeout(r, 400));
        });
        // assertion happens before write settles (writeDelay 2000), so this moment relies entirely on overlay
        expect(host.__sql().open.length).toBe(1); // SQL still thinks it's open
        expect(mainCount()).toBe("0");
        expect(document.querySelectorAll(".quipulo-row").length).toBe(0);
    });
});

describe("★ links must not inherit SiYuan link blue", () => {
    /**
     * Root cause: SiYuan global styles set `color: var(--b3-theme-primary)` on `<a>`.
     * So any `<a>` without explicit color turns theme blue — measured on device:
     * in dark theme the unselected month/week/day toggle only reaches **2.92:1** (AA requires 4.5).
     * Fix is writing `color: inherit` (or semantic color) on each; this test prevents **missing one**.
     */
    const VIEWS = ["Today", "Tomorrow", "Next 7 days", "Unscheduled", "All", "Completed", "Board", "Calendar", "Matrix", "Stats"];

    it("every <a> in all 10 views has explicit color", async () => {
        const host = makeHost({ open: [task()] });
        render(<TabApp host={host} initialView="today" />);
        const offenders: string[] = [];
        for (const label of VIEWS) {
            await clickNav(host, label);
            await waitFor(() => {
                if (!document.querySelector(".quipulo-tab main")) {
                    throw new Error("Main area did not render");
                }
            });
            for (const a of document.querySelectorAll<HTMLAnchorElement>(".quipulo-tab a")) {
                if (!a.style.color) {
                    offenders.push(`${label}: <a>${(a.textContent ?? "").trim().slice(0, 12)}</a>`);
                }
            }
        }
        expect(offenders, `These <a> elements inherit SiYuan link blue:\n${offenders.join("\n")}`).toEqual([]);
    });
});

describe("★ list Enter-create: placeholder first, rebind to kernel id after", () => {
    it("smart-list header aligns with the same centered column as the list; non-list views keep full width", async () => {
        const host = makeHost({ open: [task()] });
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(document.querySelector("[data-quipulo-list-header-column='1']")).not.toBeNull());
        const headerColumn = document.querySelector("[data-quipulo-list-header-column='1']") as HTMLElement;
        const listColumn = document.querySelector("[data-quipulo-list-column='1']") as HTMLElement;
        expect(headerColumn.style.maxWidth).toBe("880px");
        expect(listColumn.style.maxWidth).toBe("880px");
        expect(headerColumn.parentElement?.style.justifyContent).toBe("center");

        cleanup();
        const boardHost = makeHost({ open: [task()] });
        render(<TabApp host={boardHost} initialView="today" />);
        act(() => { boardHost.__nav.setView("board"); });
        await waitFor(() => {
            expect(document.querySelector("[data-quipulo-list-column]")).toBeNull();
            expect(document.querySelector("[data-quipulo-list-header-column]")).toBeNull();
        });
    });

    it("task appears in list before createTask resolves and cannot be checked", async () => {
        const host = makeHost();
        let finish!: (id: string | null) => void;
        host.createTask = vi.fn(async () => new Promise<string | null>((resolve) => { finish = resolve; }));
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(document.querySelector("[data-quipulo-new]")).toBeTruthy());

        fireEvent.click(document.querySelector("[data-quipulo-new]") as HTMLElement);
        const input = document.querySelector("[data-quipulo-new-day]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "Newly created" } });
        fireEvent.keyDown(input, { key: "Enter" });

        await waitFor(() => expect(document.querySelector(".quipulo-row")?.textContent).toContain("Newly created"));
        const row = document.querySelector("[data-quipulo-task]");
        expect(row?.getAttribute("data-quipulo-task")).toMatch(/^local:/);
        expect((row?.querySelector("input[type=checkbox]") as HTMLInputElement).disabled).toBe(true);
        expect(mainCount()).toBe("1");

        await act(async () => { finish("NEW1"); });
        await waitFor(() => expect(document.querySelector("[data-quipulo-task]")?.getAttribute("data-quipulo-task")).toBe("NEW1"));
        expect((document.querySelector("[data-quipulo-task] input[type=checkbox]") as HTMLInputElement).disabled).toBe(false);
        expect(mainCount()).toBe("1");
    });
});

describe("TabApp · local writes from document-side entries", () => {
    it("applies external optimistic patches immediately and rolls back on cancel", async () => {
        const hub = createLocalWriteHub();
        const host = makeHost({ open: [task()] });
        host.subscribeLocalWrites = fn => hub.subscribe(fn);
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(document.querySelector("[data-quipulo-row-title]")).not.toBeNull());

        act(() => { hub.publish({ kind: "patch", id: "T1", title: "External rename" }); });
        await waitFor(() => expect(document.querySelector(".quipulo-row")?.textContent).toContain("External rename"));

        act(() => { hub.publish({ kind: "cancel", id: "T1" }); });
        await waitFor(() => expect(document.querySelector(".quipulo-row")?.textContent).toContain("Task one"));

        act(() => { hub.publish({ kind: "toggleDone", id: "T1" }); });
        await waitFor(() => expect(document.querySelector(".quipulo-row")).toBeNull());
    });
});

describe("TabApp · refresh failure with loaded rows", () => {
    it("keeps the current list visible and shows an error banner instead of replacing the view", async () => {
        const host = makeHost({ open: [task()] });
        render(<TabApp host={host} initialView="today" />);
        await waitFor(() => expect(document.querySelector(".quipulo-row")).not.toBeNull());
        host.loadWithCounts = vi.fn(async () => { throw new Error("boom"); });
        const refresh = document.querySelector("a[aria-busy]") as HTMLElement;
        fireEvent.click(refresh);
        await waitFor(() => expect(document.querySelector("[data-quipulo-state='error']")).not.toBeNull());
        expect(document.querySelector(".quipulo-row")).not.toBeNull();
    });
});

describe("TabApp · midnight rollover", () => {
    it("refreshes the store when the local date changes", async () => {
        let day = "20261012";
        const host = makeHost({ open: [] });
        host.today = () => day;
        const callbacks: Array<() => void> = [];
        const realSetInterval = window.setInterval.bind(window);
        const spy = vi.spyOn(window, "setInterval").mockImplementation(((fn: TimerHandler, ms?: number) => {
            if (ms === 30_000 && typeof fn === "function") {
                callbacks.push(fn as () => void);
                return 1;
            }
            return realSetInterval(fn as never, ms);
        }) as typeof window.setInterval);
        try {
            render(<TabApp host={host} initialView="today" />);
            await waitFor(() => expect(host.loadWithCounts).toHaveBeenCalled());
            expect(callbacks.length).toBeGreaterThan(0);
            day = "20261013";
            await act(async () => { for (const cb of callbacks) cb(); });
            await waitFor(() => expect(host.loadWithCounts).toHaveBeenLastCalledWith("today", "20261013"));
        } finally {
            spy.mockRestore();
        }
    });
});
