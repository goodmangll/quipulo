import type { NotifyChannel } from "../../src/notify/dispatch";
import type { TaskRow } from "../../src/notify/scan";
import { describe, expect, it } from "vitest";
import { dispatch } from "../../src/notify/dispatch";
import { formatRemindMessage } from "../../src/notify/format";
import { advanceCursor, dueEvents, isStaleCursor } from "../../src/notify/scan";

const NOW = "202609251000";
const CURSOR = "202609250900";

const row = (over: Partial<TaskRow> = {}): TaskRow => ({
    id: "T1", title: "Write report", remind: "202609250930", ...over,
});

describe("due detection", () => {
    it("due and not yet pushed -> selected", () => {
        const evs = dueEvents([row()], NOW, CURSOR);
        expect(evs).toHaveLength(1);
        expect(evs[0].blockId).toBe("T1");
        expect(evs[0].remindAt).toBe("202609250930");
    });
    it("not due yet -> excluded", () => {
        expect(dueEvents([row({ remind: "202609251030" })], NOW, CURSOR)).toHaveLength(0);
    });
    it("already pushed (<= cursor) -> excluded, avoids duplicate pushes", () => {
        expect(dueEvents([row({ remind: "202609250900" })], NOW, CURSOR)).toHaveLength(0);
        expect(dueEvents([row({ remind: "202609250859" })], NOW, CURSOR)).toHaveLength(0);
    });
    it("boundary: remindAt === now pushes; remindAt === cursor does not", () => {
        expect(dueEvents([row({ remind: NOW })], NOW, CURSOR)).toHaveLength(1);
        expect(dueEvents([row({ remind: CURSOR })], NOW, CURSOR)).toHaveLength(0);
    });
});

describe("multiple reminders", () => {
    it("multiple reminders for one task yield multiple events, each with its own time", () => {
        const evs = dueEvents([row({ remind: "202609250920 202609250940 202609251030" })], NOW, CURSOR);
        expect(evs.map(e => e.remindAt)).toEqual(["202609250920", "202609250940"]);
    });
    it("multiple reminders all carry the same task info", () => {
        const evs = dueEvents([row({ remind: "202609250920 202609250940" })], NOW, CURSOR);
        expect(new Set(evs.map(e => e.blockId))).toEqual(new Set(["T1"]));
    });
});

describe("fault tolerance", () => {
    it("no remind / invalid remind -> ignored, does not throw", () => {
        expect(() => dueEvents([row({ remind: undefined })], NOW, CURSOR)).not.toThrow();
        expect(dueEvents([row({ remind: "abc 2026 20260925093000" })], NOW, CURSOR)).toHaveLength(0);
    });
    it("invalid remind mixed with valid -> takes only valid", () => {
        const evs = dueEvents([row({ remind: "xx 202609250930" })], NOW, CURSOR);
        expect(evs.map(e => e.remindAt)).toEqual(["202609250930"]);
    });
    it("empty list -> empty result", () => {
        expect(dueEvents([], NOW, CURSOR)).toEqual([]);
    });
});

describe("stable ordering", () => {
    it("sorted by remindAt ascending across tasks too", () => {
        const evs = dueEvents([
            row({ id: "A", remind: "202609250950" }),
            row({ id: "B", remind: "202609250920" }),
            row({ id: "C", remind: "202609250935" }),
        ], NOW, CURSOR);
        expect(evs.map(e => e.remindAt)).toEqual(["202609250920", "202609250935", "202609250950"]);
    });
});

describe("cursor", () => {
    it("advances to the max time of pushed events (not now)", () => {
        const evs = dueEvents([row({ remind: "202609250920 202609250940" })], NOW, CURSOR);
        expect(advanceCursor(CURSOR, evs)).toBe("202609250940");
    });
    it("no events -> cursor unchanged", () => {
        expect(advanceCursor(CURSOR, [])).toBe(CURSOR);
    });
    it("cursor only moves forward, never backward (even if clock moves back)", () => {
        const evs = dueEvents([row({ remind: "202609250910" })], NOW, CURSOR);
        expect(advanceCursor("202609251200", evs)).toBe("202609251200");
    });
});

describe("dispatch", () => {
    const ch = (id: string, behaviour: "ok" | "fail" | "throw"): NotifyChannel => ({
        id,
        label: id,
        configKeys: () => ["url"],
        send: async () => {
            if (behaviour === "fail") return { ok: false, detail: "bad gateway" };
            if (behaviour === "throw") throw new Error("network down");
            return { ok: true };
        },
    });
    const ev = { blockId: "T", title: "Write report", remindAt: "202609250930" };

    it("all configured channels are called", async () => {
        const r = await dispatch([ch("a", "ok"), ch("b", "ok")], { a: { url: "x" }, b: { url: "y" } }, ev);
        expect(r.map(x => x.channelId)).toEqual(["a", "b"]);
        expect(r.every(x => x.ok)).toBe(true);
    });
    it("unconfigured channels are skipped", async () => {
        const r = await dispatch([ch("a", "ok"), ch("b", "ok")], { a: { url: "x" } }, ev);
        expect(r.map(x => x.channelId)).toEqual(["a"]);
    });
    it("a single channel failure does not affect others, and result marks failure", async () => {
        const r = await dispatch([ch("a", "fail"), ch("b", "ok")], { a: {}, b: {} }, ev);
        expect(r.find(x => x.channelId === "a")?.ok).toBe(false);
        expect(r.find(x => x.channelId === "a")?.detail).toContain("bad gateway");
        expect(r.find(x => x.channelId === "b")?.ok).toBe(true);
    });
    it("channel exceptions are caught without interrupting dispatch", async () => {
        const r = await dispatch([ch("a", "throw"), ch("b", "ok")], { a: {}, b: {} }, ev);
        expect(r.find(x => x.channelId === "a")?.ok).toBe(false);
        expect(r.find(x => x.channelId === "a")?.detail).toContain("network down");
        expect(r.find(x => x.channelId === "b")?.ok).toBe(true);
    });
});

describe("message text", () => {
    it("contains title and time", () => {
        const s = formatRemindMessage({ blockId: "T", title: "Write report", remindAt: "202609250930" });
        expect(s).toContain("Write report");
        expect(s).toContain("09-25 09:30");
    });
    it("includes the Chinese priority level when present", () => {
        const s = formatRemindMessage({ blockId: "T", title: "x", remindAt: "202609250930", pri: "high" });
        expect(s).toContain("高");
    });
    it("no extra marker when priority is absent", () => {
        const s = formatRemindMessage({ blockId: "T", title: "x", remindAt: "202609250930" });
        expect(s).not.toContain("优先级");
    });
    it("overlong titles are truncated", () => {
        const s = formatRemindMessage({ blockId: "T", title: "a".repeat(200), remindAt: "202609250930" });
        expect(s.length).toBeLessThan(200);
    });
});

describe("stale cursor backlog protection", () => {
    it("treats gaps larger than the threshold as stale, but keeps recent gaps", () => {
        expect(isStaleCursor("202609251000", "202609251100")).toBe(false);
        expect(isStaleCursor("202609251000", "202609251101")).toBe(true);
        expect(isStaleCursor("202609241000", "202609251000")).toBe(true);
        expect(isStaleCursor("bad", "202609251000")).toBe(false);
    });
});
