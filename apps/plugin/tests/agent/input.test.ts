import { ATTR } from "@quipulo/core/model/attrs";
import { describe, expect, it } from "vitest";
import {
    assertAllowedKeys, assertUpdateShape, parseCreateInput, parseGetInput, parseListInput, parseListListsInput,
    parseTaskId, parseUpdateFields, requireAction,
} from "../../src/agent/input";
import { isRepeatPreset, REPEAT_PRESET_IDS, repeatPresetOfRule, repeatRuleFromPreset } from "../../src/agent/repeat";

const NOW = new Date(2026, 8, 25, 10, 0); // 2026-09-25 Friday

describe("Agent action and id validation", () => {
    it("requires a known action for the capability kind", () => {
        expect(requireAction({ action: "list" }, "read")).toBe("list");
        expect(requireAction({ action: "create" }, "write")).toBe("create");
        expect(() => requireAction({}, "read")).toThrow(/invalid_input: action is required/);
        expect(() => requireAction({ action: "create" }, "read")).toThrow(/Unknown action/);
        expect(() => requireAction({ action: "delete" }, "write")).toThrow(/Unknown action/);
    });

    it("validates task ids and blocks SQL metacharacters", () => {
        expect(parseTaskId(" 20261010120000-abcdefg ")).toBe("20261010120000-abcdefg");
        expect(parseTaskId("TASK0001")).toBe("TASK0001");
        for (const bad of ["T1", "abc' OR 1=1", "abc/def", 123]) {
            expect(() => parseTaskId(bad), String(bad)).toThrow(/invalid_input/);
        }
    });

    it("rejects unknown fields", () => {
        expect(() => assertAllowedKeys({ action: "list", bogus: true }, ["action"], "list")).toThrow(/Unknown field "bogus"/);
        expect(() => parseListListsInput({ action: "list_lists" })).not.toThrow();
        expect(() => parseListListsInput({ action: "list_lists", limit: 1 })).toThrow(/Unknown field/);
    });
});

describe("read input parsing", () => {
    it("applies list defaults and accepts all filters", () => {
        expect(parseListInput({ action: "list" })).toEqual({
            status: "open", unscheduled: false, limit: 20, offset: 0,
        });
        expect(parseListInput({
            action: "list",
            status: "all",
            listName: " Work ",
            priority: "high",
            dueFrom: "2026-09-01",
            dueTo: "2026-09-30",
            limit: 100,
            offset: 40,
        })).toEqual({
            status: "all",
            listName: "Work",
            priority: "high",
            dueFrom: "20260901",
            dueTo: "20260930",
            unscheduled: false,
            limit: 100,
            offset: 40,
        });
        expect(parseListInput({ action: "list", listName: "" }).listName).toBe("");
        expect(parseListInput({ action: "list", unscheduled: true }).unscheduled).toBe(true);
    });

    it("rejects invalid list filters", () => {
        expect(() => parseListInput({ action: "list", listName: null })).toThrow(/listName must be a string/);
        expect(() => parseListInput({ action: "list", limit: 101 })).toThrow(/limit must be an integer between 1 and 100/);
        expect(() => parseListInput({ action: "list", limit: 0 })).toThrow(/limit/);
        expect(() => parseListInput({ action: "list", limit: 1.5 })).toThrow(/limit/);
        expect(() => parseListInput({ action: "list", offset: -1 })).toThrow(/offset/);
        expect(() => parseListInput({ action: "list", unscheduled: "yes" })).toThrow(/unscheduled/);
        expect(() => parseListInput({ action: "list", status: "closed" })).toThrow(/status/);
        expect(() => parseListInput({ action: "list", priority: "urgent" })).toThrow(/priority/);
        expect(() => parseListInput({ action: "list", dueFrom: "2026-09-30", dueTo: "2026-09-01" })).toThrow(/dueFrom/);
        expect(() => parseListInput({ action: "list", unscheduled: true, dueFrom: "2026-09-01" })).toThrow(/cannot be combined/);
        expect(() => parseListInput({ action: "list", extra: 1 })).toThrow(/Unknown field/);
    });

    it("parses get input", () => {
        expect(parseGetInput({ action: "get", id: "TASK0001" })).toEqual({ id: "TASK0001", includeBody: false });
        expect(parseGetInput({ action: "get", id: "TASK0001", includeBody: true }).includeBody).toBe(true);
        expect(() => parseGetInput({ action: "get", id: "TASK0001", status: "open" })).toThrow(/Unknown field/);
        expect(() => parseGetInput({ action: "get" })).toThrow(/id must be a task document id/);
    });
});

describe("repeat preset mapping", () => {
    it("builds and recognizes every product preset", () => {
        expect(REPEAT_PRESET_IDS).toEqual(["daily", "weekly", "monthly", "yearly", "workday", "weekend", "biweekly", "monthEnd"]);
        for (const preset of REPEAT_PRESET_IDS) {
            expect(isRepeatPreset(preset)).toBe(true);
            const rule = repeatRuleFromPreset(preset, "20260925", NOW);
            expect(repeatPresetOfRule(rule), preset).toBe(preset);
        }
        expect(repeatRuleFromPreset("weekly", "20260925", NOW)).toBe("FREQ=WEEKLY;BYDAY=FR");
        expect(repeatRuleFromPreset("monthly", null, NOW)).toBe("FREQ=MONTHLY;BYMONTHDAY=25");
    });

    it("marks rules outside the presets as custom and ignores invalid values", () => {
        expect(repeatPresetOfRule("FREQ=DAILY;COUNT=3")).toBe("custom");
        expect(repeatPresetOfRule("")).toBeNull();
        expect(repeatPresetOfRule("not-a-rule")).toBeNull();
        expect(isRepeatPreset("hourly")).toBe(false);
    });

    it("recognizes presets by rule shape, independent of the current date or due date", () => {
        expect(repeatPresetOfRule("FREQ=WEEKLY;BYDAY=FR")).toBe("weekly");
        expect(repeatPresetOfRule("FREQ=WEEKLY;BYDAY=WE")).toBe("weekly");
        expect(repeatPresetOfRule("FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,TU,WE,TH,FR")).toBe("workday");
        expect(repeatPresetOfRule("FREQ=WEEKLY;BYDAY=SA,SU")).toBe("weekend");
        expect(repeatPresetOfRule("FREQ=MONTHLY;BYMONTHDAY=-1")).toBe("monthEnd");
        expect(repeatPresetOfRule("FREQ=DAILY;INTERVAL=2")).toBe("custom");
    });
});

describe("create input", () => {
    it("normalizes task fields and anchors repeat presets to due", () => {
        expect(parseCreateInput({
            action: "create",
            title: "  Write report  ",
            due: "2026-09-25T14:30",
            start: "2026-09-24",
            priority: "high",
            listName: " Work ",
            tags: ["#quarter", "work", "quarter"],
            repeat: "daily",
        }, NOW)).toEqual({
            title: "Write report",
            due: "202609251430",
            start: "20260924",
            priority: "high",
            list: "Work",
            repeat: "FREQ=DAILY",
            tags: ["quarter", "work"],
        });
    });

    it("defaults optional create fields to absent/empty", () => {
        expect(parseCreateInput({ action: "create", title: "Read book" }, NOW)).toEqual({
            title: "Read book", due: null, start: null, tags: [],
        });
        expect(parseCreateInput({ action: "create", title: "Read book", listName: "", repeat: null, due: null }, NOW)).toEqual({
            title: "Read book", due: null, start: null, tags: [],
        });
    });

    it("rejects malformed create fields", () => {
        expect(() => parseCreateInput({ action: "create" }, NOW)).toThrow(/title/);
        expect(() => parseCreateInput({ action: "create", title: "  " }, NOW)).toThrow(/title/);
        expect(() => parseCreateInput({ action: "create", title: "a\nb" }, NOW)).toThrow(/title/);
        expect(() => parseCreateInput({ action: "create", title: "x", due: "2026-02-30" }, NOW)).toThrow(/invalid_input/);
        expect(() => parseCreateInput({ action: "create", title: "x", priority: "urgent" }, NOW)).toThrow(/priority/);
        expect(() => parseCreateInput({ action: "create", title: "x", repeat: "hourly" }, NOW)).toThrow(/repeat/);
        expect(() => parseCreateInput({ action: "create", title: "x", tags: ["a,b"] }, NOW)).toThrow(/Tag/);
        expect(() => parseCreateInput({ action: "create", title: "x", tags: [" "] }, NOW)).toThrow(/must not contain empty/);
        expect(() => parseCreateInput({ action: "create", title: "x", tags: ["a\tb"] }, NOW)).toThrow(/control characters/);
        expect(() => parseCreateInput({ action: "create", title: "x", tags: ["a".repeat(101)] }, NOW)).toThrow(/at most 100/);
        expect(() => parseCreateInput({ action: "create", title: "x", tags: Array.from({ length: 51 }, (_, i) => `t${i}`) }, NOW)).toThrow(/at most 50/);
        expect(() => parseCreateInput({ action: "create", title: "x", tags: "a" }, NOW)).toThrow(/tags must be an array/);
        expect(() => parseCreateInput({ action: "create", title: "x", listName: "a\nb" }, NOW)).toThrow(/listName/);
        expect(() => parseCreateInput({ action: "create", title: "x", notebook: "NB1" }, NOW)).toThrow(/Unknown field/);
    });
});

describe("update input", () => {
    it("supports clearing via null/empty values", () => {
        const update = parseUpdateFields({
            action: "update",
            due: null,
            start: null,
            priority: "none",
            listName: null,
            tags: [],
            repeat: null,
        }, { due: "20260925", start: "20260924" }, NOW);
        expect(update.title).toBeUndefined();
        expect(update.attrsPatch).toEqual({
            [ATTR.due]: "",
            [ATTR.start]: "",
            [ATTR.pri]: "",
            [ATTR.list]: "",
            tags: "",
            [ATTR.repeat]: "",
        });
        expect(update.touchedKeys).toHaveLength(6);
        expect(parseUpdateFields({ action: "update", listName: "" }, { due: null, start: null }, NOW).attrsPatch[ATTR.list]).toBe("");
    });

    it("anchors repeat to the updated due date or the current due date", () => {
        const updatedDue = parseUpdateFields({
            action: "update",
            due: "2026-10-08",
            repeat: "weekly",
        }, { due: "20260925", start: null }, NOW);
        expect(updatedDue.attrsPatch[ATTR.due]).toBe("20261008");
        expect(updatedDue.attrsPatch[ATTR.repeat]).toBe("FREQ=WEEKLY;BYDAY=TH");

        const existingDue = parseUpdateFields({
            action: "update",
            repeat: "weekly",
        }, { due: "20261002", start: null }, NOW);
        expect(existingDue.attrsPatch[ATTR.repeat]).toBe("FREQ=WEEKLY;BYDAY=FR");

        const noDue = parseUpdateFields({ action: "update", repeat: "monthly" }, { due: null, start: null }, NOW);
        expect(noDue.attrsPatch[ATTR.repeat]).toBe("FREQ=MONTHLY;BYMONTHDAY=25");
    });

    it("shifts reminders when due moves and clears them when due is removed", () => {
        const shifted = parseUpdateFields({ action: "update", due: "2026-10-08" }, {
            due: "20260925", start: null, remind: "202609240900",
        }, NOW);
        expect(shifted.attrsPatch[ATTR.due]).toBe("20261008");
        expect(shifted.attrsPatch[ATTR.remind]).toBe("202610070900");
        expect(shifted.touchedKeys).toContain(ATTR.remind);

        const cleared = parseUpdateFields({ action: "update", due: null }, {
            due: "20260925", start: null, remind: "202609240900",
        }, NOW);
        expect(cleared.attrsPatch[ATTR.due]).toBe("");
        expect(cleared.attrsPatch[ATTR.remind]).toBe("");

        const noRemind = parseUpdateFields({ action: "update", due: "2026-10-08" }, { due: "20260925", start: null }, NOW);
        expect(ATTR.remind in noRemind.attrsPatch).toBe(false);

        const unchanged = parseUpdateFields({ action: "update", due: "2026-09-25" }, {
            due: "20260925", start: null, remind: "202609240900",
        }, NOW);
        expect(ATTR.remind in unchanged.attrsPatch).toBe(false);

        const shapeChange = parseUpdateFields({ action: "update", due: "2026-09-25" }, {
            due: "202609251430", start: null, remind: "202609251425",
        }, NOW);
        expect(ATTR.remind in shapeChange.attrsPatch).toBe(false);
    });

    it("requires at least one field and validates values", () => {
        expect(() => parseUpdateFields({ action: "update" }, { due: null, start: null }, NOW)).toThrow(/at least one field/);
        expect(() => parseUpdateFields({ action: "update", title: " " }, { due: null, start: null }, NOW)).toThrow(/title/);
        expect(() => parseUpdateFields({ action: "update", due: "" }, { due: null, start: null }, NOW)).toThrow(/due/);
        expect(() => parseUpdateFields({ action: "update", priority: "urgent" }, { due: null, start: null }, NOW)).toThrow(/priority/);
        expect(() => parseUpdateFields({ action: "update", repeat: "hourly" }, { due: null, start: null }, NOW)).toThrow(/repeat/);
    });

    it("validates update shape and ignores unknown fields", () => {
        expect(assertUpdateShape({ action: "update", id: "TASK0001", title: "New" })).toBe("TASK0001");
        expect(() => assertUpdateShape({ action: "update", id: "TASK0001", done: true })).toThrow(/Unknown field/);
        expect(() => assertUpdateShape({ action: "update", id: "bad'id" })).toThrow(/invalid_input/);
    });
});
