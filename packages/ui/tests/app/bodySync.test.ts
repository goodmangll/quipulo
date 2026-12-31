import type { BodyBlock } from "../../src/app/bodySync";
import { describe, expect, it } from "vitest";
import { applyPlanToBlocks, planBodySync } from "../../src/app/bodySync";

/** Write body text as a block list by paragraph (ids p1/p2… for easy assertions) */
function blocks(...texts: string[]): BodyBlock[] {
    return texts.map((text, i) => ({ id: `p${i + 1}`, text }));
}

/** Compact per-operation form to see diff results at a glance */
function shape(ops: ReturnType<typeof planBodySync>): string[] {
    return ops.map((op) => {
        if (op.kind === "update") return `update ${op.id} → ${JSON.stringify(op.text)}`;
        if (op.kind === "remove") return `remove ${op.id}`;
        const after = op.after === null
            ? "head"
            : op.after.kind === "remote" ? op.after.id : `new:${op.after.key}`;
        if (op.kind === "move") return `move ${op.id} after ${after}`;
        return `insert ${JSON.stringify(op.text)} after ${after}`;
    });
}

describe("planBodySync: turns a whole text into the minimal set of SiYuan block operations", () => {
    it("text unchanged → not a single character written to kernel", () => {
        const remote = blocks("Buy milk", "Pay rent");
        expect(planBodySync(remote, "Buy milk\nPay rent")).toEqual([]);
    });

    it("one paragraph edited → update only it, block id stays (otherwise SiYuan replaces the block)", () => {
        const remote = blocks("Buy milk", "Pay rent");
        const ops = planBodySync(remote, "Buy two bottles of milk\nPay rent");
        expect(shape(ops)).toEqual(["update p1 → \"Buy two bottles of milk\""]);
    });

    it("insert in middle → after correct neighbor (not appended at end)", () => {
        const remote = blocks("Buy milk", "Pay rent");
        const ops = planBodySync(remote, "Buy milk\nPick up package\nPay rent");
        expect(shape(ops)).toEqual(["insert \"Pick up package\" after p1"]);
    });

    it("delete a paragraph → remove (tombstone), touching no other blocks", () => {
        const remote = blocks("Buy milk", "Pay rent", "Take out trash");
        const ops = planBodySync(remote, "Buy milk\nTake out trash");
        expect(shape(ops)).toEqual(["remove p2"]);
    });

    it("split one paragraph into two → update first half, insertAfter second half (keeps original block id)", () => {
        const remote = blocks("Buy milk and eggs");
        const ops = planBodySync(remote, "Buy milk\nBuy eggs");
        expect(shape(ops)).toEqual(["update p1 → \"Buy milk\"", "insert \"Buy eggs\" after p1"]);
    });

    it("merge two paragraphs into one → update + remove", () => {
        const remote = blocks("Buy milk", "Buy eggs");
        const ops = planBodySync(remote, "Buy milk and eggs");
        expect(shape(ops)).toEqual(["update p1 → \"Buy milk and eggs\"", "remove p2"]);
    });

    it("reorder → move (keeps block id; delete+insert would drop other block attributes)", () => {
        const remote = blocks("A", "B", "C");
        const ops = planBodySync(remote, "A\nC\nB");
        expect(shape(ops)).toEqual(["move p3 after p1"]);
    });

    it("blank line becomes an empty paragraph block (a valid block in SiYuan)", () => {
        const remote = blocks("First paragraph");
        const ops = planBodySync(remote, "First paragraph\n\nThird paragraph");
        expect(shape(ops)).toEqual(["insert \"\" after p1", "insert \"Third paragraph\" after new:k1"]);
    });

    it("leading/trailing blank lines → stable: same input twice gives same result, no churn on blank lines", () => {
        const remote = blocks("Body");
        const a = shape(planBodySync(remote, "Body\n"));
        const b = shape(planBodySync(remote, "Body\n"));
        expect(a).toEqual(b);
        // trailing blank line = user pressed Enter once → should produce a new empty paragraph
        expect(a).toEqual(["insert \"\" after p1"]);
    });

    it("operation order: update, then insert/move, finally remove — insert anchors never point at blocks about to be deleted", () => {
        // p2 will be deleted while a paragraph is also inserted after it
        const remote = blocks("Keep", "Delete me", "Also here");
        const ops = planBodySync(remote, "Keep\nNew content\nAlso here");
        const kinds = ops.map(o => o.kind);
        const lastRemove = kinds.lastIndexOf("remove");
        const firstInsert = kinds.findIndex(k => k === "insertAfter" || k === "move");
        if (lastRemove >= 0 && firstInsert >= 0) expect(firstInsert).toBeLessThan(lastRemove);
        // and no insert anchors on p2
        for (const op of ops) {
            if (op.kind !== "insertAfter" && op.kind !== "move") continue;
            const after = op.after;
            if (after !== null && after.kind === "remote") expect(after.id).not.toBe("p2");
        }
    });

    it("entirely new content (was empty) → insert from scratch, not update a nonexistent block", () => {
        const ops = planBodySync([], "First paragraph\nSecond paragraph");
        expect(shape(ops)).toEqual(["insert \"First paragraph\" after head", "insert \"Second paragraph\" after new:k1"]);
    });

    it("delete everything → only remove", () => {
        const remote = blocks("A", "B");
        expect(shape(planBodySync(remote, ""))).toEqual(["remove p1", "remove p2"]);
    });

    it("newly inserted blocks must be able to anchor each other (local key, without waiting for kernel id)", () => {
        const remote = blocks("head");
        const ops = planBodySync(remote, "head\none\ntwo");
        expect(shape(ops)).toEqual(["insert \"one\" after p1", "insert \"two\" after new:k1"]);
    });
});

describe("applyPlanToBlocks: locally computes new block structure after submit (without re-reading kernel)", () => {
    const ids = new Map([["k1", "n1"], ["k2", "n2"]]);
    const idOf = (k: string) => ids.get(k) ?? `?${k}`;
    const plain = (bs: Array<{ text: string }>) => bs.map(b => b.text);

    it("update / delete / insert / move all apply to the block list", () => {
        const remote = blocks("A", "B", "C");
        const ops = planBodySync(remote, "A\nnew\nC");
        expect(plain(applyPlanToBlocks(remote, ops, idOf))).toEqual(["A", "new", "C"]);
    });

    it("new block ids come from kernel return values (not guessed locally)", () => {
        const out = applyPlanToBlocks([], planBodySync([], "First paragraph"), idOf);
        expect(out.map(b => b.id)).toEqual(["n1"]);
    });

    it("★ invariant: computed blocks + same text → empty plan (otherwise next submit re-inserts everything)", () => {
        const cases: Array<[string, string]> = [
            ["", "one\ntwo\nthree"],
            ["A\nB\nC", "A\nnew\nB\nC"],
            ["A\nB\nC", "A\nC\nB"],
            ["A\nB", "A"],
            ["A", "A\nB"],
            ["A\nB\nC", "C\nB\nA"],
        ];
        for (const [before, after] of cases) {
            const remote = before === "" ? [] : before.split("\n").map((t, i) => ({ id: `p${i + 1}`, text: t }));
            const ops1 = planBodySync(remote, after);
            const next = applyPlanToBlocks(remote, ops1, idOf);
            expect(planBodySync(next, after), `case ${JSON.stringify(before)} → ${JSON.stringify(after)}`).toEqual([]);
        }
    });
});
