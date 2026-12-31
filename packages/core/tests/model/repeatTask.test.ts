import type { RepeatTaskMeta } from "../../src/model/repeatTask";
import { describe, expect, it } from "vitest";
import { parseRule } from "../../src/model/repeat";
import { nextRepeatTask } from "../../src/model/repeatTask";

const DONE = new Date(2026, 8, 25, 18, 0); // 2026-09-25 18:00 Friday

const meta = (over: Partial<RepeatTaskMeta> = {}): RepeatTaskMeta => ({
    due: "20260925",
    remind: [],
    repeat: parseRule("FREQ=DAILY"),
    pri: "none",
    ...over,
});

describe("recur from due date", () => {
    it("daily: 9/25 -> 9/26", () => {
        expect(nextRepeatTask(meta(), DONE)?.due).toBe("20260926");
    });
    it("every Friday: 9/25 -> 10/2", () => {
        const r = nextRepeatTask(meta({ repeat: parseRule("FREQ=WEEKLY;BYDAY=FR") }), DONE);
        expect(r?.due).toBe("20261002");
    });
    it("preserves shape: timed due stays timed", () => {
        const r = nextRepeatTask(meta({ due: "202609251430" }), DONE);
        expect(r?.due).toBe("202609261430");
    });
});

describe("biweekly does not drift", () => {
    it("first: 9/25 -> 10/9", () => {
        const rule = parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR")!;
        expect(nextRepeatTask(meta({ repeat: rule }), DONE)?.due).toBe("20261009");
    });
    it("second: recur from due 10/9 -> 10/23 (phase does not drift)", () => {
        const rule = parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR")!;
        const first = nextRepeatTask(meta({ repeat: rule }), DONE)!;
        const second = nextRepeatTask(meta({ due: first.due, repeat: rule }), DONE)!;
        expect(second.due).toBe("20261023");
    });
});

describe("repeatFrom=done", () => {
    it("recur from completion: completed 9/30 (Wednesday), every Friday -> 10/2", () => {
        const r = nextRepeatTask(meta({
            repeat: parseRule("FREQ=WEEKLY;BYDAY=FR"),
            repeatFrom: "done",
        }), new Date(2026, 8, 30, 18, 0));
        expect(r?.due).toBe("20261002");
    });
    it("default (or explicit due) uses due date", () => {
        const a = nextRepeatTask(meta({ repeat: parseRule("FREQ=WEEKLY;BYDAY=FR"), repeatFrom: "due" }), new Date(2026, 8, 30, 18, 0));
        expect(a?.due).toBe("20261002"); // 9/25's next Friday is also 10/2
        const b = nextRepeatTask(meta({ repeat: parseRule("FREQ=DAILY") }), new Date(2026, 8, 30, 18, 0));
        expect(b?.due).toBe("20260926"); // from due, not done
    });
});

describe("termination conditions", () => {
    it("UNTIL passed -> null", () => {
        const r = nextRepeatTask(meta({ due: "20261001", repeat: parseRule("FREQ=DAILY;UNTIL=20261001") }), DONE);
        expect(r).toBeNull();
    });
    it("UNTIL not reached -> generates normally", () => {
        const r = nextRepeatTask(meta({ repeat: parseRule("FREQ=DAILY;UNTIL=20260930") }), DONE);
        expect(r?.due).toBe("20260926");
    });
    it("COUNT decrements", () => {
        const r = nextRepeatTask(meta({ repeat: parseRule("FREQ=DAILY;COUNT=3") }), DONE);
        expect(r?.repeat).toBe("FREQ=DAILY;COUNT=2");
    });
    it("COUNT=0 -> no more generation", () => {
        expect(nextRepeatTask(meta({ repeat: parseRule("FREQ=DAILY;COUNT=0") }), DONE)).toBeNull();
    });
    it("dates matching EXDATE are skipped", () => {
        const r = nextRepeatTask(meta({ repeat: parseRule("FREQ=DAILY;EXDATE=20260926") }), DONE);
        expect(r?.due).toBe("20260927");
    });
});

describe("reminders and start time shift by the same delta", () => {
    it("reminder follows due (+1 day)", () => {
        const r = nextRepeatTask(meta({ remind: ["202609230900"] }), DONE);
        expect(r?.remind).toEqual(["202609240900"]);
    });
    it("start follows due", () => {
        const r = nextRepeatTask(meta({ start: "202609201000" }), DONE);
        expect(r?.start).toBe("202609211000");
    });
    it("without due, reminders cannot shift -> kept unchanged (known limitation)", () => {
        const r = nextRepeatTask(meta({ due: undefined, remind: ["202609230900"] }), DONE);
        expect(r?.remind).toEqual(["202609230900"]);
    });
});

describe("non-recurring tasks", () => {
    it("no repeat -> null", () => {
        expect(nextRepeatTask(meta({ repeat: null }), DONE)).toBeNull();
    });
    it("invalid repeat -> null, does not throw", () => {
        expect(() => nextRepeatTask(meta({ repeat: null }), DONE)).not.toThrow();
    });
});

describe("no due", () => {
    it("uses completion date as baseline and returns the computed due", () => {
        const r = nextRepeatTask(meta({ due: undefined, repeat: parseRule("FREQ=DAILY") }), DONE);
        expect(r?.due).toBe("20260926");
    });
});

describe("result must not contain completion state", () => {
    it("returned fields hold only next state, no done/abandoned/spent", () => {
        const r = nextRepeatTask(meta(), DONE)!;
        expect(r).not.toHaveProperty("done");
        expect(r).not.toHaveProperty("abandoned");
        expect(r).not.toHaveProperty("spent");
    });
});
