import { describe, expect, it } from "vitest";
import { isoFromInternal, parseDateOnlyInput, parseIsoInput } from "../../src/agent/dates";

describe("Agent date boundary", () => {
    it("formats compact internal dates as ISO-shaped local time", () => {
        expect(isoFromInternal("20260925")).toBe("2026-09-25");
        expect(isoFromInternal("202609251430")).toBe("2026-09-25T14:30");
        expect(isoFromInternal("20260230")).toBeNull();
        expect(isoFromInternal("")).toBeNull();
        expect(isoFromInternal(undefined)).toBeNull();
    });

    it("parses ISO-shaped local dates and times into compact internal strings", () => {
        expect(parseIsoInput("2026-09-25", "due")).toBe("20260925");
        expect(parseIsoInput("2026-09-25T14:30", "due")).toBe("202609251430");
        expect(parseIsoInput(" 2026-09-25T00:00 ", "start")).toBe("202609250000");
    });

    it("rejects timezone suffixes, loose formats, and impossible dates", () => {
        for (const value of ["2026-09-25T14:30:00", "2026-09-25T14:30Z", "2026-09-25 14:30", "2026-02-30", "2026-13-01", "2026-09-25T25:00", ""]) {
            expect(() => parseIsoInput(value, "due"), value).toThrow(/invalid_input/);
        }
        expect(() => parseIsoInput(42, "due")).toThrow(/invalid_input/);
    });

    it("accepts only date-only input for date range filters", () => {
        expect(parseDateOnlyInput("2026-09-25", "dueFrom")).toBe("20260925");
        expect(() => parseDateOnlyInput("2026-09-25T14:30", "dueFrom")).toThrow(/invalid_input/);
        expect(() => parseDateOnlyInput("2026-02-30", "dueFrom")).toThrow(/invalid_input/);
    });
});
