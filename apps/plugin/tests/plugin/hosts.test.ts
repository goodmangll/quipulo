// @vitest-environment happy-dom
import type { HostDeps } from "../../src/plugin/hosts";
import { ATTR } from "@quipulo/core/model/attrs";
import { zhI18n } from "@quipulo/i18n";
import { setTransport } from "@quipulo/siyuan-client/api/blocks";
import { createLocalWriteHub } from "@quipulo/ui/views/localWrites";
import { createViewNav } from "@quipulo/ui/views/viewNav";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildNavHost, buildViewHost } from "../../src/plugin/hosts";

afterEach(() => {
    setTransport(() => { throw new Error("transport not set"); });
});

/**
 * Only tests "is the assembled object shaped correctly" — actual fetching is guarded by integration tests against the kernel.
 * That this file even exists shows hosts.ts loads without SiYuan (it used to live on the Plugin subclass, which couldn't).
 */
function deps(): HostDeps {
    return {
        i18n: zhI18n,
        session: {
            currentBlockId: async () => null,
            openTab: vi.fn(),
        },
        viewNav: createViewNav("today"),
        selectView: vi.fn(),
        todayStr: () => "20260926",
        eventBus: { on: vi.fn(), off: vi.fn() },
        openBlock: vi.fn(),
        toggleDone: vi.fn(),
        createTask: vi.fn(),
        defaultLocation: vi.fn(async () => null),
        promoteToTask: vi.fn(),
        forgetTask: vi.fn(),
        toast: vi.fn(),
        errorToast: vi.fn(),
    };
}

describe("hosts · view host", () => {
    it("no method missing (a missing one means blank screen or silent failure on device)", () => {
        const h = buildViewHost(deps()) as unknown as Record<string, unknown>;
        for (const k of [
            "today", "nowStamp", "load", "counts", "loadRange", "trends", "distributions",
            "lists", "setTags", "toggleDone", "openBlock", "openDetail", "setDue", "setRange",
            "setPriority", "setList", "renameList", "createTask", "notebooks", "documents", "defaultLocation", "locationOf", "moveToLocation",
            "childTasks", "addSubTask",
            "linkToParent", "detach", "renameTask", "subscribe", "toast",
            "currentView", "subscribeView", "publishCounts", "subscribeLocalWrites", "consumeNewTask",
        ]) {
            expect(typeof h[k], k).toBe("function");
        }
    });

    it("renameList rewrites every block carrying the old list name", async () => {
        const writes: Record<string, unknown>[] = [];
        setTransport(async (url, data) => {
            if (url === "/api/query/sql") {
                return { code: 0, data: [{ id: "A" }, { id: "B" }] };
            }
            if (url === "/api/attr/setBlockAttrs") {
                writes.push(data as Record<string, unknown>);
                return { code: 0, data: null };
            }
            throw new Error(`unexpected ${url}`);
        });
        await buildViewHost(deps()).renameList!("Work", "Life");
        expect(writes).toEqual([
            { id: "A", attrs: { [ATTR.list]: "Life" } },
            { id: "B", attrs: { [ATTR.list]: "Life" } },
        ]);
    });

    it("subscribe: task-unrelated kernel pushes don't trigger refresh", () => {
        const d = deps();
        const h = buildViewHost(d);
        const onChange = vi.fn();
        const unsubscribe = h.subscribe!(onChange);
        // Grab the handler and feed events directly (cheaper than mocking SiYuan's whole eventBus)
        const handler = (d.eventBus.on as ReturnType<typeof vi.fn>).mock.calls[0][1] as (e: CustomEvent) => void;
        handler({ detail: { cmd: "reloadPlugin", data: {} } } as unknown as CustomEvent);
        handler({ detail: { cmd: "backgroundtask", data: {} } } as unknown as CustomEvent);
        expect(onChange).not.toHaveBeenCalled();
        unsubscribe();
    });

    it("subscribe: changing task attributes triggers refresh (after debounce)", async () => {
        const d = deps();
        const h = buildViewHost(d);
        const onChange = vi.fn();
        h.subscribe!(onChange);
        const handler = (d.eventBus.on as ReturnType<typeof vi.fn>).mock.calls[0][1] as (e: CustomEvent) => void;
        handler({ detail: { cmd: "transactions", data: [{ doOperations: [{ action: "updateAttrs", data: { new: { [ATTR.pri]: "1" } } }] }] } } as unknown as CustomEvent);
        await new Promise(r => setTimeout(r, 200));
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it("unsubscribe removes the handler (otherwise a closed tab keeps refreshing)", () => {
        const d = deps();
        const un = buildViewHost(d).subscribe!(vi.fn());
        un();
        // Asserting "mock off was called": must detach the method from the object here; ts/unbound-method is a false positive
        // eslint-disable-next-line ts/unbound-method
        expect((d.eventBus.off as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1);
    });
});

describe("hosts · open task document on click", () => {
    it("openDetail: opens the task document on desktop", () => {
        const d = deps();
        buildViewHost(d).openDetail("T1");
        expect(d.openBlock).toHaveBeenCalledWith("T1");
    });
});

describe("hosts · left dock nav host", () => {
    it("dock nav methods complete; selection delegates to selectView; count read/write share viewNav", () => {
        const d = deps();
        const h = buildNavHost(d);
        expect(h.today()).toBe("20260926");
        expect(h.currentView()).toBe("today");
        h.selectView("calendar");
        expect(d.selectView).toHaveBeenCalledWith("calendar");

        const counts = { today: 1, tomorrow: 2, next7: 3, inbox: 4, all: 5, done: 6 };
        d.viewNav.setCounts(counts);
        expect(h.currentCounts?.()).toEqual(counts);

        buildViewHost(d).publishCounts!({ ...counts, done: 7 });
        expect(h.currentCounts?.()?.done).toBe(7);
    });
});

describe("hosts · local write hints and dock new-task intent", () => {
    it("view host forwards local write hints from the shared hub", () => {
        const hub = createLocalWriteHub();
        const d = { ...deps(), localWrites: hub };
        const h = buildViewHost(d);
        const seen: unknown[] = [];
        const unsub = h.subscribeLocalWrites!(intent => seen.push(intent));
        hub.publish({ kind: "toggleDone", id: "T1" });
        expect(seen).toEqual([{ kind: "toggleDone", id: "T1" }]);
        unsub();
        hub.publish({ kind: "cancel", id: "T1" });
        expect(seen).toHaveLength(1);
    });

    it("dock newTask records a pending intent and fires the event synchronously", () => {
        const d = deps();
        const h = buildNavHost(d);
        const listener = vi.fn();
        window.addEventListener("quipulo:new-task", listener);
        try {
            h.newTask?.();
            expect(d.selectView).toHaveBeenCalledWith("today");
            expect(listener).toHaveBeenCalledTimes(1);
            expect(d.viewNav.consumeNewTask()).toBe(true);
            expect(d.viewNav.consumeNewTask()).toBe(false);
        } finally {
            window.removeEventListener("quipulo:new-task", listener);
        }
    });
});
