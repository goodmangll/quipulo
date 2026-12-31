import { enI18n } from "@quipulo/i18n";
import { describe, expect, it } from "vitest";
import {
    dueSummary, listSummary, prioritySummary, remindSummary, repeatSummary,
} from "../../src/panel/panelFormat";

const TODAY = "20260925"; // Friday

describe("dueSummary: date summary on pill", () => {
    it("empty → null (component decides pill placeholder)", () => {
        expect(dueSummary(undefined, TODAY)).toBeNull();
        expect(dueSummary("", TODAY)).toBeNull();
    });
    it("relative words for the next three days", () => {
        expect(dueSummary("20260925", TODAY, enI18n)).toBe("Today");
        expect(dueSummary("20260926", TODAY, enI18n)).toBe("Tomorrow");
        expect(dueSummary("20260927", TODAY, enI18n)).toBe("Day after tomorrow");
    });
    it("further out uses absolute date, no leading zeros", () => {
        expect(dueSummary("20261001", TODAY, enI18n)).toBe("Oct 1");
        expect(dueSummary("20260901", TODAY, enI18n)).toBe("Sep 1");
    });
    it("12 digits = has time, appended", () => {
        expect(dueSummary("202609251430", TODAY, enI18n)).toBe("Today 14:30");
        expect(dueSummary("202610010900", TODAY, enI18n)).toBe("Oct 1 09:00");
    });
});

describe("prioritySummary: all four levels have text", () => {
    it("high / medium / low / none", () => {
        expect(prioritySummary("high", enI18n)).toBe("High");
        expect(prioritySummary("medium", enI18n)).toBe("Medium");
        expect(prioritySummary("low", enI18n)).toBe("Low");
        expect(prioritySummary("none", enI18n)).toBe("None");
    });
});

describe("repeatSummary: RRULE back to plain words", () => {
    it("no rule → null", () => {
        expect(repeatSummary(undefined, enI18n)).toBeNull();
        expect(repeatSummary("", enI18n)).toBeNull();
    });
    it("daily / every other day", () => {
        expect(repeatSummary("FREQ=DAILY", enI18n)).toBe("Daily");
        expect(repeatSummary("FREQ=DAILY;INTERVAL=2", enI18n)).toBe("Every 2 days");
    });
    it("weekdays / weekends / weekly / biweekly", () => {
        expect(repeatSummary("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", enI18n)).toBe("Weekdays");
        expect(repeatSummary("FREQ=WEEKLY;BYDAY=SA,SU", enI18n)).toBe("Weekends");
        expect(repeatSummary("FREQ=WEEKLY;BYDAY=FR", enI18n)).toBe("Weekly");
        expect(repeatSummary("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR", enI18n)).toBe("Every 2 weeks");
    });
    it("monthly / last day of month / yearly", () => {
        expect(repeatSummary("FREQ=MONTHLY;BYMONTHDAY=25", enI18n)).toBe("Monthly");
        expect(repeatSummary("FREQ=MONTHLY;BYMONTHDAY=-1", enI18n)).toBe("Last day of month");
        expect(repeatSummary("FREQ=YEARLY;BYMONTH=9;BYMONTHDAY=25", enI18n)).toBe("Yearly");
    });
    it("handles UNTIL / COUNT / EXDATE (extras don't change main text)", () => {
        expect(repeatSummary("FREQ=DAILY;UNTIL=20261231", enI18n)).toBe("Daily");
        expect(repeatSummary("FREQ=DAILY;COUNT=5", enI18n)).toBe("Daily");
        expect(repeatSummary("FREQ=DAILY;EXDATE=20261001", enI18n)).toBe("Daily");
    });
});

describe("remindSummary / listSummary", () => {
    it("reminder count", () => {
        expect(remindSummary(0, enI18n)).toBeNull();
        expect(remindSummary(2, enI18n)).toBe("2 reminders");
    });
    it("list name", () => {
        expect(listSummary(undefined)).toBeNull();
        expect(listSummary("  ")).toBeNull();
        expect(listSummary("Inbox")).toBe("Inbox");
    });
});
