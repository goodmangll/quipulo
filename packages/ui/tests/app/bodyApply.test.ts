import type { BodyBlock } from "../../src/app/bodySync";
import { describe, expect, it } from "vitest";
import { applyBodyPlan } from "../../src/app/bodyApply";
import { planBodySync } from "../../src/app/bodySync";

/** Fake kernel: records call sequence only; inserts return ids as k-1/k-2 */
function fakeHost() {
    const calls: string[] = [];
    let seq = 0;
    return {
        calls,
        host: {
            updateBody: async (id: string, text: string) => { calls.push(`update ${id}=${text}`); },
            removeBody: async (id: string) => { calls.push(`remove ${id}`); },
            moveBody: async (id: string, afterId: string | null) => { calls.push(`move ${id} after ${afterId ?? "head"}`); },
            insertBodyAfter: async (afterId: string | null, text: string) => {
                calls.push(`insertAfter ${afterId ?? "null"} ${text}`);
                return `new-${++seq}`;
            },
            insertBodyFirst: async (_taskId: string, text: string) => {
                calls.push(`insertFirst ${text}`);
                return `new-${++seq}`;
            },
        },
    };
}

const blocks = (...texts: string[]): BodyBlock[] => texts.map((text, i) => ({ id: `p${i + 1}`, text }));

describe("applyBodyPlan: applies plan to real calls (anchor handoff is what prevents lost segments)", () => {
    it("updates and deletes pass through unchanged", async () => {
        const f = fakeHost();
        await applyBodyPlan(f.host, "t1", { prevId: null }, [
            { kind: "update", id: "p1", text: "new" },
            { kind: "remove", id: "p2" },
        ]);
        expect(f.calls).toEqual(["update p1=new", "remove p2"]);
    });

    it("inserts after a remote block using its id as anchor", async () => {
        const f = fakeHost();
        await applyBodyPlan(f.host, "t1", { prevId: "p0" }, [
            { kind: "insertAfter", after: { kind: "remote", id: "p1" }, key: "k1", text: "New paragraph" },
        ]);
        expect(f.calls).toEqual(["insertAfter p1 New paragraph"]);
    });

    it("★ consecutive inserts: later segments must anchor on the **id returned by the kernel**, not local keys", async () => {
        const f = fakeHost();
        await applyBodyPlan(f.host, "t1", { prevId: "p0" }, [
            { kind: "insertAfter", after: { kind: "remote", id: "p1" }, key: "k1", text: "one" },
            { kind: "insertAfter", after: { kind: "local", key: "k1" }, key: "k2", text: "two" },
        ]);
        expect(f.calls).toEqual(["insertAfter p1 one", "insertAfter new-1 two"]);
    });

    it("after=null with blocks before range → insert after that block", async () => {
        const f = fakeHost();
        await applyBodyPlan(f.host, "t1", { prevId: "p9" }, [
            { kind: "insertAfter", after: null, key: "k1", text: "Inserted at start of this section" },
        ]);
        expect(f.calls).toEqual(["insertAfter p9 Inserted at start of this section"]);
    });

    it("★ after=null at the very start of body → use insertFirst (after title block, not before it)", async () => {
        const f = fakeHost();
        await applyBodyPlan(f.host, "t1", { prevId: null }, [
            { kind: "insertAfter", after: null, key: "k1", text: "First line" },
        ]);
        expect(f.calls).toEqual(["insertFirst First line"]);
    });

    it("missing kernel id fails **loudly** instead of silently inserting later segments in the wrong place", async () => {
        const host = {
            updateBody: async () => {},
            removeBody: async () => {},
            moveBody: async () => {},
            insertBodyAfter: async () => null,
            insertBodyFirst: async () => null,
        };
        await expect(
            applyBodyPlan(host, "t1", { prevId: null }, [
                { kind: "insertAfter", after: null, key: "k1", text: "one" },
                { kind: "insertAfter", after: { kind: "local", key: "k1" }, key: "k2", text: "two" },
            ]),
        ).rejects.toThrow(/Kernel returned no new block id/);
    });

    it("moving with a local anchor must wait for its id", async () => {
        const f = fakeHost();
        await applyBodyPlan(f.host, "t1", { prevId: null }, [
            { kind: "insertAfter", after: { kind: "remote", id: "p1" }, key: "k1", text: "New one" },
            { kind: "move", id: "p3", after: { kind: "local", key: "k1" } },
        ]);
        expect(f.calls).toEqual(["insertAfter p1 New one", "move p3 after new-1"]);
    });

    it("true end-to-end (plan → apply): A B C to A new B C updates once", async () => {
        const f = fakeHost();
        const ops = planBodySync(blocks("A", "B", "C"), "A\nnew\nB\nC");
        await applyBodyPlan(f.host, "t1", { prevId: null }, ops);
        expect(f.calls).toEqual(["insertAfter p1 new"]);
    });

    it("true end-to-end: write whole doc from empty body → consecutive inserts hand off anchors step by step", async () => {
        const f = fakeHost();
        const ops = planBodySync([], "First paragraph\nSecond paragraph\nThird paragraph");
        await applyBodyPlan(f.host, "t1", { prevId: null }, ops);
        expect(f.calls).toEqual([
            "insertFirst First paragraph",
            "insertAfter new-1 Second paragraph",
            "insertAfter new-2 Third paragraph",
        ]);
    });
});
