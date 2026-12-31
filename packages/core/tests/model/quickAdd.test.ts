import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "../../src/model/quickAdd";

/** Fix "now" so relative dates are assertable */
const NOW = new Date("2026-09-25T10:00:00"); // Friday

describe("title only", () => {
    it("no tokens -> title unchanged, other fields empty", () => {
        const r = parseQuickAdd("Write report", NOW);
        expect(r.title).toBe("Write report");
        expect(r.due).toBeUndefined();
        expect(r.priority).toBeUndefined();
        expect(r.tags).toBeUndefined();
        expect(r.list).toBeUndefined();
    });

    it("empty / whitespace-only -> empty title, does not throw", () => {
        expect(parseQuickAdd("", NOW).title).toBe("");
        expect(parseQuickAdd("   ", NOW).title).toBe("");
    });

    it("real exclamation marks and hashes in titles are not mistakenly consumed", () => {
        expect(parseQuickAdd("Great!", NOW).title).toBe("Great!");
        expect(parseQuickAdd("C# Guide", NOW).title).toBe("C# Guide");
        expect(parseQuickAdd("Issue #1 pending", NOW).title).toBe("Issue #1 pending");
    });
});

describe("date *", () => {
    it("Chinese today / tomorrow / day-after-tomorrow tokens", () => {
        expect(parseQuickAdd("Buy milk *今天", NOW).due).toBe("20260925");
        expect(parseQuickAdd("Buy milk *明天", NOW).due).toBe("20260926");
        expect(parseQuickAdd("Buy milk *后天", NOW).due).toBe("20260927");
    });

    it("Chinese next-week token -> same weekday next week (Friday -> next Friday)", () => {
        expect(parseQuickAdd("Review *下周", NOW).due).toBe("20261002");
    });

    it("Chinese weekday token -> that weekday this or next week", () => {
        // 2026-09-25 is a Friday
        expect(parseQuickAdd("x *周一", NOW).due, "this Monday has passed → next Monday").toBe("20260928");
        expect(parseQuickAdd("x *周二", NOW).due).toBe("20260929");
    });

    it("absolute dates *2026-09-28 and *09-28", () => {
        expect(parseQuickAdd("x *2026-09-28", NOW).due).toBe("20260928");
        expect(parseQuickAdd("x *09-28", NOW).due).toBe("20260928");
    });

    it("Chinese absolute date (month-day form)", () => {
        expect(parseQuickAdd("x *9月28日", NOW).due).toBe("20260928");
    });

    it("invalid date -> not consumed (text stays in title; never silently drops user input)", () => {
        const r = parseQuickAdd("Read docs *bogus", NOW);
        expect(r.due).toBeUndefined();
        expect(r.title).toContain("bogus");
    });

    it("multiple dates -> take the first, leave the rest in the title", () => {
        const r = parseQuickAdd("x *明天 *后天", NOW);
        expect(r.due).toBe("20260926");
        expect(r.title).toContain("后天");
    });
});

describe("priority !", () => {
    it("!1/!2/!3 and Chinese priority tokens (high/medium/low)", () => {
        expect(parseQuickAdd("x !1", NOW).priority).toBe("high");
        expect(parseQuickAdd("x !2", NOW).priority).toBe("medium");
        expect(parseQuickAdd("x !3", NOW).priority).toBe("low");
        expect(parseQuickAdd("x !高", NOW).priority).toBe("high");
        expect(parseQuickAdd("x !中", NOW).priority).toBe("medium");
        expect(parseQuickAdd("x !低", NOW).priority).toBe("low");
    });

    it("!0 / Chinese \"none\" priority -> explicit clear (unlike \"absent\": means \"no priority\")", () => {
        expect(parseQuickAdd("x !0", NOW).priority).toBe("none");
    });

    it("!9 (invalid) -> not consumed, stays in title", () => {
        const r = parseQuickAdd("x !9", NOW);
        expect(r.priority).toBeUndefined();
        expect(r.title).toContain("!9");
    });
});

describe("tags # and list ~", () => {
    it("#tag allows multiple", () => {
        expect(parseQuickAdd("x #work #urgent", NOW).tags).toEqual(["work", "urgent"]);
    });

    it("duplicate tags are deduped", () => {
        expect(parseQuickAdd("x #work #work", NOW).tags).toEqual(["work"]);
    });

    it("~list (takes only the first)", () => {
        expect(parseQuickAdd("x ~work", NOW).list).toBe("work");
        const r = parseQuickAdd("x ~work ~life", NOW);
        expect(r.list).toBe("work");
        expect(r.title).toContain("life");
    });
});

describe("combination and order independence", () => {
    it("all four tokens together", () => {
        const r = parseQuickAdd("Write report *明天 !1 #work ~work", NOW);
        expect(r).toEqual({
            title: "Write report",
            due: "20260926",
            priority: "high",
            tags: ["work"],
            list: "work",
        });
    });

    it("tokens before / after / in the middle behave the same", () => {
        const a = parseQuickAdd("*明天 Write report", NOW);
        const b = parseQuickAdd("Write report *明天", NOW);
        const c = parseQuickAdd("Write *明天 report", NOW);
        expect(a).toEqual(b);
        expect(c.due).toBe("20260926");
        expect(c.title).toBe("Write report");
    });

    it("extra spaces in title are normalized, leading/trailing trimmed", () => {
        expect(parseQuickAdd("  Write report   *明天  ", NOW).title).toBe("Write report");
    });
});

describe("date with time (Chinese today + clock form)", () => {
    it("supports HH:mm -> 12 digits", () => {
        expect(parseQuickAdd("Meeting *今天14:30", NOW).due).toBe("202609251430");
        expect(parseQuickAdd("Meeting *明天9:00", NOW).due).toBe("202609260900");
    });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * The part used by desktop "one-liner creation" (mobile quick capture shares the same
 * syntax)
 * ──────────────────────────────────────────────────────────────────────────── */

describe("QA-D1 clock times (used more on desktop: scheduling within a day)", () => {
    it("Chinese tomorrow with point / half / point-minute time forms", () => {
        expect(parseQuickAdd("Meeting *明天9点", NOW).due).toBe("202609260900");
        expect(parseQuickAdd("Meeting *明天9点半", NOW).due).toBe("202609260930");
        expect(parseQuickAdd("Meeting *明天9点30分", NOW).due).toBe("202609260930");
    });

    it("Chinese period words: morning / afternoon / evening / noon", () => {
        expect(parseQuickAdd("Meeting *明天上午9点", NOW).due).toBe("202609260900");
        expect(parseQuickAdd("Meeting *明天下午3点", NOW).due).toBe("202609261500");
        expect(parseQuickAdd("Meeting *明天晚上8点", NOW).due).toBe("202609262000");
        expect(parseQuickAdd("Lunch *明天中午", NOW).due).toBe("202609261200");
    });

    it("period without a clock time -> uses the period's default hour", () => {
        expect(parseQuickAdd("Meeting *明天上午", NOW).due).toBe("202609260900");
        expect(parseQuickAdd("Meeting *明天下午", NOW).due).toBe("202609261400");
        expect(parseQuickAdd("Meeting *明天晚上", NOW).due).toBe("202609262000");
    });

    it("12 PM must not become 24", () => {
        expect(parseQuickAdd("x *明天下午12点", NOW).due).toBe("202609261200");
    });

    it("still supports Chinese tomorrow + clock time (existing mobile syntax must not break)", () => {
        expect(parseQuickAdd("x *明天14:30", NOW).due).toBe("202609261430");
    });
});

describe("QA-D2 relative days (N days/weeks later)", () => {
    it("Chinese relative day/week offsets", () => {
        expect(parseQuickAdd("x *3天后", NOW).due).toBe("20260928");
        expect(parseQuickAdd("x *2周后", NOW).due).toBe("20261009");
    });
    it("Chinese next-weekday token = that day next week (even if today is that day, push one week)", () => {
        expect(parseQuickAdd("x *下周一", NOW).due).toBe("20260928");
        expect(parseQuickAdd("x *下周五", NOW).due).toBe("20261002");
    });
});

describe("QA-D3 repeat ^", () => {
    /**
     * Chinese weekly / monthly tokens **lock the anchor** (NOW = 2026-09-25, a Friday) and route
     * through `fromPreset`, the same source as the panel presets (see `repeatWords.test.ts`),
     * so quick capture and panel produce identical rules.
     */
    it("Chinese repeat words: daily / weekly / monthly / weekday", () => {
        expect(parseQuickAdd("Standup *明天 ^每天", NOW).repeat).toBe("FREQ=DAILY");
        expect(parseQuickAdd("Weekly report *明天 ^每周", NOW).repeat).toBe("FREQ=WEEKLY;BYDAY=FR");
        expect(parseQuickAdd("Monthly report *明天 ^每月", NOW).repeat).toBe("FREQ=MONTHLY;BYMONTHDAY=25");
        expect(parseQuickAdd("On call *明天 ^工作日", NOW).repeat).toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
    });
    it("unrecognized repeat words stay in the title", () => {
        const r = parseQuickAdd("x ^bogus", NOW);
        expect(r.repeat).toBeUndefined();
        expect(r.title).toContain("^bogus");
    });
});

describe("QA-D4 absolute dates across years (the class that silently writes wrong data)", () => {
    it("* past MM-DD rolls over to next year", () => {
        // NOW = 2026-09-25; 9-28 has not passed -> this year
        expect(parseQuickAdd("x *09-28", NOW).due).toBe("20260928");
        // 10-01 has not passed either
        expect(parseQuickAdd("x *10-01", NOW).due).toBe("20261001");
        // 09-01 has passed -> next year
        expect(parseQuickAdd("x *09-01", NOW).due).toBe("20270901");
    });
    it("* Chinese dates roll over the same way (both forms must agree)", () => {
        expect(parseQuickAdd("x *9月1日", NOW).due).toBe("20270901");
        expect(parseQuickAdd("x *9月28日", NOW).due).toBe("20260928");
    });
    it("* explicit years never roll over", () => {
        expect(parseQuickAdd("x *2026-09-01", NOW).due).toBe("20260901");
        expect(parseQuickAdd("x *2026年9月1日", NOW).due).toBe("20260901");
    });
    it("invalid date (Feb 30) is rejected, text stays in the title", () => {
        const r = parseQuickAdd("x *2026-02-30", NOW);
        expect(r.due).toBeUndefined();
        expect(r.title).toContain("2026-02-30");
    });
});

describe("parser hardening", () => {
    it("prototype names are not treated as priorities", () => {
        for (const token of ["!constructor", "!toString", "!hasOwnProperty"]) {
            const r = parseQuickAdd(`x ${token}`, NOW);
            expect(r.priority).toBeUndefined();
            expect(r.title).toContain(token);
        }
    });
    it("*2-29 resolves to the next valid leap day instead of overflowing into 3-01", () => {
        expect(parseQuickAdd("x *2-29", new Date("2028-03-01T10:00:00")).due).toBe("20320229");
        expect(parseQuickAdd("x *2-29", new Date("2027-01-01T10:00:00")).due).toBe("20280229");
        expect(parseQuickAdd("x *2-30", new Date("2027-01-01T10:00:00")).due).toBeUndefined();
    });
});
