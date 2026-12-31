import { ATTR } from "@quipulo/core/model/attrs";
import { shiftReminders } from "@quipulo/core/model/remind";
import {
    patchAbandon, patchAllDay, patchDue, patchList, patchPriority,
    patchRange, patchRemindAdd, patchRemindClear, patchRemindPreset,
    patchRemindRemove, patchRepeatClear, patchRepeatPreset, REMIND_PRESETS,
} from "@quipulo/ui/panel/panelActions";
import { describe, expect, it } from "vitest";

const NOW = new Date(2026, 8, 25, 10, 0); // 2026-09-25 Friday

describe("date", () => {
    it("today: all-day in, all-day out", () => {
        expect(patchDue({ [ATTR.due]: "20260101" }, "today", NOW)).toEqual({ [ATTR.due]: "20260925" });
    });
    it("tomorrow: preserves original time", () => {
        expect(patchDue({ [ATTR.due]: "202601011430" }, "tomorrow", NOW)).toEqual({ [ATTR.due]: "202609261430" });
    });
    it("day after tomorrow", () => {
        expect(patchDue({}, "dayAfter", NOW)).toEqual({ [ATTR.due]: "20260927" });
    });
    it("clear writes empty string", () => {
        expect(patchDue({ [ATTR.due]: "20260925" }, "clear", NOW)).toEqual({ [ATTR.due]: "" });
    });
    it("writes only custom-quipulo-due, does not touch start", () => {
        const p = patchDue({ [ATTR.start]: "202609201000" }, "today", NOW);
        expect(Object.keys(p)).toEqual([ATTR.due]);
    });
});

describe("time range", () => {
    it("writes both start + due", () => {
        expect(patchRange({}, "202609250900", "202609251200")).toEqual({
            [ATTR.start]: "202609250900",
            [ATTR.due]: "202609251200",
        });
    });
    it("either empty → corresponding key gets empty string (= clear)", () => {
        expect(patchRange({}, "", "202609251200")).toEqual({ [ATTR.start]: "", [ATTR.due]: "202609251200" });
    });
});

describe("priority", () => {
    it("four levels", () => {
        expect(patchPriority("high")).toEqual({ [ATTR.pri]: "1" });
        expect(patchPriority("medium")).toEqual({ [ATTR.pri]: "2" });
        expect(patchPriority("low")).toEqual({ [ATTR.pri]: "3" });
        expect(patchPriority("none")).toEqual({ [ATTR.pri]: "" });
    });
});

describe("reminder presets", () => {
    it("preset list is complete and all tied to due", () => {
        const ids = REMIND_PRESETS.map(p => p.id);
        expect(ids).toEqual(["at0", "d1", "d2", "d3", "w1", "m5", "ontime"]);
        for (const p of REMIND_PRESETS) {
            expect(p.labelKey.length).toBeGreaterThan(0);
        }
    });
    it("all-day due 20260925 + 2 days before 09:00 → 202609230900", () => {
        expect(patchRemindPreset({ [ATTR.due]: "20260925" }, "d2")).toEqual({
            [ATTR.remind]: "202609230900",
        });
    });
    it("on the dot: uses original time when present", () => {
        expect(patchRemindPreset({ [ATTR.due]: "202609251430" }, "ontime")).toEqual({
            [ATTR.remind]: "202609251430",
        });
    });
    it("no due → presets write nothing (UI layer shows hint)", () => {
        expect(patchRemindPreset({}, "d2")).toBeNull();
    });
    it("custom absolute time", () => {
        expect(patchRemindAdd({}, "202609251200")).toEqual({ [ATTR.remind]: "202609251200" });
    });
});

describe("multiple reminders", () => {
    it("accumulates", () => {
        expect(patchRemindAdd({ [ATTR.remind]: "202609230900" }, "202609240900")).toEqual({
            [ATTR.remind]: "202609230900 202609240900",
        });
    });
    it("dedupes + sorts ascending", () => {
        expect(patchRemindAdd({ [ATTR.remind]: "202609240900 202609230900" }, "202609230900")).toEqual({
            [ATTR.remind]: "202609230900 202609240900",
        });
    });
    it("deletes one", () => {
        expect(patchRemindRemove({ [ATTR.remind]: "202609230900 202609240900" }, "202609230900")).toEqual({
            [ATTR.remind]: "202609240900",
        });
    });
    it("deletes last → writes empty string", () => {
        expect(patchRemindRemove({ [ATTR.remind]: "202609230900" }, "202609230900")).toEqual({
            [ATTR.remind]: "",
        });
    });
    it("clears all", () => {
        expect(patchRemindClear()).toEqual({ [ATTR.remind]: "" });
    });
});

describe("reminders shift by same delta when due changes", () => {
    it("+6 days: 9/23 09:00 → 9/29 09:00", () => {
        expect(shiftReminders(["202609230900"], "20260925", "20261001")).toEqual(["202609290900"]);
    });
    it("month and year boundaries handled", () => {
        expect(shiftReminders(["202612310900"], "20261231", "20270101")).toEqual(["202701010900"]);
    });
    it("multiple reminders shift together", () => {
        expect(shiftReminders(["202609230900", "202609240900"], "20260925", "20260926"))
            .toEqual(["202609240900", "202609250900"]);
    });
    it("original due empty → no shift, returned unchanged", () => {
        expect(shiftReminders(["202609230900"], "", "20260926")).toEqual(["202609230900"]);
    });
    it("patchDue includes shifted reminders (only case that touches remind)", () => {
        const attrs = { [ATTR.due]: "20260925", [ATTR.remind]: "202609230900" };
        const p = patchDue(attrs, "today", new Date(2026, 9, 1, 10, 0));
        expect(p[ATTR.due]).toBe("20261001");
        expect(p[ATTR.remind]).toBe("202609290900");
    });
    it("no reminders → must not add a remind key", () => {
        const p = patchDue({ [ATTR.due]: "20260925" }, "today", NOW);
        expect(p).not.toHaveProperty(ATTR.remind);
    });
});

describe("repeat", () => {
    it("anchor uses current due", () => {
        expect(patchRepeatPreset({ [ATTR.due]: "20260930" }, "monthly", NOW)).toEqual({
            [ATTR.repeat]: "FREQ=MONTHLY;BYMONTHDAY=30",
        });
    });
    it("no due → anchor is today", () => {
        expect(patchRepeatPreset({}, "monthly", NOW)).toEqual({
            [ATTR.repeat]: "FREQ=MONTHLY;BYMONTHDAY=25",
        });
    });
    it("clear", () => {
        expect(patchRepeatClear()).toEqual({ [ATTR.repeat]: "" });
    });
});

describe("list and abandon", () => {
    it("list set / clear", () => {
        expect(patchList("Work")).toEqual({ [ATTR.list]: "Work" });
        expect(patchList(null)).toEqual({ [ATTR.list]: "" });
        expect(patchList("   ")).toEqual({ [ATTR.list]: "" });
    });
    it("abandon set / unset", () => {
        expect(patchAbandon(true)).toEqual({ [ATTR.abandoned]: "1" });
        expect(patchAbandon(false)).toEqual({ [ATTR.abandoned]: "" });
    });
});

describe("empty attrs do not throw", () => {
    it("all panel actions run on attrs={}", () => {
        expect(() => patchDue({}, "today", NOW)).not.toThrow();
        expect(() => patchPriority("high")).not.toThrow();
        expect(() => patchRemindPreset({}, "d2")).not.toThrow();
        expect(() => patchRemindAdd({}, "202609251200")).not.toThrow();
        expect(() => patchRemindRemove({}, "202609251200")).not.toThrow();
        expect(() => patchRepeatPreset({}, "daily", NOW)).not.toThrow();
        expect(() => patchList(null)).not.toThrow();
        expect(() => shiftReminders([], "", "")).not.toThrow();
    });
});

// ══════════ all-day ══════════

describe("AD all-day toggle", () => {
    const at = (over = {}) => ({ [ATTR.due]: "202609251430", [ATTR.start]: "202609201000", ...over });

    it("turn on all-day: 12 digits → 8 digits (drops time)", () => {
        expect(patchAllDay(at(), true)[ATTR.due]).toBe("20260925");
    });
    it("turn off all-day: 8 digits → 12 digits 09:00", () => {
        expect(patchAllDay({ [ATTR.due]: "20260925" }, false)[ATTR.due]).toBe("202609250900");
    });
    it("start transforms too", () => {
        const p = patchAllDay(at(), true);
        expect(p[ATTR.start]).toBe("20260920");
        expect(patchAllDay({ [ATTR.start]: "20260920" }, false)[ATTR.start]).toBe("202609200900");
    });
    it("reminders **unchanged** — date didn't change, only time shape", () => {
        const p = patchAllDay(at({ [ATTR.remind]: "202609250900" }), true);
        expect(p).not.toHaveProperty(ATTR.remind);
    });
    it("no due / start → no throw, no extra keys", () => {
        expect(patchAllDay({}, true)).toEqual({});
    });
    it("already all-day set all-day again → same value", () => {
        expect(patchAllDay({ [ATTR.due]: "20260925" }, true)[ATTR.due]).toBe("20260925");
    });
});

describe("direct edit start/due (reminders must follow date changes)", () => {
    const withRemind = {
        [ATTR.due]: "202609251430",
        [ATTR.remind]: "202609240900",
    };
    it("due date changes → reminders shift by same delta", () => {
        const p = patchRange(withRemind, "", "20260927");
        expect(p[ATTR.due]).toBe("20260927");
        // 9/25 → 9/27 is +2 days
        expect(p[ATTR.remind]).toBe("202609260900");
    });
    it("only start time changes, due unchanged → reminders unchanged", () => {
        const p = patchRange(withRemind, "202609201000", "202609251430");
        expect(p[ATTR.start]).toBe("202609201000");
        expect(p).not.toHaveProperty(ATTR.remind);
    });
    it("clear due → clear reminders too (otherwise they point at a nonexistent date)", () => {
        const p = patchRange(withRemind, "", "");
        expect(p[ATTR.due]).toBe("");
        expect(p[ATTR.remind]).toBe("");
    });
    it("no reminders → no extra key", () => {
        const p = patchRange({ [ATTR.due]: "20260925" }, "", "20260927");
        expect(p).not.toHaveProperty(ATTR.remind);
    });
    it("originally no due (first set) → reminders unchanged, no false shift", () => {
        const p = patchRange({ [ATTR.remind]: "202609240900" }, "", "20260927");
        expect(p).not.toHaveProperty(ATTR.remind);
    });
    it("start time with time component is written as-is", () => {
        expect(patchRange({}, "202609201000", "")[ATTR.start]).toBe("202609201000");
    });
});

describe("DC clearing date and reminders (all three paths must agree)", () => {
    const withR = { [ATTR.due]: "20260925", [ATTR.remind]: "202609240900" };
    it("shortcut path patchDue(clear) clears reminders", () => {
        const p = patchDue(withR, "clear", new Date(2026, 8, 25));
        expect(p[ATTR.due]).toBe("");
        expect(p[ATTR.remind]).toBe("");
    });
    it("panel input path patchRange('') also clears", () => {
        expect(patchRange(withR, "", "")[ATTR.remind]).toBe("");
    });
    it("no reminders → no extra key", () => {
        expect(patchDue({ [ATTR.due]: "20260925" }, "clear", new Date(2026, 8, 25)))
            .not
            .toHaveProperty(ATTR.remind);
        expect(patchRange({ [ATTR.due]: "20260925" }, "", "")).not.toHaveProperty(ATTR.remind);
    });
    it("two paths produce identical patch for the same reschedule", () => {
        const a = patchDue(withR, "tomorrow", new Date(2026, 8, 25));
        const b = patchRange(withR, "", "20260926");
        expect(a[ATTR.due]).toBe(b[ATTR.due]);
        expect(a[ATTR.remind]).toBe(b[ATTR.remind]);
    });
});
