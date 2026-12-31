import { createCoreI18n } from "@quipulo/i18n/core";
import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "../../src/model/quickAdd";
import { formatRule, fromPreset, ruleFromWord, wordForRule } from "../../src/model/repeat";
import { formatRemindMessage, remindPayload } from "../../src/notify/format";

const NOW = new Date("2026-09-25T10:00:00"); // Friday

describe("English quick syntax (Chinese syntax also works)", () => {
    it("*today/tomorrow/day-after-tomorrow/next-week/weekday + time + priority + list + repeat + tags", () => {
        const q = parseQuickAdd("Write report *tomorrow9:00 !high ~work ^daily #urgent", NOW);
        expect(q.title).toBe("Write report");
        expect(q.due).toBe("202609260900");
        expect(q.priority).toBe("high");
        expect(q.list).toBe("work");
        expect(q.repeat).toBe("FREQ=DAILY");
        expect(q.tags).toEqual(["urgent"]);
        expect(parseQuickAdd("x *day-after-tomorrow", NOW).due).toBe("20260927");
        expect(parseQuickAdd("x *next-week", NOW).due).toBe("20261002");
        expect(parseQuickAdd("x *mon", NOW).due).toBe("20260928");
        expect(parseQuickAdd("x *next-mon", NOW).due).toBe("20260928");
        expect(parseQuickAdd("x *2026-09-28T14:30", NOW).due).toBe("202609281430");
        expect(parseQuickAdd("x !medium", NOW).priority).toBe("medium");
        expect(parseQuickAdd("x !low", NOW).priority).toBe("low");
        expect(parseQuickAdd("x !none", NOW).priority).toBe("none");
    });
});

describe("English repeat presets", () => {
    it("rule <-> word is reversible in English; Chinese words still work", () => {
        for (const id of ["daily", "weekly", "monthly", "yearly", "workday", "weekend", "biweekly", "monthEnd"] as const) {
            const rule = fromPreset(id, NOW);
            const word = wordForRule(rule, "en_US");
            expect(word, id).toBeTruthy();
            expect(ruleFromWord(word as string, NOW), word as string).toBe(rule);
        }
        expect(wordForRule("FREQ=DAILY", "en_US")).toBe("daily");
        expect(wordForRule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "en_US")).toBe("weekdays");
        expect(wordForRule("FREQ=MONTHLY;BYMONTHDAY=-1", "en_US")).toBe("month-end");
        expect(wordForRule("FREQ=WEEKLY;BYDAY=FR")).toBe("每周");
        expect(ruleFromWord("每周", NOW)).toBe(formatRule({ freq: "WEEKLY", interval: 1, byDay: ["FR"] }));
    });
});

describe("English reminder formatting", () => {
    it("in-app / webhook text follows CoreI18n; machine fields unchanged", () => {
        const en = createCoreI18n("en_US");
        const ev = { blockId: "b1", title: "Plan", remindAt: "202609250930", due: "20260925", pri: "high" as const, list: "Work" };
        const msg = formatRemindMessage(ev, en);
        expect(msg).toContain("09-25 09:30");
        expect(msg).toContain("Plan");
        expect(msg).toContain("[Priority: High]");
        expect(msg).toContain("@Work");
        const payload = remindPayload(ev, en);
        expect(payload).toMatchObject({ blockId: "b1", title: "Plan", remindAt: "202609250930", due: "20260925", priority: "high", list: "Work" });
        expect(String(payload.text)).toBe(msg);
        expect(formatRemindMessage(ev)).toContain("[优先级 高]");
    });
});
