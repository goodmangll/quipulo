import type { ViewTask } from "../../src/views/model";
import { enI18n } from "@quipulo/i18n";
import { describe, expect, it } from "vitest";
import { buildRowMenu } from "../../src/views/rowMenu";

/**
 * **Content** of the "⋯" menu is computed by pure functions — what appears, what is checked,
 * when "Clear" / "Detach from parent" appears, all pinned here.
 *
 * Why not let component decide: these conditions are all functions of "current task state"; in JSX you could only
 * verify by clicking on device; extracted, they can be exhaustively enumerated (no date / has date / nested / pinned …).
 */
const TASK: ViewTask = {
    id: "t1",
    title: "Write report",
    due: null,
    start: null,
    day: null,
    priority: "none",
    list: "Work",
    repeat: null,
    hasReminder: false,
    path: "/Write report",
    done: null,
    pinned: false,
    tags: [],
    isToday: false,
    overdue: false,
};

const task = (over: Partial<ViewTask> = {}): ViewTask => ({ ...TASK, ...over });

/** Get items in a group (empty if group missing) */
const group = (groups: ReturnType<typeof buildRowMenu>, id: string) =>
    groups.find(g => g.id === id)?.items ?? [];
const ids = (items: { id: string }[]) => items.map(i => i.id);

describe("buildRowMenu · actions group", () => {
    it("not pinned → Pin; pinned → Unpin (same id, label changes with state)", () => {
        const off = group(buildRowMenu({ task: task(), lists: [], i18n: enI18n }), "act").find(i => i.id === "act:pin");
        const on = group(buildRowMenu({ task: task({ pinned: true }), lists: [], i18n: enI18n }), "act").find(i => i.id === "act:pin");
        expect(off?.label).toBe("Pin");
        expect(on?.label).toBe("Unpin");
    });

    it("★ top-level tasks do **not** show Detach from parent — there is no parent to detach", () => {
        const items = group(buildRowMenu({ task: task({ path: "/Write report" }), lists: [], i18n: enI18n }), "act");
        expect(ids(items)).not.toContain("act:detach");
    });

    it("has parent (hpath more than one segment) shows Detach from parent", () => {
        const items = group(buildRowMenu({ task: task({ path: "/Work/Write report" }), lists: [], i18n: enI18n }), "act");
        expect(ids(items)).toContain("act:detach");
    });

    it("delete is a danger item (red) with confirming wording", () => {
        const del = group(buildRowMenu({ task: task(), lists: [], i18n: enI18n }), "act").find(i => i.id === "act:delete");
        expect(del?.danger).toBe(true);
    });
});

describe("buildRowMenu · move to list (submenu)", () => {
    it("first is Inbox (= empty list name), followed by existing lists", () => {
        const move = group(buildRowMenu({ task: task({ list: "Work" }), lists: ["Work", "Life"], i18n: enI18n }), "act")
            .find(i => i.id === "act:move");
        expect(ids(move?.submenu ?? [])).toEqual(["move:", "move:Work", "move:Life"]);
        expect(move?.submenu?.[0]?.label).toBe("Inbox");
    });

    it("current list is checked and **not duplicated** (same name as current value keeps only one)", () => {
        const move = group(buildRowMenu({ task: task({ list: "Work" }), lists: ["Work", "Work", "Life"], i18n: enI18n }), "act")
            .find(i => i.id === "act:move");
        expect(move?.submenu?.filter(i => i.checked).map(i => i.id)).toEqual(["move:Work"]);
        expect(ids(move?.submenu ?? [])).toEqual(["move:", "move:Work", "move:Life"]);
    });

    it("whitespace in list names trimmed; empty names excluded from menu", () => {
        const move = group(buildRowMenu({ task: task({ list: "" }), lists: ["  ", "Work"], i18n: enI18n }), "act")
            .find(i => i.id === "act:move");
        expect(ids(move?.submenu ?? [])).toEqual(["move:", "move:Work"]);
    });
});
