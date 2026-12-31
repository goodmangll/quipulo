import { describe, expect, it, vi } from "vitest";
import { resolveDefaultTaskLocation, resolveDefaultTaskNotebook, resolveTaskCreationLocation } from "../../src/plugin/taskNotebook";
import { DEFAULT_SETTINGS } from "../../src/settings";

describe("default task notebook resolution", () => {
    it("saved id takes priority: doesn't list notebooks or rewrite settings", async () => {
        const openNotebooks = vi.fn(async () => [{ id: "NB2", name: "Work" }]);
        const save = vi.fn(async () => {});
        const r = await resolveDefaultTaskNotebook(
            { ...DEFAULT_SETTINGS, taskNotebookId: "NB_SAVED" },
            { openNotebooks, save },
        );
        expect(r.notebookId).toBe("NB_SAVED");
        expect(openNotebooks).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
    });

    it("when unsaved: auto-bind a notebook with the default task-notebook name and write back to settings", async () => {
        const saved: unknown[] = [];
        const r = await resolveDefaultTaskNotebook(
            { ...DEFAULT_SETTINGS },
            {
                openNotebooks: async () => [{ id: "NB1", name: "Work" }, { id: "NB2", name: "任务" }],
                save: async (s) => { saved.push(s); },
            },
        );
        expect(r.notebookId).toBe("NB2");
        expect(r.settings.taskNotebookId).toBe("NB2");
        expect(saved).toEqual([{ ...DEFAULT_SETTINGS, taskNotebookId: "NB2" }]);
    });

    it("neither saved nor a matching default task notebook: returns null, doesn't pick the first notebook, doesn't write settings", async () => {
        const save = vi.fn(async () => {});
        const r = await resolveDefaultTaskNotebook(
            { ...DEFAULT_SETTINGS },
            {
                openNotebooks: async () => [{ id: "NB1", name: "Work" }],
                save,
            },
        );
        expect(r.notebookId).toBeNull();
        expect(r.settings.taskNotebookId).toBe("");
        expect(save).not.toHaveBeenCalled();
    });

    it("binding save failure still returns a usable id for this run; notebook list read errors aren't swallowed", async () => {
        const r = await resolveDefaultTaskNotebook(
            { ...DEFAULT_SETTINGS },
            {
                openNotebooks: async () => [{ id: "NB2", name: "任务" }],
                save: async () => { throw new Error("disk full"); },
            },
        );
        expect(r.notebookId).toBe("NB2");
        await expect(resolveDefaultTaskNotebook(
            { ...DEFAULT_SETTINGS },
            {
                openNotebooks: async () => { throw new Error("kernel down"); },
                save: async () => {},
            },
        )).rejects.toThrow("kernel down");
    });
});

describe("default task location with a parent document", () => {
    it("honors a valid saved parent document in the saved notebook", async () => {
        const openNotebooks = vi.fn(async () => [{ id: "NB1", name: "Tasks" }]);
        const save = vi.fn(async () => {});
        const r = await resolveDefaultTaskLocation(
            { ...DEFAULT_SETTINGS, taskNotebookId: "NB1", taskParentDocId: "DOC1" },
            { openNotebooks, save, docInfo: async () => ({ box: "NB1" }) },
        );
        expect(r).toMatchObject({ notebookId: "NB1", parentDocId: "DOC1" });
        expect(r.error).toBeUndefined();
        expect(save).not.toHaveBeenCalled();
    });

    it("derives and saves the notebook when only a parent document is saved", async () => {
        const saved: unknown[] = [];
        const r = await resolveDefaultTaskLocation(
            { ...DEFAULT_SETTINGS, taskParentDocId: "DOC1" },
            {
                openNotebooks: async () => [{ id: "NB1", name: "Tasks" }],
                save: async (s) => { saved.push(s); },
                docInfo: async () => ({ box: "NB1" }),
            },
        );
        expect(r).toMatchObject({ notebookId: "NB1", parentDocId: "DOC1" });
        expect(saved).toEqual([{ ...DEFAULT_SETTINGS, taskNotebookId: "NB1", taskParentDocId: "DOC1" }]);
    });

    it("reports missing parent document instead of falling back to the notebook root", async () => {
        const r = await resolveDefaultTaskLocation(
            { ...DEFAULT_SETTINGS, taskNotebookId: "NB1", taskParentDocId: "GONE" },
            { openNotebooks: async () => [{ id: "NB1", name: "Tasks" }], save: async () => {}, docInfo: async () => null },
        );
        expect(r).toMatchObject({ notebookId: "NB1", parentDocId: "GONE", error: "parent-doc-unavailable" });
    });

    it("reports notebook mismatch when the parent moved to another notebook", async () => {
        const r = await resolveDefaultTaskLocation(
            { ...DEFAULT_SETTINGS, taskNotebookId: "NB1", taskParentDocId: "DOC1" },
            { openNotebooks: async () => [{ id: "NB1", name: "A" }, { id: "NB2", name: "B" }], save: async () => {}, docInfo: async () => ({ box: "NB2" }) },
        );
        expect(r).toMatchObject({ notebookId: "NB1", parentDocId: "DOC1", error: "parent-notebook-mismatch" });
    });

    it("without a parent document preserves the existing notebook resolution", async () => {
        const r = await resolveDefaultTaskLocation(
            { ...DEFAULT_SETTINGS, taskNotebookId: "NB9" },
            { openNotebooks: async () => [{ id: "NB9", name: "Tasks" }], save: async () => {} },
        );
        expect(r).toMatchObject({ notebookId: "NB9", parentDocId: null });
    });
});

describe("per-task creation location overrides", () => {
    const deps = () => ({
        openNotebooks: vi.fn(async () => [{ id: "NB1", name: "Tasks" }, { id: "NB2", name: "Archive" }]),
        save: vi.fn(async () => {}),
        docInfo: vi.fn(async () => ({ box: "NB1" })),
    });

    it("without per-task fields follows default location and its errors", async () => {
        const d = deps();
        const base = { ...DEFAULT_SETTINGS, taskNotebookId: "NB1", taskParentDocId: "MISSING" };
        const r = await resolveTaskCreationLocation(base, {}, { ...d, docInfo: async () => null });
        expect(r).toMatchObject({ parentDocId: "MISSING", error: "parent-doc-unavailable" });
        expect(d.save).not.toHaveBeenCalled();
    });

    it("explicit notebook lands at its root and overrides the default parent", async () => {
        const r = await resolveTaskCreationLocation(
            { ...DEFAULT_SETTINGS, taskNotebookId: "NB1", taskParentDocId: "DOC1" },
            { notebook: "NB1" },
            deps(),
        );
        expect(r).toMatchObject({ notebookId: "NB1", parentDocId: null });
        expect(r.error).toBeUndefined();
    });

    it("explicit notebook + parent keeps both", async () => {
        const r = await resolveTaskCreationLocation(
            { ...DEFAULT_SETTINGS, taskNotebookId: "NB1", taskParentDocId: "DOC1" },
            { notebook: "NB2", parentDocId: "DOC2" },
            deps(),
        );
        expect(r).toMatchObject({ notebookId: "NB2", parentDocId: "DOC2" });
    });

    it("parent-only override resolves the default notebook", async () => {
        const d = deps();
        const r = await resolveTaskCreationLocation(
            { ...DEFAULT_SETTINGS, taskNotebookId: "NB1", taskParentDocId: "DOC1" },
            { parentDocId: "DOC2" },
            d,
        );
        expect(r).toMatchObject({ notebookId: "NB1", parentDocId: "DOC2" });
    });

    it("parent-only null sends the task to the default notebook root", async () => {
        const r = await resolveTaskCreationLocation(
            { ...DEFAULT_SETTINGS, taskNotebookId: "NB1", taskParentDocId: "DOC1" },
            { parentDocId: null },
            deps(),
        );
        expect(r).toMatchObject({ notebookId: "NB1", parentDocId: null });
    });
});
