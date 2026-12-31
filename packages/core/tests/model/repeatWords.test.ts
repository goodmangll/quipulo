/**
 * Repeat words <-> RRULE: the **single source** is in `repeat.ts`.
 *
 * Covers the duplicated repeat-word implementations (16+7 copies frozen in the G2 whitelist)
 * and their real display consequences.
 *
 * ## Why this file exists
 *
 * Quick capture's Chinese weekly token and the panel's Chinese weekly preset were two paths: the former built
 * `FREQ=WEEKLY` itself, the latter went through `fromPreset` writing
 * `FREQ=WEEKLY;BYDAY=<anchor weekday>`. One word, two strings, and different text on the
 * App detail page (see describeRule tests).
 *
 * This file pins two things:
 *   1. word -> rule **must** equal `fromPreset`'s output (panel and quick capture always
 *      share one source);
 *   2. rule -> word (and `describeRule`) must produce readable text for **both anchored
 *      and anchorless rules**.
 */

import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "../../src/model/quickAdd";
import {
    describeRule, fromPreset, parseRule, PRESETS, REPEAT_WORDS, ruleFromWord, wordForRule,
} from "../../src/model/repeat";

const FRIDAY = new Date(2026, 8, 25); // Friday
const MONDAY = new Date(2026, 8, 21); // Monday
const MONTH_END = new Date(2026, 1, 28); // Feb 28
const ANCHORS = [FRIDAY, MONDAY, MONTH_END, new Date(2026, 11, 31)];

describe("word -> rule: same source as panel presets", () => {
    it("every word and every anchor must equal fromPreset's output", () => {
        for (const { word, preset } of REPEAT_WORDS) {
            for (const a of ANCHORS) {
                expect(ruleFromWord(word, a), `${word} @ ${a.toDateString()}`).toBe(fromPreset(preset, a));
            }
        }
    });

    it("every panel preset has at least one quick-capture synonym (word tables must not drift)", () => {
        const covered = new Set(REPEAT_WORDS.map(w => w.preset));
        for (const p of PRESETS) {
            expect(covered.has(p.id), `preset "${p.label}" (${p.id}) has no quick-add word`).toBe(true);
        }
    });

    it("unrecognized word -> null (callers keep it in the title)", () => {
        expect(ruleFromWord("bogus", FRIDAY)).toBeNull();
        expect(ruleFromWord("", FRIDAY)).toBeNull();
    });
});

describe("rule -> word: recognizes preset rules", () => {
    it("anchored form (written by panel fromPreset)", () => {
        expect(wordForRule("FREQ=WEEKLY;BYDAY=FR")).toBe("每周");
        expect(wordForRule("FREQ=MONTHLY;BYMONTHDAY=25")).toBe("每月");
        expect(wordForRule("FREQ=YEARLY;BYMONTH=9;BYMONTHDAY=25")).toBe("每年");
        expect(wordForRule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")).toBe("工作日");
        expect(wordForRule("FREQ=WEEKLY;BYDAY=SA,SU")).toBe("周末");
        expect(wordForRule("FREQ=MONTHLY;BYMONTHDAY=-1")).toBe("每月最后一天");
        expect(wordForRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR")).toBe("隔周");
    });

    it("rules with UNTIL / COUNT / EXDATE are not collapsed to one word (would lose info)", () => {
        expect(wordForRule("FREQ=DAILY;COUNT=5")).toBeNull();
        expect(wordForRule("FREQ=DAILY;UNTIL=20261231")).toBeNull();
        expect(wordForRule("FREQ=DAILY;EXDATE=20261001")).toBeNull();
    });

    it("not a repeat rule -> null", () => {
        expect(wordForRule("")).toBeNull();
        expect(wordForRule(null)).toBeNull();
        expect(wordForRule("bogus")).toBeNull();
    });
});

describe("describeRule: printed by the App detail page's repeat field", () => {
    it("anchored form must not lack the weekly prefix", () => {
        expect(describeRule(parseRule("FREQ=WEEKLY;BYDAY=FR")!)).toBe("每周五");
        expect(describeRule(parseRule("FREQ=MONTHLY;BYMONTHDAY=25")!)).toBe("每月 25 日");
        expect(describeRule(parseRule("FREQ=YEARLY;BYMONTH=9;BYMONTHDAY=25")!)).toBe("每年 9 月 25 日");
        expect(describeRule(parseRule("FREQ=MONTHLY;BYMONTHDAY=-1")!)).toBe("每月最后一天");
    });

    it("* anchorless rules must have no empty slots or question marks", () => {
        expect(describeRule(parseRule("FREQ=WEEKLY")!)).toBe("每周");
        expect(describeRule(parseRule("FREQ=MONTHLY")!)).toBe("每月");
        expect(describeRule(parseRule("FREQ=YEARLY")!)).toBe("每年");
    });

    it("intervals", () => {
        expect(describeRule(parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR")!)).toBe("每 2 周周五");
        expect(describeRule(parseRule("FREQ=WEEKLY;INTERVAL=2")!)).toBe("每 2 周");
        expect(describeRule(parseRule("FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1")!)).toBe("每 3 月 1 日");
        expect(describeRule(parseRule("FREQ=DAILY;INTERVAL=3")!)).toBe("每 3 天");
    });

    it("weekday / weekend / daily keep original form", () => {
        expect(describeRule(parseRule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")!)).toBe("工作日");
        expect(describeRule(parseRule("FREQ=WEEKLY;BYDAY=SA,SU")!)).toBe("周末");
        expect(describeRule(parseRule("FREQ=DAILY")!)).toBe("每天");
    });

    /**
     * Regression guard: it once output a bare weekday prefix, `"month ? day"`, and
     * `"year ? month ? day"` — all **visible to users** (the App detail page field). This states
     * the invariant that "any parseable rule prints as a sentence": must start with one of the
     * Chinese repeat prefixes (every / weekday / weekend), no question marks, no
     * trailing spaces, no empty slots. A future branch that forgets to fill a slot fails here.
     */
    it("* any parseable rule prints as a sentence (no empty slots / question marks / trailing spaces)", () => {
        const samples = [
            "FREQ=DAILY", "FREQ=DAILY;INTERVAL=3",
            "FREQ=WEEKLY", "FREQ=WEEKLY;BYDAY=FR", "FREQ=WEEKLY;INTERVAL=2",
            "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "FREQ=WEEKLY;BYDAY=SA,SU",
            "FREQ=MONTHLY", "FREQ=MONTHLY;BYMONTHDAY=1", "FREQ=MONTHLY;BYMONTHDAY=-1",
            "FREQ=YEARLY", "FREQ=YEARLY;BYMONTH=9;BYMONTHDAY=25",
        ];
        for (const s of samples) {
            const rule = parseRule(s);
            expect(rule, s).not.toBeNull();
            const text = describeRule(rule!);
            expect(text, s).not.toMatch(/\?/);
            expect(text, s).toBe(text.trim());
            expect(text, s).not.toMatch(/\s{2,}/);
            expect(text, s).toMatch(/^(?:每|工作日|周末)/);
        }
    });
});

describe("quick capture and panel must write identical rules", () => {
    it("Chinese weekly/monthly tokens match fromPreset", () => {
        const at = FRIDAY;
        expect(parseQuickAdd("Weekly report ^每周", at).repeat).toBe(fromPreset("weekly", at));
        expect(parseQuickAdd("Monthly report ^每月", at).repeat).toBe(fromPreset("monthly", at));
        expect(parseQuickAdd("Annual meeting ^每年", at).repeat).toBe(fromPreset("yearly", at));
        expect(parseQuickAdd("Review ^隔周", at).repeat).toBe(fromPreset("biweekly", at));
    });

    it("parsed rules can always print as readable text", () => {
        for (const { word } of REPEAT_WORDS) {
            const rule = parseQuickAdd(`x ^${word}`, FRIDAY).repeat;
            expect(rule, word).toBeTruthy();
            expect(describeRule(parseRule(rule)!), word).not.toMatch(/\?/);
            expect(wordForRule(rule), word).toBeTruthy();
        }
    });
});
