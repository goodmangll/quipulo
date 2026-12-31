import type { ViewTask } from "../../src/views/model";
import { ATTR } from "@quipulo/core/model/attrs";
import { zhI18n } from "@quipulo/i18n";
import { describe, expect, it, vi } from "vitest";
import { applyTaskEditorChange, editorChangeToViewTask } from "../../src/views/taskEditorHost";

const TODAY = "20261010";

function task(over: Partial<ViewTask> = {}): ViewTask {
    return {
        id: "T1", title: "Task one", due: TODAY, start: null, day: TODAY,
        priority: "none", list: "", repeat: null, hasReminder: false,
        path: "/Task one", done: null, pinned: false, tags: [],
        isToday: true, overdue: false,
        ...over,
    };
}

describe("editorChangeToViewTask · optimistic row after editor save", () => {
    it("changing start/due recomputes day, isToday and overdue", () => {
        const change = {
            attrsPatch: {
                [ATTR.start]: `${TODAY}0930`,
                [ATTR.due]: "202610111100",
            },
        };
        const after = editorChangeToViewTask(task(), change, TODAY);
        expect(after.start).toBe(`${TODAY}0930`);
        expect(after.due).toBe("202610111100");
        expect(after.day).toBe("20261011");
        expect(after.isToday).toBe(false);
        expect(after.overdue).toBe(false);

        const past = editorChangeToViewTask(task(), {
            attrsPatch: { [ATTR.start]: "", [ATTR.due]: "202610091200" },
        }, TODAY);
        expect(past.start).toBeNull();
        expect(past.day).toBe("20261009");
        expect(past.overdue).toBe(true);
        expect(past.isToday).toBe(false);
    });

    it("maps priority, list, repeat, reminder, title and tags; unchanged fields keep current values", () => {
        const after = editorChangeToViewTask(task({ repeat: "FREQ=DAILY", hasReminder: true }), {
            attrsPatch: {
                [ATTR.pri]: "1",
                [ATTR.list]: "Work",
                [ATTR.repeat]: "",
                [ATTR.remind]: "",
            },
            title: "New title",
            tags: ["a", "b"],
        }, TODAY);
        expect(after.title).toBe("New title");
        expect(after.priority).toBe("high");
        expect(after.list).toBe("Work");
        expect(after.repeat).toBeNull();
        expect(after.hasReminder).toBe(false);
        expect(after.tags).toEqual(["a", "b"]);
        expect(after.id).toBe("T1");
        expect(after.path).toBe("/Task one");
    });
});

describe("applyTaskEditorChange · partial write compensation", () => {
    it("restores attributes and tags when a later title write fails", async () => {
        const calls: string[] = [];
        const writeAttrs = vi.fn(async (_id: string, patch: Record<string, string>) => {
            calls.push(`attrs:${JSON.stringify(patch)}`);
        });
        const setTags = vi.fn(async (_id: string, tags: string[]) => {
            calls.push(`tags:${tags.join(",")}`);
        });
        const renameTask = vi.fn(async () => { throw new Error("rename boom"); });
        const host = {
            writeAttrs, setTags, renameTask,
            moveToLocation: vi.fn(async () => {}),
        } as unknown as Parameters<typeof applyTaskEditorChange>[0];
        await expect(applyTaskEditorChange(host, "T1", {
            attrsPatch: { [ATTR.pri]: "1" },
            tags: ["new"],
            title: "new title",
        }, zhI18n, {
            attrs: { [ATTR.pri]: "2" },
            tags: ["old"],
            title: "old title",
        })).rejects.toThrow(/rename boom/);
        expect(writeAttrs).toHaveBeenLastCalledWith("T1", { [ATTR.pri]: "2" });
        expect(setTags).toHaveBeenLastCalledWith("T1", ["old"]);
    });
});
