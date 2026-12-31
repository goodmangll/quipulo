/**
 * Human-friendly dates + preview line — list uses chips, calendar draft box uses one line, but **same source**.
 *
 * An error here costs more than a parse error: UI tells user something different from what gets written.
 */

import { parseQuickAdd } from "@quipulo/core/model/quickAdd";
import { enI18n, zhI18n } from "@quipulo/i18n";
import { describe, expect, it } from "vitest";
import { dueSummary, previewLine } from "../../src/views/quickPreview";

const TODAY = "20261013"; // Tuesday
const NOW = new Date(2026, 9, 13, 10, 0);

describe("dueSummary: human-friendly dates", () => {
    it("relative words for the next three days", () => {
        expect(dueSummary("20261013", TODAY, enI18n)).toBe("Today");
        expect(dueSummary("20261014", TODAY, enI18n)).toBe("Tomorrow");
        expect(dueSummary("20261015", TODAY, enI18n)).toBe("Day after tomorrow");
    });

    it("same year, not past uses localized month-day", () => {
        expect(dueSummary("20261030", TODAY, enI18n)).toBe("Oct 30");
    });

    it("cross-year must include year", () => {
        expect(dueSummary("20270105", TODAY, enI18n)).toBe("Jan 5, 2027");
    });

    it("★ overdue must include year (omitting it parses as next year)", () => {
        expect(dueSummary("20260101", TODAY, enI18n)).toBe("Jan 1, 2026");
    });

    it("with time includes HH:mm", () => {
        expect(dueSummary("202610140900", TODAY, enI18n)).toBe("Tomorrow 09:00");
    });

    it("empty gives empty string (not 'null')", () => {
        expect(dueSummary(null, TODAY, enI18n)).toBe("");
    });

    it("invalid today date string does not throw", () => {
        expect(dueSummary("20261014", "garbage", enI18n)).toBe("20261014");
    });

    it("zh_CN catalog still formats Chinese dates when injected", () => {
        expect(dueSummary("20261013", TODAY, zhI18n)).toBe("今天");
        expect(dueSummary("20270105", TODAY, zhI18n)).toBe("2027年1月5日");
    });
});

describe("previewLine: the hint line in calendar draft box", () => {
    it("prints whatever is recognized, joined with ·", () => {
        const q = parseQuickAdd("Write report *今天14:30 !高 ~work", NOW);
        expect(previewLine(q, TODAY, null, enI18n)).toBe("Today 14:30 · Priority: High · work");
    });

    it("★ `*` only recognizes dates: `*14:30` is not a word, stays in title verbatim (no guessing)", () => {
        const q = parseQuickAdd("Write report *14:30", NOW);
        expect(q.due).toBeUndefined();
        expect(q.title).toContain("*14:30");
    });

    it("★ no typed date but fallback date → prints fallback (the cell's day)", () => {
        const q = parseQuickAdd("Write report", NOW);
        expect(previewLine(q, TODAY, "20261020", enI18n)).toBe("Oct 20");
    });

    it("★ if user typed a date, use theirs (ignore fallback)", () => {
        const q = parseQuickAdd("Write report *明天", NOW);
        expect(previewLine(q, TODAY, "20261020", enI18n)).toBe("Tomorrow");
    });

    it("nothing recognized → empty string (don't print a useless line)", () => {
        expect(previewLine(parseQuickAdd("Buy milk", NOW), TODAY, null, enI18n)).toBe("");
    });

    it("repeat and tags also printed", () => {
        const q = parseQuickAdd("Team sync *明天 ^每天 #Q4", NOW);
        expect(previewLine(q, TODAY, null, enI18n)).toBe("Tomorrow · daily · #Q4");
    });

    it("priority none not printed (unset is not a setting)", () => {
        const q = parseQuickAdd("Write report *明天 !无", NOW);
        expect(previewLine(q, TODAY, null, enI18n)).toBe("Tomorrow");
    });
});
