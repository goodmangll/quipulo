import { describe, expect, it } from "vitest";
import { lunarDayName, lunarOf } from "../../src/views/lunar";

describe("lunar day names", () => {
    it("day 1 / day 10 / day 20 / day 21 / day 30", () => {
        expect(lunarDayName(1)).toBe("初一");
        expect(lunarDayName(10)).toBe("初十");
        expect(lunarDayName(20)).toBe("二十");
        expect(lunarDayName(21)).toBe("廿一");
        expect(lunarDayName(30)).toBe("三十");
    });
    it("outside 1..30 returns empty", () => {
        expect(lunarDayName(0)).toBe("");
        expect(lunarDayName(31)).toBe("");
    });
});

describe("lunar conversion (anchors from authoritative dates)", () => {
    it("2026-02-17 = Bingwu year, day 1 of first lunar month (Spring Festival)", () => {
        const l = lunarOf("20260217");
        expect(l?.month).toBe("正月");
        expect(l?.day).toBe(1);
        expect(l?.yearName).toBe("丙午");
    });
    it("day 1 shows month name, others show day name", () => {
        expect(lunarOf("20260217")?.label).toBe("正月");
        expect(lunarOf("20260218")?.label).toBe("初二");
    });
    it("2026-10-10 = day 1 of month 9; next day = day 2", () => {
        expect(lunarOf("20261010")?.label).toBe("九月");
        expect(lunarOf("20261011")?.label).toBe("初二");
    });
    it("leap month: 2025-07-25 = day 1 of leap month 6", () => {
        const l = lunarOf("20250725");
        expect(l?.month).toBe("闰六月");
        expect(l?.label).toBe("闰六月");
    });
});

describe("robustness", () => {
    it("invalid input returns null, no throw", () => {
        expect(lunarOf("abc")).toBeNull();
        expect(lunarOf("")).toBeNull();
        expect(lunarOf("20261340")).toBeNull();
    });
});
