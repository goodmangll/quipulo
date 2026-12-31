// @vitest-environment happy-dom
/**
 * Card checkboxes in board / matrix views.
 *
 * ## Why a checkbox is required here
 *
 * These views are for spreading out — scan what to do today and tick off what's done.
 * Previously cards had **no completion entry**: you had to find the row in list view.
 * On device users said: "the board looks nice, but you can't get work done here".
 *
 * Writes use `store.mutate` (same path as drag): take effect locally immediately → write to DB → reconcile after settle.
 */

import type { ViewHost } from "../../src/views/host";
import type { ViewTask } from "../../src/views/model";
import type { SmartListId } from "../../src/views/query";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { useEffect, useSyncExternalStore } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTaskStore } from "../../src/store/taskStore";
import { Board } from "../../src/views/Board";
import { Matrix } from "../../src/views/Matrix";
import { smartListsOf } from "../../src/views/query";

afterEach(cleanup);

const TODAY = "20261011";

function task(over: Partial<ViewTask> = {}): ViewTask {
    return {
        id: "T1", title: "Write report", due: TODAY, start: null, day: TODAY,
        priority: "high", list: "Work", repeat: null, hasReminder: false,
        path: "/Write report", done: null, pinned: false,
        overdue: false, isToday: true, tags: [],
        ...over,
    };
}

function makeStore(items: ViewTask[]) {
    /** Like TabApp, use smartListsOf to fold each task into sidebar counts */
    const counts = () => {
        const out: Record<string, number> = { today: 0, tomorrow: 0, next7: 0, inbox: 0, all: 0, done: 0 };
        for (const t of items) {
            for (const id of smartListsOf(t, TODAY)) {
                out[id] = (out[id] ?? 0) + 1;
            }
        }
        return out as Record<SmartListId, number>;
    };
    return createTaskStore({
        loadWithCounts: async () => ({ tasks: items, counts: counts() }),
        today: () => TODAY,
        now: () => `${TODAY}2300`,
        onMutateError: () => {},
    });
}

function makeHost(): ViewHost & { toggled: string[] } {
    const toggled: string[] = [];
    return {
        toggled,
        today: () => TODAY,
        nowStamp: () => `${TODAY}2300`,
        load: vi.fn(async () => [] as ViewTask[]),
        loadWithCounts: vi.fn(async () => ({ items: [], counts: { inbox: 0, today: 0, tomorrow: 0, done: 0 } })),
        counts: vi.fn(),
        lists: vi.fn(async () => ["Work", "Life"]),
        listsWithCounts: vi.fn(async () => [{ name: "Work", count: 0 }, { name: "Life", count: 0 }]),
        loadRange: vi.fn(async () => [] as ViewTask[]),
        trends: vi.fn(async () => []),
        distributions: vi.fn(async () => ({ byList: [], byPriority: [] })),
        toggleDone: vi.fn(async (id: string) => { toggled.push(id); }),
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
    } as unknown as ViewHost & { toggled: string[] };
}

/**
 * Like TabApp, **read lists from store**.
 *
 * This is key to the case: passing an array directly as `tasks` prop
 * means optimistic updates change store, while UI reads that unchanging array —
 * so the test would report "card does not disappear", but that's a fixture problem, not the plugin.
 */
function Harness({ which, host, store }: {
    which: "board" | "matrix";
    host: ViewHost;
    store: ReturnType<typeof makeStore>;
}) {
    useSyncExternalStore(fn => store.subscribe(fn), () => store.version());
    // like TabApp: set view once, fetch snapshot once, lists **all come from store**
    useEffect(() => {
        store.setView(which);
        void store.refresh();
    }, [store, which]);
    const tasks = store.items();
    const onToggleDone = (t: ViewTask) => {
        void store.mutate(t.id, { ...t, done: `${TODAY}2300` }, async () => host.toggleDone(t.id));
    };
    return which === "board"
        ? <Board tasks={tasks} today={TODAY} host={host} store={store} onToggleDone={onToggleDone} />
        : <Matrix tasks={tasks} today={TODAY} host={host} store={store} onToggleDone={onToggleDone} />;
}

/** Render and wait until cards really appear — lists load asynchronously from store */
async function renderView(which: "board" | "matrix", items: ViewTask[], host: ViewHost, store = makeStore(items)) {
    await act(async () => {
        render(<Harness which={which} host={host} store={store} />);
    });
    await waitFor(() => {
        if (items.length > 0 && !document.querySelector("[data-quipulo-card]")) {
            throw new Error("Card not rendered yet");
        }
    });
    return store;
}

const renderBoard = async (items: ViewTask[], host: ViewHost, store = makeStore(items)) => renderView("board", items, host, store);
const renderMatrix = async (items: ViewTask[], host: ViewHost, store = makeStore(items)) => renderView("matrix", items, host, store);

const check = () => document.querySelector("[data-quipulo-card] input[type=checkbox]") as HTMLInputElement;

describe("board · check off on card", () => {
    it("★ card has a checkbox", async () => {
        await renderBoard([task()], makeHost());
        expect(check()).toBeTruthy();
        expect(check().checked).toBe(false);
    });

    it("checking calls toggleDone to write DB", async () => {
        const host = makeHost();
        await renderBoard([task()], host);
        fireEvent.click(check());
        await waitFor(() => expect(host.toggled).toEqual(["T1"]));
    });

    it("★ card disappears immediately after checking (without waiting ~2.5s SiYuan index lag)", async () => {
        const host = makeHost();
        await renderBoard([task()], host);
        fireEvent.click(check());
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(0));
    });

    it("★ checkbox must not leak click to card (would open doc too)", async () => {
        const host = makeHost();
        await renderBoard([task()], host);
        fireEvent.click(check());
        expect(host.openDetail).not.toHaveBeenCalled();
    });

    it("checkbox has accessible name (identifies which task)", async () => {
        await renderBoard([task()], makeHost());
        expect(check().getAttribute("aria-label")).toContain("Write report");
    });

    it("completed task's checkbox is checked", async () => {
        await renderBoard([task({ done: `${TODAY}1200` })], makeHost());
        expect(check().checked).toBe(true);
    });
});

describe("matrix · check off on card", () => {
    it("★ card has a checkbox", async () => {
        await renderMatrix([task()], makeHost());
        expect(check()).toBeTruthy();
    });

    it("checking calls toggleDone and disappears immediately", async () => {
        const host = makeHost();
        await renderMatrix([task()], host);
        fireEvent.click(check());
        await waitFor(() => expect(host.toggled).toEqual(["T1"]));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(0));
    });

    it("clicking checkbox does not open doc", async () => {
        const host = makeHost();
        await renderMatrix([task()], host);
        fireEvent.click(check());
        expect(host.openDetail).not.toHaveBeenCalled();
    });

    it("checkbox has accessible name", async () => {
        await renderMatrix([task()], makeHost());
        expect(check().getAttribute("aria-label")).toContain("Write report");
    });
});
