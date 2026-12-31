import type { ReminderRunnerDeps } from "@quipulo/ui/panel/reminderRunner";
import { enI18n } from "@quipulo/i18n";
import { runReminderScan } from "@quipulo/ui/panel/reminderRunner";
// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

function makeDeps(over: Partial<ReminderRunnerDeps> = {}) {
    const toasts: string[] = [];
    const desks: { t: string; b: string }[] = [];
    let cursor: string | null = "202609250900";
    const deps: ReminderRunnerDeps = {
        now: () => "202609251000",
        readCursor: () => cursor,
        writeCursor: (c) => { cursor = c; },
        loadCandidates: async () => [
            { id: "A", title: "Write weekly report", remind: "202609250930", due: "20260925", pri: "1", lst: "Work" },
        ],
        toast: m => toasts.push(m),
        notifyDesktop: (t, b) => desks.push({ t, b }),
        wantsInApp: () => true,
        wantsDesktop: () => true,
        ...over,
    };
    return { deps, toasts, desks, getCursor: () => cursor };
}

describe("first run: no replay of history (otherwise UI floods on open)", () => {
    it("no cursor → set to now, push nothing", async () => {
        const { deps, toasts, getCursor } = makeDeps({ readCursor: () => null });
        const r = await runReminderScan(deps);
        expect(r.fired).toBe(0);
        expect(toasts).toHaveLength(0);
        expect(getCursor()).toBe("202609251000");
    });
});

describe("due reminders push to both channels", () => {
    it("reminder in range → SiYuan toast + desktop notification, cursor advances", async () => {
        const { deps, toasts, desks, getCursor } = makeDeps();
        const r = await runReminderScan(deps);
        expect(r.fired).toBe(1);
        expect(toasts).toHaveLength(1);
        expect(desks).toHaveLength(1);
        expect(desks[0].b).toContain("Write weekly report");
        expect(getCursor()).toBe("202609250930");
    });
    it("already pushed (≤ cursor) is not pushed again", async () => {
        const { deps, toasts } = makeDeps({ readCursor: () => "202609250930" });
        const r = await runReminderScan(deps);
        expect(r.fired).toBe(0);
        expect(toasts).toHaveLength(0);
    });
    it("later than now is not pushed yet", async () => {
        const { deps } = makeDeps({
            loadCandidates: async () => [{ id: "A", title: "x", remind: "202609251200", due: null, pri: null, lst: null }],
        });
        expect((await runReminderScan(deps)).fired).toBe(0);
    });
});

describe("switches: off disables that channel", () => {
    it("turn off SiYuan in-app toast", async () => {
        const { deps, toasts, desks } = makeDeps({ wantsInApp: () => false });
        await runReminderScan(deps);
        expect(toasts).toHaveLength(0);
        expect(desks).toHaveLength(1);
    });
    it("turn off desktop notification", async () => {
        const { deps, toasts, desks } = makeDeps({ wantsDesktop: () => false });
        await runReminderScan(deps);
        expect(toasts).toHaveLength(1);
        expect(desks).toHaveLength(0);
    });
});

describe("fetch failure must not move cursor", () => {
    it("loadCandidates throws → nothing pushed, cursor unchanged", async () => {
        const { deps, getCursor } = makeDeps({ loadCandidates: async () => { throw new Error("boom"); } });
        const r = await runReminderScan(deps);
        expect(r.fired).toBe(0);
        expect(getCursor()).toBe("202609250900");
    });
});

describe("multiple due at once", () => {
    it("all pushed, cursor advances to latest", async () => {
        const { deps, toasts, getCursor } = makeDeps({
            loadCandidates: async () => [
                { id: "A", title: "Alpha", remind: "202609250920", due: null, pri: null, lst: null },
                { id: "B", title: "Beta", remind: "202609250950", due: null, pri: null, lst: null },
            ],
        });
        const r = await runReminderScan(deps);
        expect(r.fired).toBe(2);
        expect(toasts).toHaveLength(2);
        expect(getCursor()).toBe("202609250950");
    });
});

describe("English reminders: toast / desktop notification title and body", () => {
    it("body uses English catalog; empty title falls back to English default desktop title", async () => {
        const toasts: string[] = [];
        const desks: { t: string; b: string }[] = [];
        const deps: ReminderRunnerDeps = {
            now: () => "202610100900",
            readCursor: () => "202610100800",
            writeCursor: () => {},
            loadCandidates: async () => [
                { id: "A", title: "", remind: "202610100830", due: "20261010", pri: "1", lst: "Work" },
            ],
            toast: m => toasts.push(m),
            notifyDesktop: (title, body) => desks.push({ t: title, b: body }),
            wantsInApp: () => true,
            wantsDesktop: () => true,
            i18n: enI18n,
        };
        await runReminderScan(deps);
        expect(toasts[0]).toContain("[Priority: High]");
        expect(toasts[0]).not.toMatch(/[\u3400-\u9FFF]/);
        expect(desks[0].t).toBe("Task reminder");
        expect(desks[0].b).toBe(toasts[0]);
    });
});
