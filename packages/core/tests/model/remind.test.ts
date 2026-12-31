import { describe, expect, it } from "vitest";
import { formatOffsets, offsetToAbsolute, parseOffsets, shiftedRemindValue, shiftReminders } from "../../src/model/remind";

describe("offset -> absolute time", () => {
    it("all-day due + 2 days before 09:00", () => {
        expect(offsetToAbsolute("20260925", "-2d09:00")).toBe("202609230900");
    });
    it("all-day due + same day 09:00", () => {
        expect(offsetToAbsolute("20260925", "0")).toBe("202609250900");
    });
    it("timed due + same day 09:00 changes the time", () => {
        expect(offsetToAbsolute("202609251430", "0d09:00")).toBe("202609250900");
    });
    it("1 week before", () => {
        expect(offsetToAbsolute("20260925", "-1w09:00")).toBe("202609180900");
    });
    it("7 days before equals 1 week before", () => {
        expect(offsetToAbsolute("20260925", "-7d09:00")).toBe(offsetToAbsolute("20260925", "-1w09:00"));
    });
});

describe("offset parsing", () => {
    it("on time: timed keeps original time", () => {
        expect(offsetToAbsolute("202609251430", "0")).toBe("202609251430");
    });
    it("15 minutes before", () => {
        expect(offsetToAbsolute("202609251430", "-15m")).toBe("202609251415");
    });
    it("2 hours before (crosses day boundary backward)", () => {
        expect(offsetToAbsolute("202609250100", "-2h")).toBe("202609242300");
    });
    it("1 day before (keeps original time)", () => {
        expect(offsetToAbsolute("202609251430", "-1d")).toBe("202609241430");
    });
    it("invalid offset -> null", () => {
        expect(offsetToAbsolute("20260925", "abc")).toBeNull();
        expect(offsetToAbsolute("20260925", "-2x")).toBeNull();
        expect(offsetToAbsolute("bad", "-2d")).toBeNull();
    });
});

describe("serialization", () => {
    it("space-separated round trip", () => {
        const s = formatOffsets(["202609230900", "202609240900"]);
        expect(s).toBe("202609230900 202609240900");
        expect(parseOffsets(s)).toEqual(["202609230900", "202609240900"]);
    });
    it("handles empty / blank / newline input", () => {
        expect(parseOffsets("")).toEqual([]);
        expect(parseOffsets(null)).toEqual([]);
        expect(parseOffsets("  202609230900 \n 202609240900 ")).toEqual(["202609230900", "202609240900"]);
    });
    it("invalid entries are dropped", () => {
        expect(parseOffsets("202609230900 xx 202609240900")).toEqual(["202609230900", "202609240900"]);
    });
});

describe("recompute after changing due", () => {
    it("same offset, changed due changes the result", () => {
        expect(offsetToAbsolute("20260925", "-2d09:00")).toBe("202609230900");
        expect(offsetToAbsolute("20261001", "-2d09:00")).toBe("202609290900");
    });
});

describe("SR two reminder-shift semantics (infer original offset from current value)", () => {
    // Background: mixed all-day <-> timed requires inferring whether the offset is day-level or minute-level; pure minute shifting moves reminders to the wrong day
    it("day-level offset (1 day before 09:00) + all-day -> all-day: shift by days, keep time of day", () => {
        // due 9/25, reminder 9/24 09:00; due changed to 9/27 -> reminder 9/26 09:00
        expect(shiftReminders(["202609240900"], "20260925", "20260927")).toEqual(["202609260900"]);
    });
    it("day-level offset + timed due changed to all-day: still shifts by days (the fixed bug)", () => {
        // due 9/25 14:30, reminder 9/24 09:00; due changed to 9/27 (all-day)
        // pure minute shifting gives 9/25 18:30 (wrong); by days should be 9/26 09:00
        expect(shiftReminders(["202609240900"], "202609251430", "20260927")).toEqual(["202609260900"]);
    });
    it("day-level offset + all-day changed to timed: also by days", () => {
        expect(shiftReminders(["202609240900"], "20260925", "202609271800")).toEqual(["202609260900"]);
    });
    it("minute-level offset (5 minutes before) + time changed same day: shift by minutes", () => {
        // due 9/25 14:30, reminder 14:25; due changed to 18:00 -> 17:55
        expect(shiftReminders(["202609251425"], "202609251430", "202609251800")).toEqual(["202609251755"]);
    });
    it("day-level offset + same day time change only: reminder unchanged (offset is day-based)", () => {
        // due 9/25 14:30 -> 18:00, reminder stays 9/24 09:00
        expect(shiftReminders(["202609240900"], "202609251430", "202609251800")).toEqual(["202609240900"]);
    });
    it("minute-level offset + cross-day reschedule: follows along", () => {
        // due 9/25 14:30, reminder 14:25; due changed to 9/27 14:30 -> 9/27 14:25
        expect(shiftReminders(["202609251425"], "202609251430", "202609271430")).toEqual(["202609271425"]);
    });
    it("mixed day-level and minute-level reminders each follow their own semantics", () => {
        const got = shiftReminders(["202609240900", "202609251425"], "202609251430", "202609271800");
        expect(got).toEqual(["202609260900", "202609271755"]);
    });
});

describe("reminder patch value after due change", () => {
    it("returns undefined with no reminders, on unchanged due, or when old due is missing", () => {
        expect(shiftedRemindValue("", "20260925", "20261001")).toBeUndefined();
        expect(shiftedRemindValue("202609240900", "20260925", "20260925")).toBeUndefined();
        expect(shiftedRemindValue("202609240900", undefined, "20261001")).toBeUndefined();
    });
    it("clears reminders when due is removed", () => {
        expect(shiftedRemindValue("202609240900", "20260925", "")).toBe("");
    });
    it("shifts reminders when due changes", () => {
        expect(shiftedRemindValue("202609240900", "20260925", "20261008")).toBe("202610070900");
        expect(shiftedRemindValue("202609251425", "202609251430", "202609251800")).toBe("202609251755");
    });
    it("keeps reminders put for a same-day all-day/time shape change", () => {
        expect(shiftedRemindValue("202609251425", "202609251430", "20260925")).toBeUndefined();
        expect(shiftedRemindValue("202609250900", "20260925", "202609251430")).toBeUndefined();
    });
});
