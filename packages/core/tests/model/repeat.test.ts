import { describe, expect, it } from "vitest";
import {
    formatRule, fromPreset, nextOccurrence, parseRule, PRESETS,
} from "../../src/model/repeat";

const D = (y: number, m: number, d: number) => new Date(y, m - 1, d);

describe("preset -> RRULE", () => {
    it("daily", () => expect(fromPreset("daily", D(2026, 9, 25))).toBe("FREQ=DAILY"));
    it("weekly (Friday)", () =>
        expect(fromPreset("weekly", D(2026, 9, 25))).toBe("FREQ=WEEKLY;BYDAY=FR"));
    it("monthly (25th)", () =>
        expect(fromPreset("monthly", D(2026, 9, 25))).toBe("FREQ=MONTHLY;BYMONTHDAY=25"));
    it("yearly (September 25)", () =>
        expect(fromPreset("yearly", D(2026, 9, 25))).toBe("FREQ=YEARLY;BYMONTH=9;BYMONTHDAY=25"));
    it("weekdays", () =>
        expect(fromPreset("workday", D(2026, 9, 25))).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"));
    it("weekends", () =>
        expect(fromPreset("weekend", D(2026, 9, 25))).toBe("FREQ=WEEKLY;BYDAY=SA,SU"));
    it("biweekly", () =>
        expect(fromPreset("biweekly", D(2026, 9, 25))).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR"));
    it("last day of month", () =>
        expect(fromPreset("monthEnd", D(2026, 9, 25))).toBe("FREQ=MONTHLY;BYMONTHDAY=-1"));
    it("preset list has 8 entries", () => expect(PRESETS).toHaveLength(8));
});

describe("next date", () => {
    const at = (rule: string, from: Date, anchor: Date) => {
        const r = parseRule(rule);
        expect(r).not.toBeNull();
        const d = nextOccurrence(r!, from, anchor);
        return d ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` : null;
    };
    it("daily: from+1", () => expect(at("FREQ=DAILY", D(2026, 9, 25), D(2026, 9, 25))).toBe("2026-9-26"));
    it("every Friday: from Thursday to next Friday", () =>
        expect(at("FREQ=WEEKLY;BYDAY=FR", D(2026, 9, 24), D(2026, 9, 25))).toBe("2026-9-25"));
    it("every Friday: from Friday to next Friday", () =>
        expect(at("FREQ=WEEKLY;BYDAY=FR", D(2026, 9, 25), D(2026, 9, 25))).toBe("2026-10-2"));
    it("25th of month: crosses month boundary", () =>
        expect(at("FREQ=MONTHLY;BYMONTHDAY=25", D(2026, 9, 25), D(2026, 9, 25))).toBe("2026-10-25"));
    it("yearly 9/25: crosses year boundary", () =>
        expect(at("FREQ=YEARLY;BYMONTH=9;BYMONTHDAY=25", D(2026, 9, 25), D(2026, 9, 25))).toBe("2027-9-25"));
    it("weekdays: Friday -> next Monday", () =>
        expect(at("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", D(2026, 9, 25), D(2026, 9, 25))).toBe("2026-9-28"));
    it("biweekly: 10/9 not 10/2", () =>
        expect(at("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR", D(2026, 9, 25), D(2026, 9, 25))).toBe("2026-10-9"));
    it("last day of month: 9/30", () =>
        expect(at("FREQ=MONTHLY;BYMONTHDAY=-1", D(2026, 9, 25), D(2026, 9, 25))).toBe("2026-9-30"));
    it("last day of month: February leap-year boundary", () =>
        expect(at("FREQ=MONTHLY;BYMONTHDAY=-1", D(2028, 2, 1), D(2028, 1, 31))).toBe("2028-2-29"));
});

describe("termination conditions", () => {
    it("no occurrences after until", () => {
        const r = parseRule("FREQ=DAILY;UNTIL=20261001")!;
        expect(nextOccurrence(r, D(2026, 10, 1), D(2026, 9, 25))).toBeNull();
        expect(nextOccurrence(r, D(2026, 9, 30), D(2026, 9, 25))).not.toBeNull();
    });
    it("no occurrences after count exhausted", () => {
        const r = parseRule("FREQ=DAILY;COUNT=0")!;
        expect(nextOccurrence(r, D(2026, 9, 25), D(2026, 9, 25))).toBeNull();
        const r2 = parseRule("FREQ=DAILY;COUNT=3")!;
        expect(nextOccurrence(r2, D(2026, 9, 25), D(2026, 9, 25))).not.toBeNull();
    });
});

describe("excluded dates", () => {
    it("dates matching exdate are skipped", () => {
        const r = parseRule("FREQ=DAILY;EXDATE=20260926")!;
        const d = nextOccurrence(r, D(2026, 9, 25), D(2026, 9, 25))!;
        expect(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`).toBe("2026-9-27");
    });
});

describe("invalid input", () => {
    it("empty / no FREQ / unknown FREQ -> null, does not throw", () => {
        expect(parseRule("")).toBeNull();
        expect(parseRule("BYDAY=FR")).toBeNull();
        expect(parseRule("FREQ=HOURLY")).toBeNull();
        expect(parseRule("FREQ=LUNAR")).toBeNull();
        expect(parseRule(undefined as unknown as string)).toBeNull();
    });
});

describe("round-trip consistency", () => {
    it("every preset formats and parses back", () => {
        for (const p of PRESETS) {
            const s = fromPreset(p.id, D(2026, 9, 25));
            expect(formatRule(parseRule(s)!)).toBe(s);
        }
    });
});
