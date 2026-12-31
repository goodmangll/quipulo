import { ATTR } from "@quipulo/core/model/attrs";
import { describe, expect, it } from "vitest";
import {
    axisScale, axisTicks, barLayout, createdTrendSql, doneTrendSql, fillSeries, listDistSql,
    priorityDistSql, recentDays, seriesSummary,
} from "../../src/views/stats";

const TODAY = "20260925";

describe("last N days (including today, earliest to latest)", () => {
    it("14 days, last is today", () => {
        const days = recentDays(TODAY, 14);
        expect(days).toHaveLength(14);
        expect(days[13]).toBe(TODAY);
    });
    it("first is 13 days ago", () => {
        expect(recentDays(TODAY, 14)[0]).toBe("20260912");
    });
    it("cross-month", () => {
        expect(recentDays("20261002", 3)).toEqual(["20260930", "20261001", "20261002"]);
    });
    it("cross-year", () => {
        expect(recentDays("20270102", 3)).toEqual(["20261231", "20270101", "20270102"]);
    });
});

describe("zero fill: missing days must be filled (chart must not break on days without data)", () => {
    it("days with data use real values, others filled with 0", () => {
        const rows = [{ d: "20260924", c: 3 }, { d: "20260925", c: 1 }];
        const s = fillSeries(rows, recentDays(TODAY, 3));
        expect(s).toEqual([
            { day: "20260923", value: 0 },
            { day: "20260924", value: 3 },
            { day: "20260925", value: 1 },
        ]);
    });
    it("no data at all → all 0, length still correct", () => {
        const s = fillSeries([], recentDays(TODAY, 5));
        expect(s).toHaveLength(5);
        expect(s.every(x => x.value === 0)).toBe(true);
    });
    it("extra rows ignored (not on date axis)", () => {
        const s = fillSeries([{ d: "20200101", c: 99 }, { d: TODAY, c: 2 }], recentDays(TODAY, 2));
        expect(s.reduce((n, x) => n + x.value, 0)).toBe(2);
    });
    it("date value may be 8 digits with time → match first 8", () => {
        const s = fillSeries([{ d: "202609251430", c: 4 }], [TODAY]);
        expect(s[0].value).toBe(4);
    });
});

describe("bar chart geometry (pure SVG, no chart library)", () => {
    it("all 0 does not divide by 0", () => {
        const bars = barLayout([0, 0, 0], 100, 50);
        expect(bars).toHaveLength(3);
        expect(bars.every(b => Number.isFinite(b.h))).toBe(true);
        expect(bars.every(b => b.h === 0)).toBe(true);
    });
    it("max value reaches full height", () => {
        const bars = barLayout([1, 5, 2], 100, 50);
        expect(bars[1].h).toBe(50);
    });
    it("proportional", () => {
        const bars = barLayout([5, 10], 100, 50);
        expect(bars[0].h).toBe(25);
        expect(bars[1].h).toBe(50);
    });
    it("widths split evenly without overlap", () => {
        const bars = barLayout([1, 1, 1, 1], 100, 50);
        expect(bars[0].x).toBe(0);
        expect(bars[1].x).toBe(25);
        expect(bars[3].x + bars[3].w).toBe(100);
    });
    it("empty input → empty array", () => {
        expect(barLayout([], 100, 50)).toEqual([]);
    });
});

describe("distribution SQL", () => {
    it("distribution by list: empty list goes to Inbox (same name as board columns and drawer)", () => {
        const s = listDistSql();
        expect(s).toContain(ATTR.list);
        expect(s).toContain("coalesce");
        expect(s).toContain("收件箱");
    });
    it("distribution by priority", () => {
        const s = priorityDistSql();
        expect(s).toContain(ATTR.pri);
        expect(s).toContain("coalesce");
    });
    it("all inherit base predicate (task = marked document)", () => {
        for (const sql of [listDistSql(), priorityDistSql()]) {
            expect(sql).toContain("b.type='d'");
            expect(sql).toContain(ATTR.task);
        }
    });
    it("completion trend: group by custom-quipulo-done date", () => {
        const s = doneTrendSql("20260912", "20260926");
        expect(s).toContain(ATTR.done);
        expect(s).toContain("substr");
        expect(s).toContain("group by");
    });

    /**
     * ★ Caught on device: created 13 tasks via one-line create, stats page still said
     *  'no tasks created in these 14 days' — the two trend SQLs checked `type='i' and subtype='t'`
     *  (**list items**), while this plugin's tasks are **documents** (`type='d'`). All 13 tasks on device
     *  were `type='d'`, so the two charts **could never draw a bar**.
     *
     *  Root cause: those two SQLs were written when 'task = list item'; after model changed to 'task = document'
     *  queries in `query.ts` were updated, these two missed; and assertions then only checked SQL
     *  **contains** `ATTR.done` / `substr` / `group by` — they asserted the wrong SQL and wouldn't fail.
     */
    it("★ trend must filter by task = document (not just list items, otherwise always empty)", () => {
        for (const sql of [createdTrendSql("20260912", "20260926"), doneTrendSql("20260912", "20260926")]) {
            expect(sql, "trend SQL must filter type='d'").toContain("type='d'");
            expect(sql, "trend SQL must carry the task marker (otherwise plain documents get counted too)").toContain(ATTR.task);
            expect(sql, "must no longer use the list-item criterion").not.toContain("subtype='t'");
        }
    });

    it("★ trend and open tasks use same task criteria (one definition, not two)", () => {
        const s = createdTrendSql("20260912", "20260926");
        // task marker + type must match openTasksWhere
        expect(s).toContain(`a.name='${ATTR.task}'`);
        expect(s).toContain("a.value='1'");
    });
});

describe("ST chart readability · y-axis", () => {
    it("★ gives nice upper bound and ticks (currently only relative bar heights, can't tell 1 from 40)", () => {
        expect(axisScale([1, 3, 7]).max).toBe(8);
        expect(axisScale([1, 3, 7]).ticks).toEqual([0, 2, 4, 6, 8]);
    });

    it("upper bound is integer multiple of tick (otherwise top gridline misaligns)", () => {
        for (const values of [[23], [12], [1], [100], [5, 5, 5], [9, 2]]) {
            const s = axisScale(values);
            expect(s.max % s.ticks[s.ticks.length - 1]).toBe(0);
        }
    });

    it("★ counts never show fractional ticks (0.25 / 2.5 unreadable)", () => {
        for (const values of [[1], [2], [3], [4], [6], [11], [13], [97]]) {
            for (const t of axisScale(values).ticks) {
                expect(Number.isInteger(t), `ticks for [${values.join(",")}] include a fraction: ${t}`).toBe(true);
            }
        }
    });

    it("all 0 → only one 0 tick (no pile of empty bars)", () => {
        expect(axisScale([0, 0, 0]).max).toBe(0);
        expect(axisScale([0, 0, 0]).ticks).toEqual([0]);
    });

    it("empty array does not throw", () => {
        expect(axisScale([]).max).toBe(0);
    });

    it("upper bound at least max value (bars can't exceed canvas)", () => {
        for (const values of [[1, 3, 7], [23], [100], [37, 2]]) {
            expect(axisScale(values).max).toBeGreaterThanOrEqual(Math.max(...values));
        }
    });
});

describe("ST chart readability · x-axis", () => {
    it("★ gives several evenly spaced date ticks, not just first and last day", () => {
        const days = recentDays("20261011", 14);
        const ticks = axisTicks(days);
        expect(ticks.length).toBeGreaterThanOrEqual(4);
        expect(ticks[0].day).toBe(days[0]);
        expect(ticks[ticks.length - 1].day).toBe("20261011");
        // tick positions increase evenly with days
        const xs = ticks.map(t => t.i);
        expect(xs).toEqual([...xs].sort((a, b) => a - b));
    });

    it("tick label is M-D", () => {
        expect(axisTicks(recentDays("20261011", 14))[0].label).toMatch(/^\d{2}-\d{2}$/);
    });

    it("with few days no duplicates (out-of-range coordinates must not appear)", () => {
        const ticks = axisTicks(recentDays("20261011", 2));
        expect(ticks.length).toBe(2);
        for (const t of ticks) {
            expect(t.i).toBeLessThan(2);
        }
    });

    it("empty date axis does not throw", () => {
        expect(axisTicks([])).toEqual([]);
    });
});

describe("ST chart readability · summary", () => {
    it("★ total / peak / busiest day (total alone doesn't show which day was busy)", () => {
        const s = seriesSummary([
            { day: "20261009", value: 0 },
            { day: "20261010", value: 3 },
            { day: "20261011", value: 5 },
        ]);
        expect(s).toEqual({ total: 8, peak: 5, peakDay: "20261011", allZero: false });
    });

    it("all 0 makes allZero = true, peak day null", () => {
        const s = seriesSummary([{ day: "20261011", value: 0 }]);
        expect(s).toEqual({ total: 0, peak: 0, peakDay: null, allZero: true });
    });

    it("empty array does not throw", () => {
        expect(seriesSummary([])).toEqual({ total: 0, peak: 0, peakDay: null, allZero: true });
    });

    it("on peak tie take earliest day (predictable)", () => {
        const s = seriesSummary([
            { day: "20261009", value: 5 },
            { day: "20261011", value: 5 },
        ]);
        expect(s.peakDay).toBe("20261009");
    });
});
