import type { NewTask } from "../../src/model/newTask";
import { describe, expect, it } from "vitest";
import { ATTR } from "../../src/model/attrs";
import { asNewTask, newTaskAttrs, newTaskFrom, newTaskFromInput } from "../../src/model/newTask";
import { parseQuickAdd } from "../../src/model/quickAdd";

const base: NewTask = { title: "Write report", due: null };

describe("NewTask · attribute patch", () => {
    it("always sets the task marker (without it, not a task)", () => {
        expect(newTaskAttrs(base)[ATTR.task]).toBe("1");
    });

    it("writes nothing for absent fields — never wipe existing attributes with empty strings", () => {
        const p = newTaskAttrs(base);
        expect(Object.keys(p)).toEqual([ATTR.task]);
    });

    it("writes due only when present", () => {
        expect(newTaskAttrs({ ...base, due: "20261012" })[ATTR.due]).toBe("20261012");
        expect(newTaskAttrs({ ...base, due: null })[ATTR.due]).toBeUndefined();
        expect(newTaskAttrs({ ...base, due: "" })[ATTR.due]).toBeUndefined();
    });

    it("writes start only when present", () => {
        expect(newTaskAttrs({ ...base, start: "202610121000" })[ATTR.start]).toBe("202610121000");
        expect(newTaskAttrs({ ...base, start: null })[ATTR.start]).toBeUndefined();
        expect(newTaskAttrs({ ...base, start: "" })[ATTR.start]).toBeUndefined();
    });

    it("priority stores 1/2/3 per the attribute contract, not high/medium/low", () => {
        expect(newTaskAttrs({ ...base, priority: "high" })[ATTR.pri]).toBe("1");
        expect(newTaskAttrs({ ...base, priority: "medium" })[ATTR.pri]).toBe("2");
        expect(newTaskAttrs({ ...base, priority: "low" })[ATTR.pri]).toBe("3");
    });

    it("* priority none = do not write, not write a 0", () => {
        // Writing `0` would add a pile of blocks to the `custom-quipulo-pri = '0'` bucket in SQL
        expect(newTaskAttrs({ ...base, priority: "none" })[ATTR.pri]).toBeUndefined();
    });

    it("list name is trimmed; empty list is not written", () => {
        expect(newTaskAttrs({ ...base, list: " Work " })[ATTR.list]).toBe("Work");
        expect(newTaskAttrs({ ...base, list: "   " })[ATTR.list]).toBeUndefined();
    });

    it("repeat rule is written as-is", () => {
        expect(newTaskAttrs({ ...base, repeat: "FREQ=DAILY" })[ATTR.repeat]).toBe("FREQ=DAILY");
        expect(newTaskAttrs({ ...base, repeat: "" })[ATTR.repeat]).toBeUndefined();
    });

    it("tags use SiYuan's built-in tags attribute (comma-separated), deduped and emptied", () => {
        expect(newTaskAttrs({ ...base, tags: ["Chores", " Errands ", "Chores", ""] }).tags).toBe("Chores,Errands");
        expect(newTaskAttrs({ ...base, tags: [] }).tags).toBeUndefined();
    });

    it("attribute names all come from ATTR (renames cannot be missed)", () => {
        const p = newTaskAttrs({
            title: "t", due: "20261012", priority: "high", list: "Work",
            repeat: "FREQ=DAILY", tags: ["x"],
        });
        const allowed = new Set<string>([...Object.values(ATTR), "tags"]);
        for (const k of Object.keys(p)) {
            expect(allowed.has(k), `${k} is not a contract attribute name`).toBe(true);
        }
    });
});

describe("NewTask · from a one-liner (shared by both quick-capture ends)", () => {
    it("parse result + fallback date -> creation input", () => {
        const q = parseQuickAdd("Write report *明天9点 !高 ~work ^每周 #quarter", new Date("2026-09-25T10:00:00"));
        expect(newTaskFrom(q, null)).toEqual({
            title: "Write report",
            due: "202609260900",
            priority: "high",
            list: "work",
            // * Same as above: the Chinese weekly repeat token now locks the anchor (2026-09-25 is Friday)
            repeat: "FREQ=WEEKLY;BYDAY=FR",
            tags: ["quarter"],
        });
    });

    it("* user-specified date wins; fallback only when absent", () => {
        const now = new Date("2026-09-25T10:00:00");
        expect(newTaskFrom(parseQuickAdd("Pay rent *明天", now), "20260925").due).toBe("20260926");
        expect(newTaskFrom(parseQuickAdd("Pay rent", now), "20260925").due).toBe("20260925");
        expect(newTaskFrom(parseQuickAdd("Pay rent", now), null).due).toBeNull();
    });

    it("* no priority written = none (attribute omitted), not \"keep as-is\"", () => {
        const now = new Date("2026-09-25T10:00:00");
        expect(newTaskFrom(parseQuickAdd("Buy milk", now), null).priority).toBe("none");
        expect(newTaskFrom(parseQuickAdd("Buy milk !无", now), null).priority).toBe("none");
    });

    it("empty list / repeat are not written as empty strings (empty string means deleted in SiYuan and clears the attribute)", () => {
        const q = parseQuickAdd("Buy milk", new Date("2026-09-25T10:00:00"));
        const t = newTaskFrom(q, null);
        expect(t.list).toBeUndefined();
        expect(t.repeat).toBeUndefined();
        expect(newTaskAttrs(t)).toEqual({ [ATTR.task]: "1" });
    });
});

describe("NewTask · bare title input (callers may pass a string)", () => {
    /**
     * `apps/app` is excluded from pnpm workspaces (React version conflict) and ships its own
     * node_modules, resolving shared packages via aliases. `addSubTask` accepts `NewTask | string`,
     * so a bare string must normalize to `{ title }` — without this, `input.title` is undefined
     * and `sanitizeTitle` falls back to the unnamed-task default, with no error anywhere.
     */
    it("* string -> title only (not title: undefined)", () => {
        expect(asNewTask("Buy groceries")).toEqual({ title: "Buy groceries", due: null });
    });

    it("returns a task as-is (no copy, no mutation)", () => {
        const t = { title: "Write report", due: "20261015", priority: "high" as const };
        expect(asNewTask(t)).toBe(t);
    });

    it("* normalized attributes are correct (not the unnamed-task fallback + empty attributes)", () => {
        const p = newTaskAttrs(asNewTask("Buy groceries"));
        expect(Object.keys(p)).toEqual([ATTR.task]);
    });
});

describe("NewTask · user quick-add string input (subtasks)", () => {
    it("parses quick-add tokens in a bare string", () => {
        const t = newTaskFromInput("Write report *明天9点 !高 ~work #quarter", new Date("2026-09-25T10:00:00"));
        expect(t).toMatchObject({
            title: "Write report", due: "202609260900", priority: "high", list: "work", tags: ["quarter"],
        });
        expect(t.start).toBeUndefined();
    });
    it("passes an existing NewTask through unchanged", () => {
        const input: NewTask = { title: "Subtask", due: null, priority: "low" };
        expect(newTaskFromInput(input)).toBe(input);
    });
});
