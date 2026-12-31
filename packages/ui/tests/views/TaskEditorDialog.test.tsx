// @vitest-environment happy-dom
import type { TaskEditorChange, TaskEditorDialogProps } from "../../src/views/TaskEditorDialog";
import { ATTR } from "@quipulo/core/model/attrs";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dismissActionToast } from "../../src/views/ActionToast";
import { TaskEditorDialog } from "../../src/views/TaskEditorDialog";

afterEach(() => {
    dismissActionToast();
    cleanup();
    document.body.innerHTML = "";
});

const TODAY = "20261012";

function base(over: Partial<TaskEditorDialogProps> = {}): TaskEditorDialogProps {
    return {
        attrs: {
            [ATTR.task]: "1",
            [ATTR.due]: "202610121000",
            [ATTR.pri]: "2",
            [ATTR.list]: "Life",
            [ATTR.repeat]: "FREQ=DAILY",
            [ATTR.remind]: "202610120800",
        },
        title: "Write report",
        today: TODAY,
        tags: ["Work"],
        notebooks: [{ id: "NB1", name: "Tasks" }, { id: "NB2", name: "Work" }],
        location: { notebookId: "NB1", notebookName: "Tasks", movable: true },
        onLoadLists: async () => ["Work", "Life"],
        onSave: async () => undefined,
        onClose: () => undefined,
        ...over,
    };
}

function mount(over: Partial<TaskEditorDialogProps> = {}) {
    const p = base(over);
    const view = render(<TaskEditorDialog {...p} />);
    return { ...view, props: p };
}

function pickDate(testId: string, day: string): void {
    fireEvent.click(document.querySelector(`[data-quipulo-control='${testId}']`)!);
    fireEvent.click(document.querySelector(`[data-quipulo-pick-day='${day}']`)!);
}
function pickTime(testId: string, hour: string, minute: string): void {
    fireEvent.click(document.querySelector(`[data-quipulo-control='${testId}']`)!);
    fireEvent.click(document.querySelector(`[data-quipulo-pick-hour='${hour}']`)!);
    fireEvent.click(document.querySelector(`[data-quipulo-pick-minute='${minute}']`)!);
}
function pickOption(testId: string, value: string): void {
    fireEvent.click(document.querySelector(`[data-quipulo-control='${testId}']`)!);
    fireEvent.click(document.querySelector(`[data-quipulo-option='${value || "__empty"}']`)!);
}
function pickNotebook(testId: string, value: string): void {
    fireEvent.click(document.querySelector(`[data-quipulo-control='${testId}']`)!);
    fireEvent.click(document.querySelector("[data-quipulo-location-notebook-toggle]")!);
    fireEvent.click(document.querySelector(`[data-quipulo-notebook-option='${value || "__empty"}']`)!);
}

describe("task editor dialog · structure and draft save", () => {
    it("renders all fields; save disabled initially; read-only subtask notebook shown read-only", async () => {
        mount({ location: { notebookId: "NB1", notebookName: "Tasks", movable: false }, initialFocus: "title" });
        expect(document.querySelector("[data-quipulo-task-dialog]")).not.toBeNull();
        const save = document.querySelector("[data-quipulo-task-dialog-save]") as HTMLButtonElement;
        expect(save.disabled).toBe(true);
        for (const sel of [
            "[data-quipulo-task-dialog-title]", "[data-quipulo-control='due-date']", "[data-quipulo-control='due-time']",
            "[data-quipulo-task-dialog-pri='high']", "[data-quipulo-control='list']", "[data-quipulo-control='repeat']",
            "[data-quipulo-control='remind-preset']", "[data-quipulo-task-dialog-tag-input]",
        ]) {
            expect(document.querySelector(sel), sel).not.toBeNull();
        }
        expect(document.querySelector("[data-quipulo-control='notebook']")).toBeNull();
        expect(document.querySelector("[data-quipulo-task-dialog-notebook-readonly]")?.textContent).toContain("Tasks");
        await waitFor(() => expect(document.activeElement?.getAttribute("data-quipulo-task-dialog-title")).toBe("1"));
    });

    it("multi-field edits commit only once on save, including title/attrsPatch/tags/notebookId", async () => {
        const onSave = vi.fn(async (_change: TaskEditorChange) => undefined);
        const onClose = vi.fn();
        mount({ onSave, onClose });
        await act(async () => { await Promise.resolve(); });
        fireEvent.change(document.querySelector("[data-quipulo-task-dialog-title]")!, { target: { value: "New title" } });
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-pri='high']")!);
        pickDate("due-date", "20261020");
        pickOption("list", "Work");
        pickOption("repeat", "");
        pickOption("remind-preset", "d1");

        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-tag-remove='Work']")!);
        const tagInput = document.querySelector("[data-quipulo-task-dialog-tag-input]") as HTMLInputElement;
        fireEvent.change(tagInput, { target: { value: "Life Important" } });
        fireEvent.keyDown(tagInput, { key: "Enter" });

        pickNotebook("notebook", "NB2");

        // no DB writes during draft
        expect(onSave).not.toHaveBeenCalled();
        const save = document.querySelector("[data-quipulo-task-dialog-save]") as HTMLButtonElement;
        expect(save.disabled).toBe(false);
        await act(async () => { fireEvent.click(save); });

        expect(onSave).toHaveBeenCalledTimes(1);
        expect(document.querySelector("[data-quipulo-action-toast] button")?.textContent).toBe("Undo");
        const saved = onSave.mock.calls[0]?.[0];
        expect(saved).toMatchObject({
            title: "New title",
            tags: ["Life", "Important"],
            notebookId: "NB2",
        });
        expect(saved.attrsPatch).toMatchObject({
            [ATTR.due]: "202610201000",
            [ATTR.pri]: "1",
            [ATTR.list]: "Work",
            [ATTR.repeat]: "",
        });
        expect(saved.attrsPatch?.[ATTR.remind]).toContain("202610190900");
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("date shortcuts/all-day/start time: all-day toggle strips time; clearing date clears start and reminders", () => {
        mount();
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-quick='tomorrow']")!);
        expect(document.querySelector("[data-quipulo-control='due-date']")?.textContent).toContain("2026-10-13");
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-allday]")!);
        expect(document.querySelector("[data-quipulo-control='due-date']")?.textContent).toContain("2026-10-13");
        expect(document.querySelector("[data-quipulo-control='due-time']")?.textContent).toContain("--:--");

        pickTime("start-time", "09", "30");
        expect(document.querySelector("[data-quipulo-control='start-date']")?.textContent).toContain("2026-10-13");
        expect(document.querySelector("[data-quipulo-control='start-time']")?.textContent).toContain("09:30");

        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-quick='clear']")!);
        expect(document.querySelector("[data-quipulo-control='due-date']")?.textContent).toContain("Pick date");
        expect(document.querySelector("[data-quipulo-control='start-date']")?.textContent).toContain("Pick date");
        expect(document.querySelector("[data-quipulo-task-dialog-remind-item]")).toBeNull();
    });

    it("custom reminder validation: invalid time warns; valid time added to draft; can remove/clear", () => {
        mount();
        const add = document.querySelector("[data-quipulo-task-dialog-remind-add]") as HTMLElement;
        fireEvent.click(add);
        expect(document.querySelector("[data-quipulo-task-dialog]")?.textContent).toContain("Invalid time format");

        pickDate("remind-date", "20261011");
        pickTime("remind-time", "08", "30");
        fireEvent.click(add);
        expect(document.querySelector("[data-quipulo-task-dialog-remind-item='202610110830']")).not.toBeNull();

        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-remind-remove='202610110830']")!);
        expect(document.querySelector("[data-quipulo-task-dialog-remind-item='202610110830']")).toBeNull();
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-remind-clear]")!);
        expect(document.querySelector("[data-quipulo-task-dialog-remind-item]")).toBeNull();
    });

    it("save failure: keeps dialog, shows error, allows retry", async () => {
        const onSave = vi.fn(async () => { throw new Error("disk full"); });
        const onClose = vi.fn();
        mount({ onSave, onClose });
        fireEvent.change(document.querySelector("[data-quipulo-task-dialog-title]")!, { target: { value: "Rename" } });
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-task-dialog-save]")!);
        });
        expect(onClose).not.toHaveBeenCalled();
        expect(document.querySelector("[data-quipulo-task-dialog]")).not.toBeNull();
        expect(document.querySelector("[data-quipulo-task-dialog-error]")?.textContent).toContain("disk full");
        expect((document.querySelector("[data-quipulo-task-dialog-save]") as HTMLButtonElement).disabled).toBe(false);
    });
});

describe("task editor dialog · close and accessibility", () => {
    it("cancel closes directly with no changes; changes show inline discard confirm first (no browser confirm)", () => {
        const onClose = vi.fn();
        const confirmSpy = vi.spyOn(window, "confirm");
        mount({ onClose });
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-cancel]")!);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(confirmSpy).not.toHaveBeenCalled();

        fireEvent.change(document.querySelector("[data-quipulo-task-dialog-title]")!, { target: { value: "New title" } });
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-cancel]")!);
        expect(confirmSpy).not.toHaveBeenCalled();
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(document.querySelector("[data-quipulo-task-dialog-discard]")).not.toBeNull();

        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-keep]")!);
        expect(document.querySelector("[data-quipulo-task-dialog-discard]")).toBeNull();
        expect(onClose).toHaveBeenCalledTimes(1);

        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-close]")!);
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-discard-confirm]")!);
        expect(onClose).toHaveBeenCalledTimes(2);
        confirmSpy.mockRestore();
    });

    it("locks background scroll on open, restores on close; clicking backdrop closes", () => {
        const onClose = vi.fn();
        const prev = document.body.style.overflow;
        const { unmount } = mount({ onClose });
        expect(document.body.style.overflow).toBe("hidden");
        fireEvent.mouseDown(document.querySelector("[data-quipulo-task-dialog-backdrop]")!);
        expect(onClose).toHaveBeenCalledTimes(1);
        unmount();
        expect(document.body.style.overflow).toBe(prev);
    });

    it("empty title blocks save; blur shows title error and sets aria-invalid", () => {
        mount();
        const input = document.querySelector("[data-quipulo-task-dialog-title]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "   " } });
        fireEvent.blur(input);
        expect((document.querySelector("[data-quipulo-task-dialog-save]") as HTMLButtonElement).disabled).toBe(true);
        expect(input.getAttribute("aria-invalid")).toBe("true");
        expect(document.querySelector("[data-quipulo-task-dialog-title-error]")?.textContent).toContain("Title is required");
        fireEvent.change(input, { target: { value: "New title" } });
        expect(input.getAttribute("aria-invalid")).toBe("false");
    });
});

describe("task editor dialog · reminder presets and notebook icons", () => {
    it("without due date, disabled preset dropdown not rendered; shows reason and custom reminder entry only", () => {
        mount({ attrs: { [ATTR.task]: "1" } });
        expect(document.querySelector("[data-quipulo-control='remind-preset']")).toBeNull();
        expect(document.querySelector("[data-quipulo-task-dialog-remind-hint]")?.textContent)
            .toContain("Set a due date first");
        expect(document.querySelector("[data-quipulo-control='remind-date']")).not.toBeNull();
        expect(document.querySelector("[data-quipulo-task-dialog-remind-add]")).not.toBeNull();
    });

    it("with due date, preset dropdown text is explicitly 'Add preset reminder'", () => {
        mount();
        const preset = document.querySelector("[data-quipulo-control='remind-preset']") as HTMLElement;
        expect(preset.textContent).toContain("Add preset reminder");
        expect(preset.hasAttribute("disabled")).toBe(false);
    });

    it("notebook options and read-only names show SiYuan notebook icons", () => {
        mount({
            notebooks: [
                { id: "NB1", name: "Inbox", icon: "1f4e5" },
                { id: "NB2", name: "Kanban", icon: "1f4c8" },
            ],
            location: { notebookId: "NB1", notebookName: "Inbox", notebookIcon: "1f4e5", movable: true },
        });
        fireEvent.click(document.querySelector("[data-quipulo-control='notebook']")!);
        fireEvent.click(document.querySelector("[data-quipulo-location-notebook-toggle]")!);
        const options = [...document.querySelectorAll("[data-quipulo-notebook-option]")].map(o => o.textContent?.replace("✓", ""));
        expect(options).toEqual(["📥 Inbox", "📈 Kanban"]);
        fireEvent.keyDown(document, { key: "Escape" });

        cleanup();
        document.body.innerHTML = "";
        mount({
            notebooks: [{ id: "NB1", name: "Inbox", icon: "1f4e5" }],
            location: { notebookId: "NB1", notebookName: "Inbox", notebookIcon: "1f4e5", movable: false },
        });
        expect(document.querySelector("[data-quipulo-task-dialog-notebook-readonly]")?.textContent).toBe("📥 Inbox");
    });
});

describe("task editor dialog · subtasks and open doc", () => {
    it("loads subtasks, Enter creates; opening doc closes dialog first then calls callback", async () => {
        const onAddSubTask = vi.fn(async (_title: string) => undefined);
        const onOpenDoc = vi.fn();
        const onClose = vi.fn();
        let children = [{ id: "C1", title: "Atomic task" }];
        mount({
            loadChildTasks: async () => children,
            onAddSubTask: async (title) => {
                await onAddSubTask(title);
                children = [...children, { id: "C2", title }];
            },
            onOpenDoc,
            onClose,
        });
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog-child='C1']")).not.toBeNull());
        const input = document.querySelector("[data-quipulo-task-dialog-subtask-input]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "New subtask" } });
        fireEvent.keyDown(input, { key: "Enter" });
        await waitFor(() => expect(onAddSubTask).toHaveBeenCalledWith("New subtask"));
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog-child='C2']")).not.toBeNull());

        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-open-doc]")!);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onOpenDoc).toHaveBeenCalledTimes(1);
    });
});

describe("task editor dialog · parent document location", () => {
    it("loads documents for the selected notebook and saves parentDocId with the notebook", async () => {
        const onSave = vi.fn(async (_change: TaskEditorChange) => undefined);
        const loadDocuments = vi.fn(async () => [
            { id: "DOC1", title: "Project", hpath: "/Project" },
            { id: "DOC2", title: "Plan", hpath: "/Project/Plan" },
        ]);
        mount({
            location: { notebookId: "NB1", notebookName: "Tasks", parentDocId: "", movable: true },
            loadDocuments,
            onSave,
        });
        await waitFor(() => expect(loadDocuments).toHaveBeenCalledWith("NB1"));
        const trigger = document.querySelector("[data-quipulo-control='notebook']") as HTMLElement;
        expect(trigger.textContent).toContain("Tasks");
        expect(trigger.textContent).toContain("Notebook root");
        fireEvent.click(trigger);
        await waitFor(() => expect(document.querySelector("[data-quipulo-option='DOC2']")).toBeTruthy());
        fireEvent.click(document.querySelector("[data-quipulo-option='DOC2']")!);
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-task-dialog-save]")!);
        });
        expect(onSave).toHaveBeenCalledTimes(1);
        expect(onSave.mock.calls[0]?.[0]).toMatchObject({
            notebookId: "NB1",
            parentDocId: "DOC2",
        });
    });

    it("shows current parent document and resets it when switching notebooks", async () => {
        const loadDocuments = vi.fn(async (nb: string) => nb === "NB1"
            ? [{ id: "DOC1", title: "Project", hpath: "/Project" }]
            : [{ id: "DOC9", title: "Work doc", hpath: "/Work doc" }]);
        mount({
            location: {
                notebookId: "NB1", notebookName: "Tasks",
                parentDocId: "DOC1", parentDocTitle: "Project", movable: true,
            },
            loadDocuments,
        });
        await waitFor(() => expect(loadDocuments).toHaveBeenCalledWith("NB1"));
        const trigger = document.querySelector("[data-quipulo-control='notebook']") as HTMLElement;
        await waitFor(() => expect(trigger.textContent).toContain("/Project"));
        fireEvent.click(trigger);
        fireEvent.click(document.querySelector("[data-quipulo-location-notebook-toggle]")!);
        fireEvent.click(document.querySelector("[data-quipulo-notebook-option='NB2']")!);
        await waitFor(() => expect(loadDocuments).toHaveBeenCalledWith("NB2"));
        await waitFor(() => expect(trigger.textContent).toContain("Notebook root"));
        expect(document.querySelector("[data-quipulo-location-reset-notice]")?.textContent).toContain("reset to root");
    });

    it("search filters documents; Enter picks the first match; Escape closes only the picker", async () => {
        const onSave = vi.fn(async (_change: TaskEditorChange) => undefined);
        const loadDocuments = vi.fn(async () => [
            { id: "DOC1", title: "Project", hpath: "/Project" },
            { id: "DOC2", title: "Plan", hpath: "/Project/Plan" },
        ]);
        mount({ loadDocuments, onSave });
        await waitFor(() => expect(loadDocuments).toHaveBeenCalledWith("NB1"));
        fireEvent.click(document.querySelector("[data-quipulo-control='notebook']")!);
        const search = document.querySelector("[data-quipulo-location-search]") as HTMLInputElement;
        expect(search).toBeTruthy();
        fireEvent.change(search, { target: { value: "Plan" } });
        expect(document.querySelector("[data-quipulo-option='DOC1']")).toBeNull();
        expect(document.querySelector("[data-quipulo-option='DOC2']")).not.toBeNull();
        fireEvent.keyDown(search, { key: "Escape" });
        expect(document.querySelector("[data-quipulo-popover='notebook-location']")).toBeNull();
        expect(document.querySelector("[data-quipulo-task-dialog]")).not.toBeNull();

        fireEvent.click(document.querySelector("[data-quipulo-control='notebook']")!);
        const search2 = document.querySelector("[data-quipulo-location-search]") as HTMLInputElement;
        fireEvent.change(search2, { target: { value: "Plan" } });
        fireEvent.keyDown(search2, { key: "Enter" });
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-task-dialog-save]")!);
        });
        expect(onSave.mock.calls[0]?.[0]).toMatchObject({ notebookId: "NB1", parentDocId: "DOC2" });
    });

    it("does not offer the task document itself as a parent option", async () => {
        const loadDocuments = vi.fn(async () => [
            { id: "SELF", title: "This task", hpath: "/This task" },
            { id: "DOC2", title: "Plan", hpath: "/Plan" },
        ]);
        mount({ loadDocuments, selfDocId: "SELF" });
        await waitFor(() => expect(loadDocuments).toHaveBeenCalledWith("NB1"));
        fireEvent.click(document.querySelector("[data-quipulo-control='notebook']")!);
        expect(document.querySelector("[data-quipulo-option='SELF']")).toBeNull();
        expect(document.querySelector("[data-quipulo-option='DOC2']")).not.toBeNull();
    });
});
