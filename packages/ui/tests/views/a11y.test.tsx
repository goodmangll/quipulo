// @vitest-environment happy-dom
import { ATTR } from "@quipulo/core/model/attrs";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskCreateDialog } from "../../src/views/TaskCreateDialog";
import { TaskDocBar } from "../../src/views/TaskDocBar";
import { TaskEditorDialog } from "../../src/views/TaskEditorDialog";

afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
});

function accessibleName(el: HTMLElement): string {
    return (el.getAttribute("aria-label") ?? el.getAttribute("title") ?? el.textContent ?? "").trim();
}

function assertNoUnnamed(root: ParentNode): void {
    for (const el of root.querySelectorAll<HTMLElement>("button, input, select, textarea")) {
        if (el.closest("label")) {
            continue;
        }
        if (el.getAttribute("type") === "hidden") {
            continue;
        }
        expect(accessibleName(el), `${el.tagName} without accessible name: ${el.outerHTML.slice(0, 100)}`).not.toBe("");
    }
}

describe("accessibility structure audit", () => {
    it("all interactive controls in task editor dialog have accessible names", () => {
        render(
            <TaskEditorDialog
                attrs={{ [ATTR.task]: "1" }}
                title="Task"
                today="20261012"
                tags={[]}
                onSave={async () => undefined}
                onClose={() => undefined}
            />,
        );
        assertNoUnnamed(document);
    });

    it("task doc info bar and calendar quick create have no unnamed interactive controls", () => {
        const { container } = render(
            <TaskDocBar attrs={{ [ATTR.task]: "1" }} title="Task" today="20261012"
                onToggleDone={() => undefined} onSave={async () => undefined} />,
        );
        assertNoUnnamed(container);
        cleanup();
        render(
            <TaskCreateDialog
                today="20261012"
                anchor={{ x: 10, y: 10 }}
                defaultDay="20261012"
                title="Task"
                onTitleChange={vi.fn()}
                fields={{ start: "202610120900", due: "202610120930", priority: "none", list: "", repeat: "", tags: [] }}
                hint=""
                onPatchFields={vi.fn()}
                lists={[]}
                onSubmit={vi.fn()}
                onCancel={vi.fn()}
            />,
        );
        assertNoUnnamed(document);
    });
});
