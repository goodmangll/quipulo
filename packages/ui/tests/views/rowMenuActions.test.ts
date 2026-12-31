import type { ViewTask } from "../../src/views/model";
import type { RowMenuItem } from "../../src/views/rowMenu";
import type { RowMenuHost } from "../../src/views/rowMenuActions";
import { enI18n } from "@quipulo/i18n";
import { describe, expect, it, vi } from "vitest";
import { applyRowMenuItem, optimisticRowMenuAfter } from "../../src/views/rowMenuActions";

/**
 * "Clicking a menu item → which host method is called with what value" — pinned item by item.
 *
 * Unit tests here beat screenshots: if menu draws right but click calls wrong method, on device it just looks like
 * "click does nothing" or "wrong field changed", hard to attribute visually.
 */
const TASK: ViewTask = {
    id: "t1",
    title: "Write report",
    due: null,
    start: null,
    day: null,
    priority: "none",
    list: "Work",
    repeat: null,
    hasReminder: false,
    path: "/Write report",
    done: null,
    pinned: false,
    tags: [],
    isToday: false,
    overdue: false,
};
const task = (over: Partial<ViewTask> = {}): ViewTask => ({ ...TASK, ...over });

/** Fake host that records calls only — every method leaves a trace and returns resolved Promise */
function stubHost() {
    const calls: unknown[][] = [];
    const rec = (name: string) => async (...args: unknown[]) => {
        calls.push([name, ...args]);
        return Promise.resolve();
    };
    const host: RowMenuHost = {
        setPriority: rec("setPriority"),
        setDue: rec("setDue"),
        setList: rec("setList"),
        setPin: rec("setPin"),
        setAbandon: rec("setAbandon"),
        detach: rec("detach"),
        // openBlock and toast are **synchronous** — can't use Promise-returning recorder above,
        // otherwise passing into host interface means "handing a Promise to a void slot" (on device:
        // unhandled rejection silently swallowed)
        openBlock: (id: string) => { calls.push(["openBlock", id]); },
        removeTask: rec("removeTask"),
        toast: (message: string) => { calls.push(["toast", message]); },
    };
    return { host, calls };
}

const item = (id: string, value?: string) => ({ id, label: id, value });

describe("applyRowMenuItem · priority", () => {
    it("clicking a level writes that level", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task(), item("pri:high", "high"), enI18n);
        expect(calls).toEqual([["setPriority", "t1", "high"]]);
    });

    it("clicking None = clears priority (not writing string none)", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task({ priority: "high" }), item("pri:none", "none"), enI18n);
        expect(calls).toEqual([["setPriority", "t1", "none"]]);
    });
});

describe("applyRowMenuItem · date", () => {
    it("quick date: hands out computed `yyyyMMdd`", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task(), item("due:tomorrow", "20261016"), enI18n);
        expect(calls).toEqual([["setDue", "t1", "20261016"]]);
    });

    it("★ Clear date hands out **null**, not empty string — empty string means 'set an empty date' in kernel", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task({ due: "20261015" }), item("due:clear", ""), enI18n);
        expect(calls).toEqual([["setDue", "t1", null]]);
    });
});

describe("applyRowMenuItem · actions", () => {
    it("pin: unpinned → pin", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task(), item("act:pin"), enI18n);
        expect(calls).toEqual([["setPin", "t1", true]]);
    });

    it("pin: already pinned → unpin (same item toggles by current state)", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task({ pinned: true }), item("act:pin"), enI18n);
        expect(calls).toEqual([["setPin", "t1", false]]);
    });

    it("abandon", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task(), item("act:abandon"), enI18n);
        expect(calls).toEqual([["setAbandon", "t1", true]]);
    });

    it("move to list: hands out list name", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task(), item("move:Life", "Life"), enI18n);
        expect(calls).toEqual([["setList", "t1", "Life"]]);
    });

    it("move to Inbox: hands out empty string (= remove from list)", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task({ list: "Work" }), item("move:", ""), enI18n);
        expect(calls).toEqual([["setList", "t1", ""]]);
    });

    it("detach from parent / open doc / delete", async () => {
        const a = stubHost();
        await applyRowMenuItem(a.host, task(), item("act:detach"), enI18n);
        const b = stubHost();
        await applyRowMenuItem(b.host, task(), item("act:open"), enI18n);
        const c = stubHost();
        await applyRowMenuItem(c.host, task(), item("act:delete"), enI18n);
        expect(a.calls).toEqual([["detach", "t1"]]);
        expect(b.calls).toEqual([["openBlock", "t1"]]);
        expect(c.calls).toEqual([["removeTask", "t1"]]);
    });

    it("unknown item: not silently swallowed, reports to user (visible when menu and implementation diverge)", async () => {
        const { host, calls } = stubHost();
        await applyRowMenuItem(host, task(), item("act:whatever"), enI18n);
        expect(calls).toHaveLength(1);
        expect(calls[0][0]).toBe("toast");
        expect(String(calls[0][1])).toContain("Quipulo");
    });
});

describe("applyRowMenuItem · write failure", () => {
    it("★ when host throws, must toast instead of just closing menu as if nothing happened", async () => {
        const toast = vi.fn();
        const host: RowMenuHost = {
            setPriority: async () => Promise.reject(new Error("Kernel unavailable")),
            setDue: async () => Promise.resolve(),
            setList: async () => Promise.resolve(),
            setPin: async () => Promise.resolve(),
            setAbandon: async () => Promise.resolve(),
            detach: async () => Promise.resolve(),
            openBlock: () => undefined,
            removeTask: async () => Promise.resolve(),
            toast,
        };
        await applyRowMenuItem(host, task(), item("pri:high", "high"), enI18n);
        expect(toast).toHaveBeenCalledTimes(1);
        expect(String(toast.mock.calls[0][0])).toContain("Kernel unavailable");
    });
});

describe("optimisticRowMenuAfter · local row before SQL catches up", () => {
    const label = (id: string, value?: string): RowMenuItem => ({ id, label: id, value });

    it("pin toggles, move changes list, abandon removes the row", () => {
        expect(optimisticRowMenuAfter(task(), label("act:pin"), "20261015")?.pinned).toBe(true);
        expect(optimisticRowMenuAfter(task({ pinned: true }), label("act:pin"), "20261015")?.pinned).toBe(false);
        expect(optimisticRowMenuAfter(task(), label("move:Life", "Life"), "20261015")?.list).toBe("Life");
        expect(optimisticRowMenuAfter(task(), label("act:abandon"), "20261015")).toBeNull();
    });

    it("detach moves the path to notebook root; open has no immediate row change", () => {
        expect(optimisticRowMenuAfter(task({ path: "/Parent task/Subtask" }), label("act:detach"), "20261015")?.path).toBe("/Subtask");
        expect(optimisticRowMenuAfter(task(), label("act:open"), "20261015")).toBeUndefined();
    });
});
