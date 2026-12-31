import { ATTR } from "@quipulo/core/model/attrs";
import { afterEach, describe, expect, it } from "vitest";
import { setTransport } from "../../src/api/blocks";
import {
    ensureTaskNotebook, listNotebookDocuments, listTaskNotebooks, moveTaskToLocation, taskLocationOf,
} from "../../src/api/views";
import { createTaskDoc } from "../../src/taskOps";

afterEach(() => {
    setTransport(() => { throw new Error("transport not set"); });
});

interface FakeOpts {
    notebooks?: { id: string; name: string; icon?: string; closed?: boolean }[];
    box?: string;
    path?: string;
    title?: string;
    docs?: Record<string, { box?: string; path: string; title?: string }>;
    infoFails?: boolean;
    moveFails?: boolean;
    created?: { notebook?: string; path?: string }[];
    moved?: { fromIDs?: string[]; toID?: string }[];
    removed?: string[];
    attrs?: Record<string, string>;
    docRows?: { id: string; content: string | null; hpath: string | null }[];
}

function fake(o: FakeOpts = {}) {
    const state = {
        notebooks: o.notebooks ?? [
            { id: "NB_TASK", name: "Tasks" },
            { id: "NB_WORK", name: "Work" },
            { id: "NB_CLOSED", name: "Old", closed: true },
        ],
        created: o.created ?? [],
        moved: o.moved ?? [],
        removed: o.removed ?? [],
        attrs: o.attrs ?? {},
    };
    setTransport(async (url, data) => {
        if (url === "/api/notebook/lsNotebooks") {
            return { code: 0, data: { notebooks: state.notebooks } };
        }
        if (url === "/api/block/getBlockInfo") {
            if (o.infoFails) {
                return { code: -1, msg: "not found" };
            }
            const id = String((data as { id?: string } | undefined)?.id ?? "T1");
            const extra = o.docs?.[id];
            if (id !== "T1" && !extra) {
                return { code: -1, msg: "not found" };
            }
            return {
                code: 0,
                data: {
                    box: extra?.box ?? o.box ?? "NB_TASK",
                    path: extra?.path ?? o.path ?? "/T1.sy",
                    rootTitle: extra?.title ?? o.title ?? id,
                },
            };
        }
        if (url === "/api/filetree/removeDocByID") {
            state.removed.push(String((data as { id?: string } | undefined)?.id ?? ""));
            return { code: 0, data: null };
        }
        if (url === "/api/query/sql") {
            const stmt = String((data as { stmt?: string } | undefined)?.stmt ?? "");
            if (stmt.includes(" from blocks where type='d' and box=")) {
                return { code: 0, data: o.docRows ?? [] };
            }
        }
        if (url === "/api/filetree/moveDocsByID") {
            if (o.moveFails) {
                return { code: -1, msg: "move failed" };
            }
            state.moved.push(data ?? {});
            return { code: 0, data: null };
        }
        if (url === "/api/filetree/createDocWithMd") {
            state.created.push(data ?? {});
            return { code: 0, data: "NEW" };
        }
        if (url === "/api/attr/setBlockAttrs") {
            const attrs = (data as { attrs?: Record<string, string> })?.attrs ?? {};
            Object.assign(state.attrs, attrs);
            return { code: 0, data: null };
        }
        if (url === "/api/attr/getBlockAttrs") {
            return { code: 0, data: { ...state.attrs } };
        }
        throw new Error(`unexpected ${url}`);
    });
    return state;
}

describe("task notebook list and location", () => {
    it("lists only open notebooks", async () => {
        fake();
        expect(await listTaskNotebooks()).toEqual([
            { id: "NB_TASK", name: "Tasks" },
            { id: "NB_WORK", name: "Work" },
        ]);
    });

    it("ensureTaskNotebook: explicit id must match and be open, no silent fallback", async () => {
        fake();
        expect(await ensureTaskNotebook("NB_WORK")).toBe("NB_WORK");
        expect(await ensureTaskNotebook("NB_CLOSED")).toBeNull();
        expect(await ensureTaskNotebook("NB_MISSING")).toBeNull();
        expect(await ensureTaskNotebook()).toBe("NB_TASK");
    });

    it("ensureTaskNotebook: without the default task notebook callers fall back to first open; strict mode returns null", async () => {
        fake({ notebooks: [{ id: "NB_WORK", name: "Work" }, { id: "NB_LIFE", name: "Life" }] });
        expect(await ensureTaskNotebook()).toBe("NB_WORK");
        expect(await ensureTaskNotebook(undefined, { fallbackFirst: false })).toBeNull();
    });

    it("taskLocationOf: top-level and doc-nested tasks are movable; a task under a task is a subtask", async () => {
        fake({ box: "NB_WORK", path: "/T1.sy" });
        expect(await taskLocationOf("T1")).toEqual({
            notebookId: "NB_WORK", notebookName: "Work", movable: true,
        });
        fake({
            box: "NB_WORK", path: "/P1/T1.sy",
            docs: { P1: { box: "NB_WORK", path: "/P1.sy", title: "Project" } },
        });
        expect(await taskLocationOf("T1")).toEqual({
            notebookId: "NB_WORK", notebookName: "Work",
            parentDocId: "P1", parentDocTitle: "Project", parentIsTask: false,
            movable: true,
        });
        fake({
            box: "NB_WORK", path: "/P1/T1.sy",
            docs: { P1: { box: "NB_WORK", path: "/P1.sy", title: "Parent task" } },
            attrs: { [ATTR.task]: "1" },
        });
        expect(await taskLocationOf("T1")).toEqual({
            notebookId: "NB_WORK", notebookName: "Work",
            parentDocId: "P1", parentDocTitle: "Parent task", parentIsTask: true,
            movable: false,
        });
    });

    it("listNotebookDocuments maps SQL rows to picker options", async () => {
        fake({ docRows: [
            { id: "D1", content: "Project", hpath: "/Project" },
            { id: "D2", content: "", hpath: "/Project/Plan" },
        ] });
        expect(await listNotebookDocuments("NB_WORK")).toEqual([
            { id: "D1", title: "Project", hpath: "/Project" },
            { id: "D2", title: "D2", hpath: "/Project/Plan" },
        ]);
    });

    it("taskLocationOf: getBlockInfo failure or missing box returns null", async () => {
        fake({ infoFails: true });
        expect(await taskLocationOf("T1")).toBeNull();
        fake({ box: "" });
        expect(await taskLocationOf("T1")).toBeNull();
    });
});

describe("moveTaskToLocation to notebook root", () => {
    it("move top-level task to another open notebook: calls moveDocsByID to notebook root", async () => {
        const s = fake({ box: "NB_TASK", path: "/T1.sy" });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_WORK", parentDocId: null })).toEqual({ ok: true });
        expect(s.moved).toEqual([{ fromIDs: ["T1"], toID: "NB_WORK" }]);
    });

    it("same notebook succeeds directly, no kernel call", async () => {
        const s = fake({ box: "NB_TASK", path: "/T1.sy" });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_TASK", parentDocId: null })).toEqual({ ok: true });
        expect(s.moved).toEqual([]);
    });

    it("subtasks refuse to move; closed/missing target refused; task not found refused; kernel failure returns move-failed", async () => {
        const sub = fake({
            box: "NB_TASK", path: "/P1/T1.sy",
            docs: { P1: { box: "NB_TASK", path: "/P1.sy", title: "Parent task" } },
            attrs: { [ATTR.task]: "1" },
        });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_WORK", parentDocId: null })).toEqual({ ok: false, code: "task-not-root" });
        expect(sub.moved).toEqual([]);

        fake({ box: "NB_TASK", path: "/T1.sy" });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_CLOSED", parentDocId: null })).toEqual({ ok: false, code: "notebook-missing" });

        fake({ infoFails: true });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_WORK", parentDocId: null })).toEqual({ ok: false, code: "task-not-found" });

        fake({ box: "NB_TASK", path: "/T1.sy", moveFails: true });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_WORK", parentDocId: null })).toEqual({ ok: false, code: "move-failed" });
    });
});

describe("moveTaskToLocation and createTaskDoc parent targets", () => {
    it("moves a task under a document in the target notebook", async () => {
        const s = fake({
            box: "NB_TASK", path: "/T1.sy",
            docs: { P1: { box: "NB_WORK", path: "/P1.sy", title: "Project" } },
        });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_WORK", parentDocId: "P1" })).toEqual({ ok: true });
        expect(s.moved).toEqual([{ fromIDs: ["T1"], toID: "P1" }]);
    });

    it("rejects a parent in another notebook, self, and descendant", async () => {
        const wrong = fake({
            box: "NB_TASK", path: "/T1.sy",
            docs: { P1: { box: "NB_WORK", path: "/P1.sy" } },
        });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_TASK", parentDocId: "P1" }))
            .toEqual({ ok: false, code: "parent-doc-missing" });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_TASK", parentDocId: "T1" }))
            .toEqual({ ok: false, code: "invalid-parent" });
        expect(wrong.moved).toEqual([]);

        fake({
            box: "NB_TASK", path: "/T1.sy",
            docs: { P2: { box: "NB_TASK", path: "/T1.sy/P2.sy" } },
        });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_TASK", parentDocId: "P2" }))
            .toEqual({ ok: false, code: "invalid-parent" });
    });

    it("moves a task nested under a plain document to another parent (not a subtask)", async () => {
        const s = fake({
            box: "NB_TASK", path: "/P1/T1.sy",
            docs: {
                P1: { box: "NB_TASK", path: "/P1.sy", title: "Doc" },
                P2: { box: "NB_TASK", path: "/P2.sy", title: "Other doc" },
            },
        });
        expect(await moveTaskToLocation("T1", { notebookId: "NB_TASK", parentDocId: "P2" })).toEqual({ ok: true });
        expect(s.moved).toEqual([{ fromIDs: ["T1"], toID: "P2" }]);
    });

    it("createTaskDoc creates under a parent document and cleans up if the move fails", async () => {
        const s = fake({
            docs: { P1: { box: "NB_TASK", path: "/P1.sy", title: "Project" } },
        });
        const r = await createTaskDoc({ title: "Write report", due: null }, { notebook: "NB_TASK", parentDocId: "P1" });
        expect(r).toMatchObject({ ok: true, id: "NEW" });
        expect(s.created[0]).toMatchObject({ notebook: "NB_TASK" });
        expect(s.moved).toEqual([{ fromIDs: ["NEW"], toID: "P1" }]);

        const invalid = fake({ docs: {} });
        expect(await createTaskDoc({ title: "x", due: null }, { notebook: "NB_TASK", parentDocId: "P1" }))
            .toMatchObject({ ok: false, code: "parent-doc-unavailable" });
        expect(invalid.created).toEqual([]);

        const failing = fake({
            docs: { P1: { box: "NB_TASK", path: "/P1.sy" } },
            moveFails: true,
        });
        expect(await createTaskDoc({ title: "x", due: null }, { notebook: "NB_TASK", parentDocId: "P1" }))
            .toMatchObject({ ok: false, code: "parent-doc-move-failed" });
        expect(failing.removed).toEqual(["NEW"]);
    });
});

describe("createTaskDoc notebook target", () => {
    it("explicit per-task notebook overrides default: created in specified open notebook", async () => {
        const s = fake({ attrs: { [ATTR.task]: "1" } });
        const r = await createTaskDoc({ title: "Write report", due: null, notebook: "NB_WORK" });
        expect(r).toMatchObject({ ok: true, id: "NEW" });
        expect(s.created[0]).toMatchObject({ notebook: "NB_WORK", path: "/Write report" });
    });

    it("explicit target invalid/closed: returns notebook-unavailable, creates nothing and does not fall back", async () => {
        const s = fake({ attrs: { [ATTR.task]: "1" } });
        const r = await createTaskDoc({ title: "Write report", due: null, notebook: "NB_CLOSED" });
        expect(r).toMatchObject({ ok: false, code: "notebook-unavailable" });
        expect(s.created).toEqual([]);
    });

    it("opts.notebook takes precedence over input.notebook; omitted uses default (prefers the default task notebook)", async () => {
        const s = fake({ attrs: { [ATTR.task]: "1" } });
        await createTaskDoc({ title: "A", due: null, notebook: "NB_WORK" }, { notebook: "NB_TASK" });
        expect(s.created[0]).toMatchObject({ notebook: "NB_TASK" });
        await createTaskDoc({ title: "B", due: null });
        expect(s.created[1]).toMatchObject({ notebook: "NB_TASK" });
    });
});

describe("notebook icon pass-through", () => {
    it("listTaskNotebooks / taskLocationOf include lsNotebooks icon code point", async () => {
        fake({ notebooks: [{ id: "NB_TASK", name: "Tasks", icon: "1f4e5" }], box: "NB_TASK", path: "/T1.sy" });
        expect(await listTaskNotebooks()).toEqual([{ id: "NB_TASK", name: "Tasks", icon: "1f4e5" }]);
        expect(await taskLocationOf("T1")).toEqual({
            notebookId: "NB_TASK", notebookName: "Tasks", notebookIcon: "1f4e5", movable: true,
        });
    });
});
