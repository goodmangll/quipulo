import { describe, expect, it } from "vitest";
import { isWeekend, parseHolidayData } from "../../src/views/holiday";

// shape of timor.tech /api/holiday/year/<year> (excerpt)
const RAW = {
    code: 0,
    holiday: {
        "01-01": { holiday: true, name: "New Year's Day", date: "2026-01-01" },
        "01-04": { holiday: false, name: "New Year's Day", date: "2026-01-04" }, // adjusted workday
        "02-17": { holiday: true, name: "Spring Festival", date: "2026-02-17" },
        "10-01": { holiday: true, name: "National Day", date: "2026-10-01" },
    },
};

describe("parse holiday data", () => {
    it("MM-DD → yyyyMMdd, holiday/workday distinguished correctly", () => {
        const m = parseHolidayData(2026, RAW);
        expect(m["20260101"]).toEqual({ name: "New Year's Day", kind: "off" });
        expect(m["20260104"]).toEqual({ name: "New Year's Day", kind: "work" });
        expect(m["20261001"]).toEqual({ name: "National Day", kind: "off" });
    });
    it("bad data does not throw, returns empty map", () => {
        expect(parseHolidayData(2026, null)).toEqual({});
        expect(parseHolidayData(2026, { holiday: "x" })).toEqual({});
    });
});

describe("weekend detection", () => {
    it("Saturday and Sunday are weekend", () => {
        expect(isWeekend("20261010")).toBe(true); // Saturday
        expect(isWeekend("20261011")).toBe(true); // Sunday
        expect(isWeekend("20261009")).toBe(false); // Friday
    });
    it("invalid input is false", () => {
        expect(isWeekend("abc")).toBe(false);
    });
});
