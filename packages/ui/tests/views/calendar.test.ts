import type { ViewTask } from "../../src/views/model";
import { describe, expect, it } from "vitest";
import {
    gridRange, isInMonth, monthGrid, monthLabel, monthTaskCount,
    overdueTasks, shiftMonth, weekdayHeaders,
} from "../../src/views/calendar";

function task(over: Partial<ViewTask> = {}): ViewTask {
    return {
        id: "T", title: "t", due: "20261010", start: null, day: "20261010",
        priority: "none", list: "", repeat: null, hasReminder: false,
        path: "/t", done: null, pinned: false,
        overdue: false, isToday: false, tags: [],
        ...over,
    };
}

describe("month grid", () => {
    it("fixed 6 rows × 7 columns (height doesn't jump)", () => {
        const g = monthGrid("20260901");
        expect(g).toHaveLength(6);
        for (const row of g) {
            expect(row).toHaveLength(7);
        }
    });
    it("week starts Monday (local convention); header too", () => {
        expect(weekdayHeaders(1, "en_US")[0]).toBe("Mon");
        expect(weekdayHeaders(1, "en_US")[6]).toBe("Sun");
    });
    it("2026-09: the 1st is Tuesday, so first cell is 8/31 and outside month", () => {
        const g = monthGrid("20260901");
        expect(g[0][0].day).toBe("20260831");
        expect(g[0][0].inMonth).toBe(false);
        expect(g[0][1].day).toBe("20260901");
        expect(g[0][1].inMonth).toBe(true);
    });
    it("last day of month is 9/30; after it is October and outside month", () => {
        const g = monthGrid("20260901");
        const flat = g.flat();
        expect(flat.find(c => c.day === "20260930")!.inMonth).toBe(true);
        expect(flat.find(c => c.day === "20261001")!.inMonth).toBe(false);
    });
    it("cross-year: first cell of 2026-01 is in previous year", () => {
        const g = monthGrid("20260115");
        expect(g[0][0].day.startsWith("2025")).toBe(true);
    });
    it("leap year February has 29 days", () => {
        const flat = monthGrid("20240201").flat();
        expect(flat.find(c => c.day === "20240229")!.inMonth).toBe(true);
        expect(flat.find(c => c.day === "20240301")!.inMonth).toBe(false);
    });
    it("non-leap February has no 29th", () => {
        const flat = monthGrid("20260201").flat();
        expect(flat.some(c => c.day === "20260229")).toBe(false);
    });
    it("cell dates contiguous with no gaps", () => {
        const flat = monthGrid("20260901").flat();
        for (let i = 1; i < flat.length; i++) {
            const prev = flat[i - 1].day;
            const cur = flat[i].day;
            const d = new Date(Number(prev.slice(0, 4)), Number(prev.slice(4, 6)) - 1, Number(prev.slice(6, 8)) + 1);
            const p = (n: number) => String(n).padStart(2, "0");
            expect(cur).toBe(`${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`);
        }
    });
});

describe("month navigation", () => {
    it("one month forward", () => {
        expect(shiftMonth("20260915", 1)).toBe("20261015");
    });
    it("one month back", () => {
        expect(shiftMonth("20260915", -1)).toBe("20260815");
    });
    it("back across year boundary", () => {
        expect(shiftMonth("20260115", -1)).toBe("20251215");
    });
    it("forward across year boundary", () => {
        expect(shiftMonth("20261215", 1)).toBe("20270115");
    });
    it("31st to a 30-day month → clamps to last day of month, no overflow to next month", () => {
        expect(shiftMonth("20260131", 1)).toBe("20260228");
        expect(shiftMonth("20260331", 1)).toBe("20260430");
    });
});

describe("month title", () => {
    it("localized year-month", () => {
        expect(monthLabel("20260915", "en_US")).toBe("September 2026");
        expect(monthLabel("20260915", "zh_CN")).toBe("2026 年 9 月");
    });
});

describe("grid range (for fetching; start inclusive, end exclusive)", () => {
    it("from first grid cell to last cell +1 day", () => {
        // 2026-10 grid: starts 9/28, last cell 11/8, end = 11/9
        const r = gridRange(monthGrid("20261015"));
        expect(r.from).toBe("20260928");
        expect(r.to).toBe("20261109");
    });
    it("cross-year: 2026-01 grid ends 2026-02-08 +1 day", () => {
        const r = gridRange(monthGrid("20260101"));
        expect(r.from).toBe("20251229");
        expect(r.to).toBe("20260209");
    });
});

describe("belongs to anchor month", () => {
    it("same month is true", () => {
        expect(isInMonth("20261001", "20261031")).toBe(true);
    });
    it("cross-year boundary is false (2026-01-01 not in 2025-12)", () => {
        expect(isInMonth("20260101", "20251215")).toBe(false);
        expect(isInMonth("20251231", "20260115")).toBe(false);
    });
});

describe("current month task count", () => {
    it("counts only anchor month, padding cells from prev/next month excluded", () => {
        const tasks = [
            task({ due: "20260930", day: "20260930" }), // padding cell (end of prev month), not counted
            task({ due: "20261001", day: "20261001" }),
            task({ due: "20261010", day: "20261010" }),
            task({ due: "20261011", day: "20261011" }),
            task({ due: "20261101", day: "20261101" }), // padding cell (start of next month), not counted
            task({ due: null, day: null }), // no date, not counted
        ];
        expect(monthTaskCount(tasks, "20261010")).toBe(3);
    });
});

describe("overdue tasks", () => {
    it("keeps only overdue, ascending by due date (earlier first)", () => {
        const tasks = [
            task({ id: "late", due: "20261008", day: "20261008", overdue: true }),
            task({ id: "today", due: "20261010", day: "20261010", overdue: false }),
            task({ id: "earlier", due: "20260901", day: "20260901", overdue: true }),
        ];
        expect(overdueTasks(tasks).map(t => t.id)).toEqual(["earlier", "late"]);
    });
});
