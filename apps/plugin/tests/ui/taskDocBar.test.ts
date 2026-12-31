// @vitest-environment happy-dom
import { enI18n } from "@quipulo/i18n";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTaskBar, shouldInjectTaskBar } from "../../src/ui/taskDocBar";

/**
 * Task document info bar — predicate and idempotency.
 *
 * Why these two are worth testing: SiYuan's `loaded-protyle-*` fires **repeatedly** on tab switches / reloads / splits.
 * A wrong predicate gives "a bar on every document" (treating normal docs as tasks); broken idempotency gives "one more per switch".
 */
afterEach(() => {
    document.body.innerHTML = "";
});

function mkProtyle(): HTMLElement {
    const el = document.createElement("div");
    el.className = "protyle";
    const content = document.createElement("div");
    content.className = "protyle-content";
    const title = document.createElement("div");
    title.className = "protyle-title";
    title.textContent = "Pay rent";
    content.append(title);
    el.append(content);
    document.body.append(el);
    return el;
}

const attrs = () => ({ "custom-quipulo-due": "20261012", "custom-quipulo-pri": "1" });

const deps = (over: Partial<Parameters<typeof createTaskBar>[0]> = {}) => ({
    isTask: () => true,
    attrs: async () => attrs(),
    today: () => "20261012",
    toggleDone: async () => undefined,
    childProgress: async () => ({ done: 0, total: 0 }),
    i18n: enI18n,
    ...over,
});

describe("task info bar · injection predicate", () => {
    it("is task / not yet injected / element still in document → inject", () => {
        expect(shouldInjectTaskBar({ rootId: "D1", isTask: true, alreadyInjected: false, connected: true })).toBe(true);
    });

    it("not a task → don't inject (normal documents shouldn't grow a bar)", () => {
        expect(shouldInjectTaskBar({ rootId: "D1", isTask: false, alreadyInjected: false, connected: true })).toBe(false);
    });

    it("already injected → don't inject again (otherwise every tab switch adds one)", () => {
        expect(shouldInjectTaskBar({ rootId: "D1", isTask: true, alreadyInjected: true, connected: true })).toBe(false);
    });

    it("no rootID / element detached from document → don't inject", () => {
        expect(shouldInjectTaskBar({ rootId: null, isTask: true, alreadyInjected: false, connected: true })).toBe(false);
        expect(shouldInjectTaskBar({ rootId: "D1", isTask: true, alreadyInjected: false, connected: false })).toBe(false);
    });
});

describe("task info bar · injector", () => {
    it("inserts below the title and marks the editor as a task document", async () => {
        const el = mkProtyle();
        const bar = createTaskBar(deps());
        await act(async () => { bar.sync(el, "D1"); });
        const node = el.querySelector(".quipulo-docbar");
        expect(node).not.toBeNull();
        // Position: next sibling of the title
        expect(el.querySelector(".protyle-title")!.nextElementSibling).toBe(node!.parentElement);
        expect(el.classList.contains("quipulo-task-doc")).toBe(true);
        expect(bar.count()).toBe(1);
    });

    it("repeated sync on the same editor still yields one bar", async () => {
        const el = mkProtyle();
        const bar = createTaskBar(deps());
        await act(async () => {
            bar.sync(el, "D1");
            bar.sync(el, "D1");
            bar.sync(el, "D1");
        });
        expect(el.querySelectorAll(".quipulo-docbar")).toHaveLength(1);
        expect(bar.count()).toBe(1);
    });

    it("same editor switches to a normal document → bar and class removed", async () => {
        const el = mkProtyle();
        const bar = createTaskBar(deps({ isTask: id => id === "D1" }));
        await act(async () => {
            bar.sync(el, "D1");
            bar.sync(el, "D2");
        });
        expect(el.querySelector(".quipulo-docbar")).toBeNull();
        expect(el.classList.contains("quipulo-task-doc")).toBe(false);
        expect(bar.count()).toBe(0);
    });

    it("document destroyed → removed", async () => {
        const el = mkProtyle();
        const bar = createTaskBar(deps());
        await act(async () => { bar.sync(el, "D1"); });
        await act(async () => { bar.remove(el); });
        expect(el.querySelector(".quipulo-docbar")).toBeNull();
        expect(bar.count()).toBe(0);
    });
});

describe("task info bar · restore abandoned task", () => {
    it("calls setAbandon(false) and refreshes the bar", async () => {
        const el = mkProtyle();
        let abandoned = true;
        const setAbandon = vi.fn(async (_id: string, next: boolean) => {
            if (!next) abandoned = false;
        });
        const bar = createTaskBar(deps({
            attrs: async () => ({ "custom-quipulo-task": "1", "custom-quipulo-abandoned": abandoned ? "1" : "" }),
            setAbandon,
        }));
        await act(async () => { bar.sync(el, "D1"); });
        await waitFor(() => expect(el.querySelector("[data-quipulo-docbar='restore']")).toBeTruthy());
        fireEvent.click(el.querySelector("[data-quipulo-docbar='restore']")!);
        await waitFor(() => expect(setAbandon).toHaveBeenCalledWith("D1", false));
        await waitFor(() => expect(el.querySelector("[data-quipulo-docbar='restore']")).toBeNull());
    });
});

describe("task info bar · dispose", () => {
    it("removes every mounted bar on plugin unload", async () => {
        const a = mkProtyle();
        const b = mkProtyle();
        const bar = createTaskBar(deps());
        await act(async () => {
            bar.sync(a, "D1");
            bar.sync(b, "D2");
        });
        expect(bar.count()).toBe(2);
        await act(async () => { bar.dispose(); });
        expect(bar.count()).toBe(0);
        expect(a.querySelector(".quipulo-docbar")).toBeNull();
        expect(b.querySelector(".quipulo-docbar")).toBeNull();
    });
});

describe("task info bar · refresh after demotion", () => {
    it("refreshAll removes the bar when the document is no longer a task", async () => {
        const el = mkProtyle();
        let isTask = true;
        const bar = createTaskBar(deps({ isTask: () => isTask }));
        await act(async () => { bar.sync(el, "D1"); });
        await waitFor(() => expect(el.querySelector(".quipulo-docbar")).toBeTruthy());
        isTask = false;
        await act(async () => { bar.refreshAll(); });
        expect(el.querySelector(".quipulo-docbar")).toBeNull();
        expect(bar.count()).toBe(0);
    });
});

describe("task info bar · edit dialog wiring", () => {
    it("dialog save writes attrs/tags/title/notebook in one go, summary refreshes on close", async () => {
        const el = mkProtyle();
        let attrs: Record<string, string> = {
            "custom-quipulo-task": "1",
            "custom-quipulo-pri": "2",
            "custom-quipulo-due": "202610121000",
        };
        let title = "Old title";
        let tags = ["Work"];
        let notebookId = "NB1";
        const writeAttrs = vi.fn(async (_id: string, patch: Record<string, string>) => {
            const next = { ...attrs };
            for (const [k, v] of Object.entries(patch)) {
                if (v === "") delete next[k]; else next[k] = v;
            }
            attrs = next;
        });
        const setTags = vi.fn(async (_id: string, next: string[]) => { tags = next; });
        const renameTask = vi.fn(async (_id: string, next: string) => { title = next; });
        const moveToLocation = vi.fn(async (_id: string, target: { notebookId: string }) => { notebookId = target.notebookId; });
        const bar = createTaskBar(deps({
            attrs: async () => ({ ...attrs }),
            titleOf: async () => title,
            writeAttrs,
            setTags,
            renameTask,
            tagsOf: async () => [...tags],
            lists: async () => ["Work"],
            notebooks: async () => [{ id: "NB1", name: "Tasks" }, { id: "NB2", name: "Work" }],
            documents: async () => [{ id: "DOC1", title: "Project", hpath: "/Project" }],
            locationOf: async () => ({ notebookId, notebookName: notebookId === "NB1" ? "Tasks" : "Work", movable: true }),
            moveToLocation,
        }));
        await act(async () => { bar.sync(el, "D1"); });
        await waitFor(() => expect(el.querySelector("[data-quipulo-docbar='pri']")?.textContent).toBe("Medium"));
        fireEvent.click(el.querySelector("[data-quipulo-docbar-edit='pri']")!);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).not.toBeNull());
        expect(document.querySelector("[data-quipulo-task-dialog-subtask-input]")).toBeNull();
        expect(document.querySelector("[data-quipulo-task-dialog-child]")).toBeNull();
        fireEvent.change(document.querySelector("[data-quipulo-task-dialog-title]")!, { target: { value: "New title" } });
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-pri='high']")!);
        const tagInput = document.querySelector("[data-quipulo-task-dialog-tag-input]") as HTMLInputElement;
        fireEvent.change(tagInput, { target: { value: "Life" } });
        fireEvent.keyDown(tagInput, { key: "Enter" });
        fireEvent.click(document.querySelector("[data-quipulo-control='notebook']")!);
        fireEvent.click(document.querySelector("[data-quipulo-location-notebook-toggle]")!);
        fireEvent.click(document.querySelector("[data-quipulo-notebook-option='NB2']")!);
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-task-dialog-save]")!);
        });
        await waitFor(() => expect(writeAttrs).toHaveBeenCalledWith("D1", { "custom-quipulo-pri": "1" }));
        expect(setTags).toHaveBeenCalledWith("D1", ["Work", "Life"]);
        expect(renameTask).toHaveBeenCalledWith("D1", "New title");
        expect(moveToLocation).toHaveBeenCalledWith("D1", { notebookId: "NB2", parentDocId: null });
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).toBeNull());
        await waitFor(() => expect(el.querySelector("[data-quipulo-docbar='pri']")?.textContent).toBe("High"));
    });

    it("dialog edits subtasks from the document task bar: lists existing and adds a new one", async () => {
        const el = mkProtyle();
        let children = [{ id: "C1", title: "Subtask one" }];
        const childTasks = vi.fn(async () => [...children]);
        const addSubTask = vi.fn(async (_id: string, title: string) => {
            children = [...children, { id: "C2", title }];
        });
        const bar = createTaskBar(deps({
            attrs: async () => ({ "custom-quipulo-task": "1", "custom-quipulo-due": "202610121000" }),
            titleOf: async () => "Main task",
            writeAttrs: async () => undefined,
            childTasks,
            addSubTask,
        }));
        await act(async () => { bar.sync(el, "D1"); });
        await waitFor(() => expect(el.querySelector("[data-quipulo-docbar-edit='due']")).toBeTruthy());
        fireEvent.click(el.querySelector("[data-quipulo-docbar-edit='due']")!);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).not.toBeNull());
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog-child='C1']")?.textContent).toContain("Subtask one"));
        fireEvent.change(document.querySelector("[data-quipulo-task-dialog-subtask-input]")!, { target: { value: "Subtask two" } });
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-subtask-add]")!);
        await waitFor(() => expect(addSubTask).toHaveBeenCalledWith("D1", "Subtask two"));
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog-child='C2']")?.textContent).toContain("Subtask two"));
        expect(childTasks).toHaveBeenCalledWith("D1");
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-close]")!);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).toBeNull());
        bar.remove(el);
        el.remove();
    });

    it("subtask add failure keeps the draft and shows an error without adding a row", async () => {
        const el = mkProtyle();
        const childTasks = vi.fn(async () => [{ id: "C1", title: "Subtask one" }]);
        const addSubTask = vi.fn(async () => { throw new Error("subtask boom"); });
        const bar = createTaskBar(deps({
            attrs: async () => ({ "custom-quipulo-task": "1", "custom-quipulo-due": "202610121000" }),
            titleOf: async () => "Main task",
            writeAttrs: async () => undefined,
            childTasks,
            addSubTask,
        }));
        await act(async () => { bar.sync(el, "D1"); });
        await waitFor(() => expect(el.querySelector("[data-quipulo-docbar-edit='due']")).toBeTruthy());
        fireEvent.click(el.querySelector("[data-quipulo-docbar-edit='due']")!);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog-child='C1']")).not.toBeNull());
        const input = document.querySelector("[data-quipulo-task-dialog-subtask-input]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "Failed subtask" } });
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-subtask-add]")!);
        await waitFor(() => expect(window.document.querySelector("[data-quipulo-task-dialog] [role='alert']")?.textContent).toContain("subtask boom"));
        expect(input.value).toBe("Failed subtask");
        expect(document.querySelectorAll("[data-quipulo-task-dialog-child]")).toHaveLength(1);
        expect(addSubTask).toHaveBeenCalledWith("D1", "Failed subtask");
        bar.remove(el);
        el.remove();
    });

    it("save failure: dialog stays open showing the error, summary unchanged", async () => {
        const el = mkProtyle();
        const writeAttrs = vi.fn(async () => { throw new Error("disk full"); });
        const bar = createTaskBar(deps({
            attrs: async () => ({ "custom-quipulo-task": "1", "custom-quipulo-pri": "2" }),
            titleOf: async () => "Task title",
            writeAttrs,
        }));
        await act(async () => { bar.sync(el, "D1"); });
        await waitFor(() => expect(el.querySelector("[data-quipulo-docbar='pri']")?.textContent).toBe("Medium"));
        fireEvent.click(el.querySelector("[data-quipulo-docbar-edit='pri']")!);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).not.toBeNull());
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-pri='high']")!);
        const saveBtn = document.querySelector("[data-quipulo-task-dialog-save]") as HTMLButtonElement;
        await waitFor(() => expect(saveBtn.disabled).toBe(false));
        await act(async () => {
            fireEvent.click(saveBtn);
        });
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog-error]")?.textContent).toContain("disk full"));
        expect(document.querySelector("[data-quipulo-task-dialog]")).not.toBeNull();
        expect(el.querySelector("[data-quipulo-docbar='pri']")?.textContent).toBe("Medium");
    });
});

describe("task info bar · local optimistic feedback", () => {
    it("checkbox flips to done immediately while the write is pending, then rolls back on failure", async () => {
        const el = mkProtyle();
        let rejectToggle!: (e: Error) => void;
        const pending = new Promise<void>((_resolve, reject) => { rejectToggle = reject; });
        const toggleDone = vi.fn(async () => { await pending; });
        const bar = createTaskBar(deps({ toggleDone, nowStamp: () => "202610121200" }));
        await act(async () => { bar.sync(el, "D1"); });
        await waitFor(() => expect(el.querySelector("[data-quipulo-docbar='check']")).toBeTruthy());

        fireEvent.click(el.querySelector("[data-quipulo-docbar='check']")!);
        await waitFor(() => expect(el.querySelector(".quipulo-docbar")?.getAttribute("data-state")).toBe("done"));

        await act(async () => {
            rejectToggle(new Error("write failed"));
            await Promise.resolve();
        });
        await waitFor(() => expect(el.querySelector(".quipulo-docbar")?.getAttribute("data-state")).toBe("open"));
    });
});
