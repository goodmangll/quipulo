import type { TaskRow } from "../../src/views/model";
import { enI18n, zhI18n } from "@quipulo/i18n";
import { describe, expect, it } from "vitest";
import {
    boardColumns, formatDue, fromNewTask, groupByPriority, groupTitle, listColumns, matrixCell,
    toViewTask, toViewTasks,
} from "../../src/views/model";

const TODAY = "20260925";

/** ★ task = document: title in title (blocks.content), list = explicit attr, default Inbox */
const row = (over: Partial<TaskRow> = {}): TaskRow => ({
    id: "DOC1",
    title: "Weekly report",
    hpath: "/Work/Weekly report",
    updated: "202609251000",
    pri: "1",
    due: "20260925",
    start: null,
    remind: "202609240900",
    repeat: "FREQ=WEEKLY;BYDAY=FR",
    lst: null,
    done: null,
    pin: null,
    tags: null,
    ...over,
});

describe("title and list", () => {
    it("title comes directly from document title", () => {
        expect(toViewTask(row(), TODAY).title).toBe("Weekly report");
    });
    it("title leading/trailing whitespace stripped", () => {
        expect(toViewTask(row({ title: "  Weekly report  " }), TODAY).title).toBe("Weekly report");
    });
    it("title null does not throw", () => {
        expect(toViewTask(row({ title: null }), TODAY).title).toBe("");
    });
    it("★ list default = Inbox: task list is **not determined by containing notebook**", () => {
        // old implementation: `list = attr || containing notebook name`. Result: same task described two ways —
        // list shows "Work", detail panel shows "Unset", while drawer has no such list at all.
        //
        // now input has no notebook at all (see toViewTask signature); missing attr means empty string.
        expect(toViewTask(row(), TODAY).list).toBe("");
    });
    it("custom-quipulo-list is the list name (trimmed)", () => {
        expect(toViewTask(row({ lst: " Project X " }), TODAY).list).toBe("Project X");
    });
    it("no attr / empty string → empty string (Inbox), no throw", () => {
        expect(toViewTask(row({ lst: null }), TODAY).list).toBe("");
        expect(toViewTask(row({ lst: "" }), TODAY).list).toBe("");
        expect(toViewTask(row({ lst: "   " }), TODAY).list).toBe("");
    });
});

describe("done and pin", () => {
    it("non-empty custom-quipulo-done = completed", () => {
        expect(toViewTask(row({ done: "202609251430" }), TODAY).done).toBe("202609251430");
    });
    it("empty custom-quipulo-done = not completed", () => {
        expect(toViewTask(row({ done: "" }), TODAY).done).toBeNull();
        expect(toViewTask(row({ done: null }), TODAY).done).toBeNull();
    });
    it("non-empty custom-quipulo-pin = pinned", () => {
        expect(toViewTask(row({ pin: "1" }), TODAY).pinned).toBe(true);
        expect(toViewTask(row({ pin: "" }), TODAY).pinned).toBe(false);
        expect(toViewTask(row({ pin: null }), TODAY).pinned).toBe(false);
    });
});

describe("date and status", () => {
    it("all-day due → day is it, counts as today", () => {
        const t = toViewTask(row({ due: "20260925" }), TODAY);
        expect(t.day).toBe("20260925");
        expect(t.isToday).toBe(true);
        expect(t.overdue).toBe(false);
    });
    it("timed due still extracts 8-digit day", () => {
        expect(toViewTask(row({ due: "202609251430" }), TODAY).day).toBe("20260925");
    });
    it("yesterday → overdue", () => {
        const t = toViewTask(row({ due: "20260924" }), TODAY);
        expect(t.overdue).toBe(true);
        expect(t.isToday).toBe(false);
    });
    it("today with time (past that hour) still today, not overdue", () => {
        const t = toViewTask(row({ due: "202609251430" }), TODAY);
        expect(t.isToday).toBe(true);
        expect(t.overdue).toBe(false);
    });
    it("no due → day null, both flags false", () => {
        const t = toViewTask(row({ due: null }), TODAY);
        expect(t.day).toBeNull();
        expect(t.overdue).toBe(false);
        expect(t.isToday).toBe(false);
    });
});

describe("attribute mapping", () => {
    it("priority 1/2/3 → high/medium/low, empty → none", () => {
        expect(toViewTask(row({ pri: "1" }), TODAY).priority).toBe("high");
        expect(toViewTask(row({ pri: "2" }), TODAY).priority).toBe("medium");
        expect(toViewTask(row({ pri: "3" }), TODAY).priority).toBe("low");
        expect(toViewTask(row({ pri: null }), TODAY).priority).toBe("none");
        expect(toViewTask(row({ pri: "abc" }), TODAY).priority).toBe("none");
    });
    it("reminder / repeat presence", () => {
        expect(toViewTask(row({ remind: "202609240900" }), TODAY).hasReminder).toBe(true);
        expect(toViewTask(row({ remind: "" }), TODAY).hasReminder).toBe(false);
        expect(toViewTask(row({ repeat: "FREQ=DAILY" }), TODAY).repeat).toBe("FREQ=DAILY");
        expect(toViewTask(row({ repeat: "" }), TODAY).repeat).toBeNull();
    });
    it("tags: comma string → array, trimmed", () => {
        expect(toViewTask(row({ tags: "Work,Urgent" }), TODAY).tags).toEqual(["Work", "Urgent"]);
        expect(toViewTask(row({ tags: " Work , , Urgent " }), TODAY).tags).toEqual(["Work", "Urgent"]);
        expect(toViewTask(row({ tags: null }), TODAY).tags).toEqual([]);
    });
    it("preserves path (for navigation)", () => {
        expect(toViewTask(row(), TODAY).path).toBe("/Work/Weekly report");
    });
    it("★ view model has no notebook field at all — list is unrelated to notebook", () => {
        // fix isn't 'stop reading it' but **not exposing it to view model at all**:
        // if notebook identity enters, fallback will grow back (such fallbacks are too easy to write).
        expect(Object.keys(toViewTask(row(), TODAY))).not.toContain("box");
    });
});

describe("row-by-row mapping", () => {
    it("★ notebook table no longer used as list: whole batch falls into Inbox after row mapping", () => {
        const ts = toViewTasks([row({ id: "A" }), row({ id: "B" })], TODAY);
        expect(ts.map(t => t.list)).toEqual(["", ""]);
    });
    it("custom-quipulo-list copied as-is, no throw", () => {
        const ts = toViewTasks([row({ lst: "Project X" })], TODAY);
        expect(ts[0].list).toBe("Project X");
    });
    it("empty array / null → empty array", () => {
        expect(toViewTasks([], TODAY)).toEqual([]);
        expect(toViewTasks(null, TODAY)).toEqual([]);
    });
});

describe("due display", () => {
    const at = (due: string | null) => toViewTask(row({ due }), TODAY);
    it("no due → empty string", () => expect(formatDue(at(null), TODAY)).toBe(""));
    it("today (all-day) -> Chinese today label", () => expect(formatDue(at("20260925"), TODAY)).toBe("今天"));
    it("today (with time) -> Chinese today label with time", () => expect(formatDue(at("202609251430"), TODAY)).toBe("今天 14:30"));
    it("tomorrow -> Chinese tomorrow label", () => expect(formatDue(at("20260926"), TODAY)).toBe("明天"));
    it("yesterday -> Chinese yesterday label", () => expect(formatDue(at("20260924"), TODAY)).toBe("昨天"));
    it("earlier → N days ago", () => expect(formatDue(at("20260920"), TODAY)).toBe("5 天前"));
    it("future date within this year → month-day", () => expect(formatDue(at("20261001"), TODAY)).toBe("10-01"));
    it("cross-year → includes year", () => {
        expect(formatDue(at("20270101"), TODAY)).toBe("2027-01-01");
        expect(formatDue(at("20251231"), TODAY)).toBe("2025-12-31");
    });
    it("future dates with time also show time", () => {
        expect(formatDue(at("202610011430"), TODAY)).toBe("10-01 14:30");
    });
});

describe("group by priority", () => {
    const mk = (pri: string | null) => toViewTask(row({ pri, due: null }), TODAY);
    it("fixed order high→medium→low→none, stable keys/titles, empty columns kept", () => {
        const g = groupByPriority([mk("3"), mk("1")]);
        expect(g.map(x => x.key)).toEqual(["high", "medium", "low", "none"]);
        expect(g.map(x => x.title)).toEqual(["high", "medium", "low", "none"]);
        expect(g[0].tasks).toHaveLength(1);
        expect(g[1].tasks).toHaveLength(0);
        expect(g[2].tasks).toHaveLength(1);
    });
    it("column titles localize via groupTitle in Chinese and English", () => {
        const groups = groupByPriority([]);
        expect(groups.map(x => groupTitle(x, zhI18n))).toEqual(["高", "中", "低", "无"]);
        expect(groups.map(x => groupTitle(x, enI18n))).toEqual(["High", "Medium", "Low", "None"]);
    });
    it("empty input → still 4 empty columns", () => {
        expect(groupByPriority([])).toHaveLength(4);
    });
});

describe("board columns: known lists ∪ lists in tasks", () => {
    const mk = (list: string) => toViewTask(row({ lst: list, due: null }), TODAY);
    it("empty list always first column, titled Inbox", () => {
        const cols = listColumns([mk("Work")], []);
        expect(cols[0].key).toBe("");
        expect(cols[0].title).toBe("收件箱");
    });
    it("known lists with no tasks must still appear (otherwise can't drag into them)", () => {
        const cols = listColumns([], ["Work", "Life"]);
        expect(cols.map(c => c.key)).toEqual(["", "Life", "Work"]);
        expect(cols[1].tasks).toEqual([]);
    });
    it("empty string mixed into known lists does not create two Inboxes", () => {
        expect(listColumns([], ["", "Work"]).filter(c => c.key === "")).toHaveLength(1);
    });
    it("boardColumns dispatches by dimension", () => {
        expect(boardColumns([mk("Work")], [], "list").map(c => c.key)).toEqual(["", "Work"]);
        expect(boardColumns([], [], "priority")).toHaveLength(4);
    });
});

describe("quadrants", () => {
    it("high priority + within 3 days → q1", () => expect(matrixCell(toViewTask(row({ pri: "1", due: "20260926" }), TODAY), TODAY)).toBe("q1"));
    it("high priority + no date → q2", () => expect(matrixCell(toViewTask(row({ pri: "1", due: null }), TODAY), TODAY)).toBe("q2"));
    it("no priority + overdue → q3", () => expect(matrixCell(toViewTask(row({ pri: null, due: "20260920" }), TODAY), TODAY)).toBe("q3"));
    it("no priority + no date → q4", () => expect(matrixCell(toViewTask(row({ pri: null, due: null }), TODAY), TODAY)).toBe("q4"));
    it("medium priority counts as important", () => expect(matrixCell(toViewTask(row({ pri: "2", due: null }), TODAY), TODAY)).toBe("q2"));
    it("low priority counts as not important", () => expect(matrixCell(toViewTask(row({ pri: "3", due: null }), TODAY), TODAY)).toBe("q4"));
    it("boundary: day 3 is urgent, day 4 is not", () => {
        expect(matrixCell(toViewTask(row({ pri: "1", due: "20260928" }), TODAY), TODAY)).toBe("q1");
        expect(matrixCell(toViewTask(row({ pri: "1", due: "20260929" }), TODAY), TODAY)).toBe("q2");
    });
});

/**
 * New task → view row (for optimistic insert).
 *
 * Why it must match `toViewTask`: after create UI **first shows this local row**,
 * while real SQL row takes ~2.5s to appear. If criteria diverge, symptom is 'new row looks different after settle'
 * — date in wrong cell, priority shows none, list jumps to Inbox.
 */
describe("create task → view row (optimistic insert)", () => {
    it("date and derived fields: day / isToday / overdue all computed from due", () => {
        const t = fromNewTask("NEW", { title: "Buy groceries", due: TODAY }, TODAY);
        expect(t).toMatchObject({ id: "NEW", title: "Buy groceries", due: TODAY, day: TODAY, isToday: true, overdue: false, path: "/Buy groceries" });

        const old = fromNewTask("OLD", { title: "Overdue one", due: "20260920" }, TODAY);
        expect(old).toMatchObject({ day: "20260920", isToday: false, overdue: true });
    });

    it("timed due keeps original string, but day takes first 8 digits (calendar buckets by it)", () => {
        const t = fromNewTask("NEW", { title: "Meeting", due: "202609251430" }, TODAY);
        expect(t.due).toBe("202609251430");
        expect(t.day).toBe("20260925");
        expect(t.isToday).toBe(true);
    });

    it("priority / list / tags / repeat show as written", () => {
        const t = fromNewTask("NEW", {
            title: "Write draft", due: null, priority: "high", list: "Work", repeat: "FREQ=WEEKLY", tags: ["Important", "Client"],
        }, TODAY);
        expect(t.priority).toBe("high");
        expect(t.list).toBe("Work");
        expect(t.repeat).toBe("FREQ=WEEKLY");
        expect(t.tags).toEqual(["Important", "Client"]);
    });

    it("no list given = Inbox (empty string), not notebook name; no priority = none", () => {
        const t = fromNewTask("NEW", { title: "Quick note", due: null }, TODAY);
        expect(t.list).toBe("");
        expect(t.priority).toBe("none");
        expect(t.done).toBeNull();
        expect(t.pinned).toBe(false);
        expect(t.hasReminder).toBe(false);
    });
});
