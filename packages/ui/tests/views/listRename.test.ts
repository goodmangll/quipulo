import type { ViewTask } from "../../src/views/model";
import { describe, expect, it } from "vitest";
import { renameHiddenLists, renameListNames, renameTasksInList } from "../../src/views/listRename";

const task = (id: string, list: string): ViewTask => ({
    id, title: id, due: null, start: null, day: null, priority: "none", list,
    repeat: null, hasReminder: false, path: `/${id}`, done: null, pinned: false,
    overdue: false, isToday: false, tags: [],
});

describe("listRenames · pure state transforms", () => {
    it("renames a list name and merges into an existing target without duplicates", () => {
        expect(renameListNames(["Work", "Life"], { from: "Work", to: "Life" })).toEqual(["Life"]);
        expect(renameListNames(["Work"], { from: "Work", to: "New work" })).toEqual(["New work"]);
        expect(renameListNames(["Work"], { from: "Missing", to: "New work" })).toEqual(["Work"]);
        const unchanged = ["Work"];
        expect(renameListNames(unchanged, null)).toBe(unchanged);
    });

    it("hidden state follows a new name, but merging into an existing list keeps that list's visibility", () => {
        expect(renameHiddenLists(["Work"], "Work", "New work", false)).toEqual(["New work"]);
        expect(renameHiddenLists(["Work", "Life"], "Work", "Life", true)).toEqual(["Life"]);
        expect(renameHiddenLists(["Life"], "Work", "Life", true)).toEqual(["Life"]);
        expect(renameHiddenLists(["Work"], "Work", "Life", true)).toEqual([]);
    });

    it("renames every task in the list and keeps unaffected object identities", () => {
        const a = task("A", "Work");
        const b = task("B", "Life");
        const out = renameTasksInList([a, b], { from: "Work", to: "Life" });
        expect(out.map(t => [t.id, t.list])).toEqual([["A", "Life"], ["B", "Life"]]);
        expect(out[0]).not.toBe(a);
        expect(out[1]).toBe(b);
    });
});
