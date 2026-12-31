import { describe, expect, it } from "vitest";
import {
    addDays, addDaysStr, isAllDay, moveDueTo, nextWeekSameDay, parseDate, reshape, toDateStr, toDateTimeStr,
} from "../../src/model/date";

describe("serialization", () => {
    it("Date -> yyyyMMdd (8 digits)", () => {
        expect(toDateStr(new Date(2026, 8, 25, 14, 30))).toBe("20260925");
    });
    it("Date -> yyyyMMddHHmm (12 digits)", () => {
        expect(toDateTimeStr(new Date(2026, 8, 25, 14, 30))).toBe("202609251430");
    });
    it("zero-padding", () => {
        expect(toDateStr(new Date(2026, 0, 5))).toBe("20260105");
        expect(toDateTimeStr(new Date(2026, 0, 5, 9, 7))).toBe("202601050907");
    });
});

describe("parsing", () => {
    it("'20260925' -> local 00:00 that day", () => {
        expect(parseDate("20260925")).toEqual(new Date(2026, 8, 25, 0, 0));
    });
    it("'202609251430' -> local 14:30 that day", () => {
        expect(parseDate("202609251430")).toEqual(new Date(2026, 8, 25, 14, 30));
    });
});

describe("all-day detection", () => {
    it("8 digits = all-day", () => expect(isAllDay("20260925")).toBe(true));
    it("12 digits = timed", () => expect(isAllDay("202609251430")).toBe(false));
});

describe("relative dates", () => {
    it("add days (across months)", () => {
        expect(toDateStr(addDays(new Date(2026, 8, 30), 3))).toBe("20261003");
    });
    it("add days (across years)", () => {
        expect(toDateStr(addDays(new Date(2026, 11, 31), 1))).toBe("20270101");
    });
    it("same day next week", () => {
        expect(toDateStr(nextWeekSameDay(new Date(2026, 8, 25, 14, 30)))).toBe("20261002");
    });
    it("preserves shape: all-day in all-day out, timed in timed out", () => {
        expect(reshape("20260925", new Date(2026, 9, 1, 9, 0))).toBe("20261001");
        expect(reshape("202609251430", new Date(2026, 9, 1, 9, 0))).toBe("202610010900");
    });
});

describe("invalid input", () => {
    it("empty / short / non-digit -> null, does not throw", () => {
        expect(parseDate("")).toBeNull();
        expect(parseDate("2026")).toBeNull();
        expect(parseDate("abcd")).toBeNull();
        expect(parseDate("20261332")).toBeNull(); // month 13, day 32
        expect(parseDate("20260925143099")).toBeNull(); // too long
    });
});

describe("moveDueTo: move date while **preserving time** (the detail page's four date options rely on it)", () => {
    const target = new Date(2026, 9, 13); // 2026-10-13 00:00

    it("timed values keep the same time — 18:00 moved to the 13th stays 18:00", () => {
        expect(moveDueTo("202610121800", target)).toBe("202610131800");
        expect(moveDueTo("202610120930", target)).toBe("202610130930");
    });

    it("all-day tasks stay all-day (8 digits), never inventing a time", () => {
        expect(moveDueTo("20261012", target)).toBe("20261013");
    });

    it("**no original date -> all-day**; must not fill 21:30 from \"now\"", () => {
        expect(moveDueTo(null, target)).toBe("20261013");
        expect(moveDueTo("", target)).toBe("20261013");
        expect(moveDueTo(undefined, target)).toBe("20261013");
    });

    it("difference from reshape as a guardrail: reshape wipes time to 00:00", () => {
        // This is not "right vs wrong" — they are two different semantics. If anyone swaps moveDueTo for reshape, this goes red.
        expect(reshape("202610121800", target)).toBe("202610130000");
        expect(moveDueTo("202610121800", target)).toBe("202610131800");
    });
});

// * Added (pure function added with validation): components need "tomorrow", but render must not call new Date()
describe("addDaysStr: add/subtract days on date strings (pure, no clock reads)", () => {
    it("handles month, year, and leap-year boundaries", () => {
        expect(addDaysStr("20261031", 1)).toBe("20261101");
        expect(addDaysStr("20261231", 1)).toBe("20270101");
        expect(addDaysStr("20260301", -1)).toBe("20260228");
        expect(addDaysStr("20240229", 1)).toBe("20240301");
    });

    it("adding 0 days returns itself; negative goes backward", () => {
        expect(addDaysStr("20261012", 0)).toBe("20261012");
        expect(addDaysStr("20261012", -12)).toBe("20260930");
    });

    it("invalid date strings are returned unchanged — no throw, no guessing", () => {
        expect(addDaysStr("", 1)).toBe("");
        expect(addDaysStr("2026", 1)).toBe("2026");
        expect(addDaysStr("20261345", 1)).toBe("20261345");
    });
});
