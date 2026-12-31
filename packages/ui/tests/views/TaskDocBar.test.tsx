// @vitest-environment happy-dom
import type { TaskDocBarProps } from "../../src/views/TaskDocBar";
import { ATTR } from "@quipulo/core/model/attrs";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { color } from "../../src/theme/tokens";
import { TaskDocBar } from "../../src/views/TaskDocBar";

/**
 * Info bar at top of task document — only tests "what shows, what buttons are wired to".
 *
 * Text deliberately reuses panel/list pure functions (panelFormat), so this asserts **the same wording**:
 * list row, task editor dialog, and doc info bar must show the same "Today 09:00", "High", "@Inbox".
 */
afterEach(cleanup);

const TODAY = "20261012";
const attrs = (over: Record<string, string> = {}) => ({ "custom-quipulo-task": "1", ...over });
const FULL = attrs({
    [ATTR.due]: "202610121000",
    [ATTR.pri]: "2",
    [ATTR.list]: "Life",
    [ATTR.repeat]: "FREQ=DAILY",
    [ATTR.remind]: "202610120800",
});

describe("task document info bar", () => {
    it("default (task marker only): checkbox unchecked, description empty, no extra nav buttons", () => {
        const { container } = render(
            <TaskDocBar attrs={attrs()} today={TODAY} onToggleDone={() => undefined} />,
        );
        // ★ checkbox carries both "this is a task" and "done" (more general than a label)
        const box = container.querySelector("[data-quipulo-docbar=\"check\"]")!;
        expect(box.getAttribute("aria-pressed")).toBe("false");
        expect(box.getAttribute("data-checked")).toBeNull();
        expect(container.textContent).toContain("No date, list, or reminder yet");
        // ★ don't add "back to task": task tab is right there, that entry is redundant (user decision to remove)
        expect(container.querySelector("[data-quipulo-docbar=\"back\"]")).toBeNull();
        expect(container.querySelectorAll("button, a")).toHaveLength(1);
    });

    it("with date/priority/list/repeat/reminder → same wording as list", () => {
        const { container } = render(
            <TaskDocBar
                attrs={attrs({
                    "custom-quipulo-due": "20261012",
                    "custom-quipulo-pri": "1",
                    "custom-quipulo-list": "Life",
                    "custom-quipulo-repeat": "FREQ=DAILY",
                    "custom-quipulo-remind": "202610120900",
                })}
                today={TODAY}
                onToggleDone={() => undefined}
            />,
        );
        expect(container.querySelector("[data-quipulo-docbar=\"due\"]")!.textContent).toContain("Today");
        expect(container.querySelector("[data-quipulo-docbar=\"pri\"]")!.textContent).toBe("High");
        expect(container.querySelector("[data-quipulo-docbar=\"list\"]")!.textContent).toBe("@Life");
        expect(container.querySelector("[data-quipulo-docbar=\"repeat\"]")!.textContent).toContain("↻");
        expect(container.querySelector("[data-quipulo-docbar=\"remind\"]")!.textContent).toContain("🔔");
    });

    it("completed → checkbox checked, date struck through, state becomes done", () => {
        const { container } = render(
            <TaskDocBar
                attrs={attrs({ "custom-quipulo-due": "20260101", "custom-quipulo-done": "20260102" })}
                today={TODAY}
                onToggleDone={() => undefined}
            />,
        );
        const box = container.querySelector("[data-quipulo-docbar=\"check\"]")!;
        expect(box.getAttribute("aria-pressed")).toBe("true");
        expect(box.getAttribute("data-checked")).toBe("1");
        expect(container.querySelector(".quipulo-docbar")!.getAttribute("data-state")).toBe("done");
        // after completion shouldn't still say "today", should state completion date; and no extra ✓ (checkbox already has one)
        const text = container.querySelector("[data-quipulo-docbar=\"due\"]")!.textContent;
        expect(text).toContain("Completed 01-02");
        expect(text).not.toContain("✓");
        expect(text).not.toContain("Overdue");
    });

    it("overdue → date uses danger color (same criterion as list)", () => {
        const { container } = render(
            <TaskDocBar
                attrs={attrs({ "custom-quipulo-due": "20260101" })}
                today={TODAY}
                onToggleDone={() => undefined}
            />,
        );
        // assert "uses dangerText color" rather than literal, so token changes don't false-fail
        const due = container.querySelector("[data-quipulo-docbar=\"due\"]")!;
        expect(due.getAttribute("style")).toContain(color.dangerText);
        expect(due.getAttribute("style")).toContain("600");
        // text also matches list criterion (list uses "Overdue · …")
        expect(due.textContent).toContain("Overdue ·");
    });

    it("with subtasks → shows ⤷ done/total; completion color when all done", () => {
        const { container } = render(
            <TaskDocBar attrs={attrs()} today={TODAY} childProgress={{ done: 1, total: 3 }} onToggleDone={() => undefined} />,
        );
        const el = container.querySelector("[data-quipulo-docbar=\"child\"]")!;
        expect(el.textContent).toContain("1/3");
        expect(el.getAttribute("title")).toContain("subtasks");
        cleanup();
        const all = render(
            <TaskDocBar attrs={attrs()} today={TODAY} childProgress={{ done: 3, total: 3 }} onToggleDone={() => undefined} />,
        );
        expect(all.container.querySelector("[data-quipulo-docbar=\"child\"]")!.getAttribute("style")).toContain(color.chartDone);
    });

    it("no subtasks → no placeholder (every inch of this row should carry information)", () => {
        const { container } = render(
            <TaskDocBar attrs={attrs()} today={TODAY} childProgress={{ done: 0, total: 0 }} onToggleDone={() => undefined} />,
        );
        expect(container.querySelector("[data-quipulo-docbar=\"child\"]")).toBeNull();
    });

    it("checkbox wired to right callback", () => {
        const onToggleDone = vi.fn();
        const { container } = render(
            <TaskDocBar attrs={attrs()} today={TODAY} onToggleDone={onToggleDone} />,
        );
        (container.querySelector("[data-quipulo-docbar=\"check\"]") as HTMLElement).click();
        expect(onToggleDone).toHaveBeenCalledTimes(1);
    });
});

describe("task document info bar · abandoned restore", () => {
    it("shows a restore action for an abandoned task and calls onRestore", async () => {
        const onRestore = vi.fn(async () => {});
        const { container } = render(
            <TaskDocBar attrs={attrs({ [ATTR.abandoned]: "1" })} today={TODAY} onToggleDone={() => undefined} onRestore={onRestore} />,
        );
        const button = container.querySelector("[data-quipulo-docbar=\"restore\"]") as HTMLButtonElement;
        expect(button).toBeTruthy();
        fireEvent.click(button);
        await waitFor(() => expect(onRestore).toHaveBeenCalledTimes(1));
    });
});

describe("task document info bar · single editor dialog entry", () => {
    const editable = (over: Partial<TaskDocBarProps> = {}) => render(
        <TaskDocBar
            attrs={FULL}
            title="Write report"
            today={TODAY}
            tags={["Work"]}
            onToggleDone={() => undefined}
            onSave={async () => undefined}
            {...over}
        />,
    );

    it("field summary becomes editor-entry buttons, row ends with 'Edit task'; read-only mode hides them", () => {
        const { container } = editable();
        for (const field of ["due", "pri", "list", "repeat", "remind", "tags"]) {
            const el = container.querySelector(`[data-quipulo-docbar-edit="${field}"]`);
            expect(el?.tagName).toBe("BUTTON");
            expect(el?.getAttribute("aria-haspopup")).toBe("dialog");
            expect(el?.getAttribute("aria-label")).toContain("Edit");
        }
        expect(container.querySelector("[data-quipulo-docbar-edit-btn]")?.textContent).toBe("Edit task");
        expect(container.querySelector("[data-quipulo-docbar-add]")).toBeNull();
        cleanup();
        const readOnly = render(
            <TaskDocBar attrs={FULL} today={TODAY} onToggleDone={() => undefined} />,
        );
        expect(readOnly.container.querySelector("[data-quipulo-docbar-edit]")).toBeNull();
        expect(readOnly.container.querySelector("[data-quipulo-docbar-edit-btn]")).toBeNull();
    });

    it("clicking field opens same full editor dialog focused on that field; clicking 'Edit task' opens focused on title", async () => {
        const { container } = editable();
        fireEvent.click(container.querySelector("[data-quipulo-docbar-edit='pri']")!);
        const dialog = document.querySelector("[data-quipulo-task-dialog]") as HTMLElement;
        expect(dialog).not.toBeNull();
        expect(dialog.closest(".quipulo-docbar")).toBeNull();
        expect((dialog.querySelector("[data-quipulo-task-dialog-title]") as HTMLInputElement).value).toBe("Write report");
        await waitFor(() => expect(document.activeElement?.getAttribute("data-quipulo-task-dialog-pri")).toBe("high"));
        fireEvent.click(dialog.querySelector("[data-quipulo-task-dialog-close]")!);
        expect(document.querySelector("[data-quipulo-task-dialog]")).toBeNull();

        fireEvent.click(container.querySelector("[data-quipulo-docbar-edit-btn]")!);
        await waitFor(() => {
            expect(document.activeElement?.getAttribute("data-quipulo-task-dialog-title")).toBe("1");
        });
    });

    it("empty task shows only summary hint + Edit task button", () => {
        const { container } = editable({ attrs: attrs(), tags: [] });
        expect(container.textContent).toContain("No date, list, or reminder yet");
        expect(container.querySelector("[data-quipulo-docbar-edit-btn]")).not.toBeNull();
        expect(container.querySelector("[data-quipulo-docbar-edit]")).toBeNull();
    });

    it("completed task can still open editor dialog (from Edit task button)", () => {
        const { container } = editable({ attrs: attrs({ "custom-quipulo-done": "202610120930" }) });
        expect(container.querySelector("[data-quipulo-docbar='due']")?.textContent).toContain("Completed");
        expect(container.querySelector("[data-quipulo-docbar-edit-btn]")).not.toBeNull();
    });
});
