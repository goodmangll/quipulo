import type { SqlTaskRow } from "../../src/agent/sql";
import { describe, expect, it } from "vitest";
import { attrsFromSqlRow, splitTags, toTaskDetail, toTaskSummary } from "../../src/agent/mapping";

describe("Agent task mapping", () => {
    it("maps raw attributes into the compact summary shape", () => {
        const summary = toTaskSummary("TASK0001", "  Write report ", {
            "custom-quipulo-task": "1",
            "custom-quipulo-due": "202609251430",
            "custom-quipulo-start": "20260924",
            "custom-quipulo-pri": "1",
            "custom-quipulo-list": " Work ",
            "custom-quipulo-repeat": "FREQ=DAILY",
            "custom-quipulo-remind": "202609251400 202609251430",
            "custom-quipulo-pin": "1",
            "custom-quipulo-done": "202609251500",
            "tags": "#a, a, b",
        });
        expect(summary).toEqual({
            id: "TASK0001",
            title: "Write report",
            status: "done",
            due: "2026-09-25T14:30",
            start: "2026-09-24",
            priority: "high",
            listName: "Work",
            repeat: "daily",
            tags: ["#a", "a", "b"],
        });
    });

    it("treats invalid or absent values as absent and lets abandoned win over done", () => {
        expect(toTaskSummary("T1", null, {
            "custom-quipulo-done": "202609251500",
            "custom-quipulo-abandoned": "1",
        }).status).toBe("abandoned");
        expect(toTaskSummary("T1", null, {
            "custom-quipulo-due": "2026-99-99",
            "custom-quipulo-pri": "9",
            "custom-quipulo-abandoned": "1",
        })).toEqual({
            id: "T1",
            title: "",
            status: "abandoned",
            due: null,
            start: null,
            priority: "none",
            listName: null,
            repeat: null,
            tags: [],
        });
    });

    it("maps detail fields, reminders, subtask progress, and optional body", () => {
        const detail = toTaskDetail("TASK0001", "Recurring", {
            "custom-quipulo-task": "1",
            "custom-quipulo-done": "202609251500",
            "custom-quipulo-remind": "202609251400 bad 202609261400",
            "custom-quipulo-pin": "1",
        }, { done: 1, total: 3 });
        expect(detail.doneAt).toBe("2026-09-25T15:00");
        expect(detail.reminders).toEqual(["2026-09-25T14:00", "2026-09-26T14:00"]);
        expect(detail.pinned).toBe(true);
        expect(detail.subtaskProgress).toEqual({ done: 1, total: 3 });
        expect("body" in detail).toBe(false);
    });

    it("splits and dedupes stored tags", () => {
        expect(splitTags(" alpha, beta ,, alpha ")).toEqual(["alpha", "beta"]);
        expect(splitTags(null)).toEqual([]);
    });

    it("converts SQL rows with the same attribute names", () => {
        const row: SqlTaskRow = {
            id: "TASK0001",
            title: "SQL task",
            hpath: "/SQL task",
            pri: "2",
            due: "202609251430",
            start: null,
            remind: null,
            repeat: "FREQ=WEEKLY;BYDAY=FR",
            lst: "Work",
            done: null,
            pin: null,
            abandoned: null,
            tags: "a,b",
        };
        expect(toTaskSummary(row.id, row.title, attrsFromSqlRow(row))).toMatchObject({
            status: "open",
            priority: "medium",
            due: "2026-09-25T14:30",
            listName: "Work",
            repeat: "weekly",
            tags: ["a", "b"],
        });
    });
});
