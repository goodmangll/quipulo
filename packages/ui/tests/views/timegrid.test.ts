import type { ViewTask } from "../../src/views/model";
import { describe, expect, it } from "vitest";
import { moveTaskToDay, resizeTaskOnDay } from "../../src/views/calendar";
import { taskDays as taskDaysOf } from "../../src/views/model";
import {
    allDayTasksOf, hourLabel, minutesOf, rangeForView, shiftView, taskRangeOnDay, timedTasksOf,
    viewLabel, weekDays, weekLabel,
} from "../../src/views/timegrid";

function task(over: Partial<ViewTask> = {}): ViewTask {
    return {
        id: "T", title: "t", due: "20261010", start: null, day: "20261010",
        priority: "none", list: "", repeat: null, hasReminder: false,
        path: "/t", done: null, pinned: false,
        overdue: false, isToday: false, tags: [],
        ...over,
    };
}

describe("time parsing", () => {
    it("yyyyMMddHHmm → minutes of day", () => {
        expect(minutesOf("202610100930")).toBe(9 * 60 + 30);
        expect(minutesOf("202610100000")).toBe(0);
        expect(minutesOf("202610102359")).toBe(23 * 60 + 59);
    });
    it("all-day (8 digits) has no time", () => {
        expect(minutesOf("20261010")).toBeNull();
        expect(minutesOf(null)).toBeNull();
    });
});

describe("split by day into timed / all-day", () => {
    const tasks = [
        task({ id: "A", day: "20261010", due: "202610101400" }),
        task({ id: "B", day: "20261010", due: "202610100900" }),
        task({ id: "C", day: "20261010", due: "20261010" }), // all-day
        task({ id: "D", day: "20261011", due: "202610110800" }), // another day
    ];
    it("timed tasks only for that day, sorted ascending by time", () => {
        expect(timedTasksOf(tasks, "20261010").map(t => t.id)).toEqual(["B", "A"]);
    });
    it("all-day tasks only for that day with no time", () => {
        expect(allDayTasksOf(tasks, "20261010").map(t => t.id)).toEqual(["C"]);
    });
    it("includes multi-day timed tasks across every day of their span", () => {
        const span = task({ id: "S", start: "202610091000", due: "202610111200", day: "20261011" });
        expect(timedTasksOf([span], "20261009").map(t => t.id)).toEqual(["S"]);
        expect(timedTasksOf([span], "20261010").map(t => t.id)).toEqual(["S"]);
        expect(timedTasksOf([span], "20261011").map(t => t.id)).toEqual(["S"]);
        expect(timedTasksOf([span], "20261012")).toEqual([]);
    });
    it("includes multi-day all-day tasks across the span", () => {
        const span = task({ id: "A", start: "20261009", due: "20261010", day: "20261010" });
        expect(allDayTasksOf([span], "20261009").map(t => t.id)).toEqual(["A"]);
        expect(allDayTasksOf([span], "20261010").map(t => t.id)).toEqual(["A"]);
        expect(allDayTasksOf([span], "20261011")).toEqual([]);
    });
    it("both exclude other days", () => {
        expect(timedTasksOf(tasks, "20261011").map(t => t.id)).toEqual(["D"]);
        expect(allDayTasksOf(tasks, "20261011")).toEqual([]);
    });
});

describe("week grid", () => {
    // 2026-10-10 is Saturday
    it("Monday start: 10-05 ~ 10-11", () => {
        expect(weekDays("20261010", 1)).toEqual([
            "20261005", "20261006", "20261007", "20261008", "20261009", "20261010", "20261011",
        ]);
    });
    it("Sunday start: 10-04 ~ 10-10", () => {
        expect(weekDays("20261010", 0)).toEqual([
            "20261004", "20261005", "20261006", "20261007", "20261008", "20261009", "20261010",
        ]);
    });
    it("cross-month works too (anchor at month start)", () => {
        expect(weekDays("20261001", 1)[0]).toBe("20260928");
    });
});

describe("week title", () => {
    it("same month: year month d1 – d2", () => {
        expect(weekLabel(weekDays("20261010", 1), "en_US")).toBe("Oct 5 – 11, 2026");
    });
    it("cross-month: includes months on both ends", () => {
        expect(weekLabel(weekDays("20261001", 1), "en_US")).toBe("Sep 28 – Oct 4, 2026");
    });
});

describe("view range / paging / title", () => {
    it("view range: week = whole week, day = single day", () => {
        expect(rangeForView("week", "20261010", 1)).toEqual({ from: "20261005", to: "20261012" });
        expect(rangeForView("day", "20261010", 1)).toEqual({ from: "20261010", to: "20261011" });
        expect(rangeForView("month", "20261010", 1)).toEqual({ from: "20260928", to: "20261109" });
        expect(rangeForView("month", "20261010", 0)).toEqual({ from: "20260927", to: "20261108" });
    });
    it("paging: week ±7 days, day ±1 day", () => {
        expect(shiftView("week", "20261010", 1)).toBe("20261017");
        expect(shiftView("day", "20261010", 1)).toBe("20261011");
        expect(shiftView("day", "20261010", -1)).toBe("20261009");
    });
    it("title: shape for each of three views", () => {
        expect(viewLabel("month", "20261010", 1, "en_US")).toBe("October 2026");
        expect(viewLabel("week", "20261010", 1, "en_US")).toBe("Oct 5 – 11, 2026");
        expect(viewLabel("day", "20261010", 1, "en_US")).toBe("Saturday, October 10, 2026");
    });
});

describe("timeline ticks", () => {
    it("★ 0:00 also needs a label (on device the 00:00 row was blank, like a missing tick)", () => {
        expect(hourLabel(0)).toBe("00:00");
    });
    it("1–23 padded to two digits", () => {
        expect(hourLabel(1)).toBe("01:00");
        expect(hourLabel(9)).toBe("09:00");
        expect(hourLabel(23)).toBe("23:00");
    });
    it("all 24 hours present without duplicates", () => {
        const all = Array.from({ length: 24 }, (_, h) => hourLabel(h));
        expect(new Set(all).size).toBe(24);
        expect(all.every(s => /^\d{2}:00$/.test(s))).toBe(true);
    });
});

describe("cross-day timed segment ranges", () => {
    const span = task({ id: "S", start: "202610091000", due: "202610111200", day: "20261011" });
    it("start day runs from start time to midnight; middle day full; end day midnight to due time", () => {
        expect(taskRangeOnDay(span, "20261009")).toEqual({ start: 10 * 60, end: 24 * 60 });
        expect(taskRangeOnDay(span, "20261010")).toEqual({ start: 0, end: 24 * 60 });
        expect(taskRangeOnDay(span, "20261011")).toEqual({ start: 0, end: 12 * 60 });
    });
    it("single-day task keeps the original duration and fallback", () => {
        const single = task({ start: "202610101000", due: "202610101130", day: "20261010" });
        expect(taskRangeOnDay(single, "20261010")).toEqual({ start: 600, end: 690 });
        const dueOnly = task({ due: "202610101430", day: "20261010" });
        expect(taskRangeOnDay(dueOnly, "20261010")).toEqual({ start: 870, end: 900 });
    });
});

describe("taskDays helper", () => {
    it("returns due day only when start is absent or date-only task is not a due task", () => {
        expect(taskDaysOf(task({ day: "20261010" }))).toEqual(["20261010"]);
        expect(taskDaysOf(task({ day: "20261010", start: "20261008" }))).toEqual(["20261008", "20261009", "20261010"]);
        expect(taskDaysOf(task({ day: null, start: "20261008" }))).toEqual([]);
    });
});

describe("cross-day drag and resize preserve span", () => {
    const span = task({ id: "S", start: "202610091000", due: "202610111200", day: "20261011" });
    it("day drop shifts both ends and keeps start/due times", () => {
        expect(moveTaskToDay(span, "20261015", null)).toEqual({ start: "202610131000", due: "202610151200" });
    });
    it("time drop starts on target day and keeps multi-day due date/time", () => {
        expect(moveTaskToDay(span, "20261015", 600)).toEqual({ start: "202610151000", due: "202610171200" });
    });
    it("resize only on due day, keeps original start; other days return null", () => {
        expect(resizeTaskOnDay(span, "20261010", 0, 600)).toBeNull();
        expect(resizeTaskOnDay(span, "20261011", 0, 900)).toEqual({ start: "202610091000", due: "202610111500" });
    });
});
