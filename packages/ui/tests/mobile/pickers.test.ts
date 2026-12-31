import { parseRule } from "@quipulo/core/model/repeat";
/**
 * Pure logic for the four detail-page pickers.
 *
 * Lives in the shared package rather than the RN app so the picker logic stays pure, unit-tested,
 * and reusable by any host shell.
 */
import { describe, expect, it } from "vitest";
import { dueOptions, listOptions, priorityOptions, repeatOptions } from "../../src/mobile/pickers";

/** Fix "now" or tests randomly fail across midnight */
const NOW = new Date(2026, 9, 12, 21, 30); // 2026-10-12 21:30 local time

describe("date picker", () => {
    it("offers today / tomorrow / day after tomorrow / next week / clear", () => {
        expect(dueOptions(null, NOW).map(o => o.label)).toEqual(["今天", "明天", "后天", "下周", "清除"]);
    });

    it("with no due date, Clear is disabled (already empty)", () => {
        const clear = dueOptions(null, NOW).find(o => o.label === "清除")!;
        expect(clear.disabled).toBe(true);
        expect(dueOptions("20261012", NOW).find(o => o.label === "清除")!.disabled).toBe(false);
    });

    it("**changing date preserves original time** — an 18:00 task moved to tomorrow stays 18:00", () => {
        const opts = dueOptions("202610121800", NOW);
        expect(opts.find(o => o.label === "明天")!.value).toBe("202610131800");
        expect(opts.find(o => o.label === "后天")!.value).toBe("202610141800");
    });

    it("all-day task (8 digits) stays 8 digits after moving date, no time appears", () => {
        expect(dueOptions("20261012", NOW).find(o => o.label === "明天")!.value).toBe("20261013");
    });

    it("clear returns null (caller deletes attribute), not empty string", () => {
        expect(dueOptions("20261012", NOW).find(o => o.label === "清除")!.value).toBe(null);
    });

    it("today / tomorrow / day after tomorrow resolve to correct dates", () => {
        const o = dueOptions(null, NOW);
        expect(o[0].value).toBe("20261012");
        expect(o[1].value).toBe("20261013");
        expect(o[2].value).toBe("20261014");
    });

    it("\"next week\" means 7 days later, not \"next Monday\" — plain wording, no word games", () => {
        expect(dueOptions("20261012", NOW).find(o => o.label === "下周")!.value).toBe("20261019");
    });

    it("currently selected item is marked", () => {
        const opts = dueOptions("20261013", NOW);
        expect(opts.filter(o => o.current).map(o => o.label)).toEqual(["明天"]);
    });
});

describe("priority picker", () => {
    it("four levels, ordered high / medium / low / none", () => {
        expect(priorityOptions("none").map(o => o.label)).toEqual(["高", "中", "低", "无"]);
    });

    it("writes attribute values 1/2/3, none = null (delete attribute)", () => {
        const o = priorityOptions("none");
        expect(o.map(x => x.value)).toEqual(["high", "medium", "low", null]);
    });

    it("current level is marked", () => {
        expect(priorityOptions("medium").filter(o => o.current).map(o => o.label)).toEqual(["中"]);
    });
});

describe("repeat picker", () => {
    /** Anchor date = task's own due date. 2026-10-13 is a **Tuesday */
    const TUE = new Date(2026, 9, 13);
    const THU = new Date(2026, 9, 15);

    it("presets match core PRESETS (no separate list)", () => {
        expect(repeatOptions(null, TUE).map(o => o.label)).toEqual([
            "每天", "每周", "每月", "每年", "工作日", "周末", "隔周", "每月最后一天", "清除",
        ]);
    });

    it("**weekly locks to anchor's weekday** — Tuesday task repeats every Tuesday", () => {
        const tue = repeatOptions(null, TUE).find(o => o.label === "每周")!.value!;
        const thu = repeatOptions(null, THU).find(o => o.label === "每周")!.value!;
        expect(tue).toContain("BYDAY=TU");
        expect(thu).toContain("BYDAY=TH");
        expect(tue).not.toBe(thu);
    });

    it("**monthly locks to anchor's day of month** — task on the 13th repeats on the 13th", () => {
        expect(repeatOptions(null, TUE).find(o => o.label === "每月")!.value).toContain("BYMONTHDAY=13");
    });

    it("weekday preset does not depend on anchor date (already Mon–Fri)", () => {
        expect(repeatOptions(null, TUE).find(o => o.label === "工作日")!.value).toBe(
            repeatOptions(null, THU).find(o => o.label === "工作日")!.value,
        );
    });

    it("**written value must parse back via parseRule** (otherwise saved rule is dead)", () => {
        for (const o of repeatOptions(null, TUE)) {
            if (o.value === null) {
                continue;
            }
            const parsed = parseRule(o.value);
            expect(parsed, `${o.label} written value cannot be parsed back: ${o.value}`).not.toBe(null);
        }
    });

    it("clear returns null (caller deletes attribute), consistent with date picker", () => {
        expect(repeatOptions("FREQ=DAILY", TUE).find(o => o.label === "清除")!.value).toBe(null);
    });

    it("with no repeat, Clear is disabled", () => {
        expect(repeatOptions(null, TUE).find(o => o.label === "清除")!.disabled).toBe(true);
        expect(repeatOptions("FREQ=DAILY", TUE).find(o => o.label === "清除")!.disabled).toBe(false);
    });

    it("active current rule is indicated (even if not one of the presets)", () => {
        expect(repeatOptions("FREQ=DAILY", TUE).filter(o => o.current).map(o => o.label)).toEqual(["每天"]);
    });

    it("recognizes current rule even with different attribute order", () => {
        // stored value may have BYDAY first — literal string comparison would fail, looking like "weekly set but not selected"
        expect(repeatOptions("FREQ=WEEKLY;BYDAY=TU;INTERVAL=1", TUE).filter(o => o.current).map(o => o.label))
            .toEqual(["每周"]);
    });
});

describe("list picker", () => {
    it("options = existing lists + Inbox, existing in original order", () => {
        expect(listOptions(null, ["Life", "Personal"]).map(o => o.label)).toEqual(["Life", "Personal", "收件箱"]);
    });

    it("current list is marked", () => {
        expect(listOptions("Personal", ["Life", "Personal"]).filter(o => o.current).map(o => o.label)).toEqual(["Personal"]);
    });

    it("with no lists, Inbox is still selectable (clears current list)", () => {
        const o = listOptions("Life", []);
        expect(o.map(x => x.label)).toEqual(["收件箱"]);
        expect(o[0].value).toBe(null);
    });

    it("list names with spaces or dots are fine (no \"valid name\" assumptions)", () => {
        expect(listOptions(null, ["a b", "c.d"]).map(o => o.label)).toEqual(["a b", "c.d", "收件箱"]);
    });
});
