import { describe, expect, it } from "vitest";
import { ATTR, readAttr, toMeta } from "../../src/model/attrs";

describe("missing values", () => {
    it("empty string attribute counts as absent", () => {
        expect(readAttr({ [ATTR.pri]: "" }, ATTR.pri)).toBeUndefined();
    });
    it("empty attribute map -> TaskMeta all empty", () => {
        const meta = toMeta({});
        expect(meta.due).toBeUndefined();
        expect(meta.pri).toBe("none");
        expect(meta.remind).toEqual([]);
        expect(meta.repeat).toBeNull();
        expect(meta.abandoned).toBe(false);
    });
});

describe("full mapping", () => {
    const attrs = {
        [ATTR.due]: "202609251430",
        [ATTR.start]: "202609250900",
        [ATTR.pri]: "1",
        [ATTR.remind]: "202609230900 202609240900",
        [ATTR.repeat]: "FREQ=WEEKLY;BYDAY=FR",
        [ATTR.list]: "Work",
        [ATTR.done]: "202609251500",
        [ATTR.abandoned]: "1",
        [ATTR.spent]: "3",
    };
    it("each field maps correctly", () => {
        const m = toMeta(attrs);
        expect(m.due).toBe("202609251430");
        expect(m.start).toBe("202609250900");
        expect(m.pri).toBe("high");
        expect(m.remind).toEqual(["202609230900", "202609240900"]);
        expect(m.repeat?.freq).toBe("WEEKLY");
        expect(m.repeat?.byDay).toEqual(["FR"]);
        expect(m.list).toBe("Work");
        expect(m.done).toBe("202609251500");
        expect(m.abandoned).toBe(true);
        expect(m.spent).toBe(3);
    });
    it("invalid date treated as absent, not passed through", () => {
        const m = toMeta({ [ATTR.due]: "abc" });
        expect(m.due).toBeUndefined();
    });
    it("invalid repeat treated as absent", () => {
        const m = toMeta({ [ATTR.repeat]: "FREQ=LUNAR" });
        expect(m.repeat).toBeNull();
    });
    it("invalid spent value is ignored", () => {
        expect(toMeta({ [ATTR.spent]: "abc" }).spent).toBeUndefined();
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group B: attribute namespace contract
//
//   All 12 attributes carry the namespace prefix `custom-quipulo-`.
//
//   This only guards "the names themselves": the 12 values follow kernel naming rules and
//   short names match expectations one-to-one.
// ─────────────────────────────────────────────────────────────────────────────

describe("namespace contract", () => {
    it("ATTR has exactly 12 entries, all starting with custom-quipulo-", () => {
        const values = Object.values(ATTR);
        expect(values).toHaveLength(12);
        for (const v of values) {
            expect(v.startsWith("custom-quipulo-")).toBe(true);
        }
    });

    it("all 12 values are distinct", () => {
        expect(new Set(Object.values(ATTR)).size).toBe(12);
    });

    it("follows kernel naming: letter after custom-, overall ^[a-z][a-z0-9-]*$", () => {
        for (const v of Object.values(ATTR)) {
            expect(v).toMatch(/^custom-quipulo-[a-z][a-z0-9-]*$/);
        }
    });

    it("the 12 short names match expectations one-to-one (omission or extras fail)", () => {
        expect(Object.keys(ATTR).sort()).toEqual(
            ["abandoned", "done", "due", "list", "pin", "pri", "remind", "repeat", "repeatFrom", "spent", "start", "task"].sort(),
        );
        expect(ATTR.due).toBe("custom-quipulo-due");
        expect(ATTR.repeatFrom).toBe("custom-quipulo-repeat-from");
        expect(ATTR.task).toBe("custom-quipulo-task");
    });
});
