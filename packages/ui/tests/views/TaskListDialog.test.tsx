// @vitest-environment happy-dom
import type { ViewHost } from "../../src/views/host";
import type { ViewTask } from "../../src/views/model";
import { ATTR } from "@quipulo/core/model/attrs";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskList } from "../../src/views/TaskList";

afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
});

const TODAY = "20261012";
const TASK: ViewTask = {
    id: "T1", title: "Old title", due: TODAY, start: null, day: TODAY,
    priority: "none", list: "", repeat: null, hasReminder: false,
    path: "/Old title", done: null, pinned: false, tags: [],
    isToday: true, overdue: false,
};

function makeHost(): ViewHost {
    return {
        lists: vi.fn(async () => ["Work"]),
        attrsOf: vi.fn(async () => ({ [ATTR.task]: "1", [ATTR.due]: TODAY })),
        writeAttrs: vi.fn(async () => {}),
        renameTask: vi.fn(async () => {}),
        setTags: vi.fn(async () => {}),
        notebooks: vi.fn(async () => []),
        locationOf: vi.fn(async () => null),
        childTasks: vi.fn(async () => []),
        addSubTask: vi.fn(async () => {}),
        openDetail: vi.fn(),
    } as unknown as ViewHost;
}

describe("task list · unified task editor dialog", () => {
    it("clicking row opens TaskEditorDialog; saving writes attrs / title once and refreshes list", async () => {
        const host = makeHost();
        const onChanged = vi.fn();
        const { container } = render(
            <TaskList
                view="today"
                tasks={[TASK]}
                today={TODAY}
                host={host}
                onChanged={onChanged}
                onCreate={() => undefined}
                onToggleDone={() => undefined}
            />,
        );
        expect(container.querySelector("[data-quipulo-row-editor]")).toBeNull();
        fireEvent.click(container.querySelector("[data-quipulo-row-head='T1']")!);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).not.toBeNull());
        expect(host.attrsOf).toHaveBeenCalledWith("T1");
        fireEvent.change(document.querySelector("[data-quipulo-task-dialog-title]")!, { target: { value: "New title" } });
        fireEvent.click(document.querySelector("[data-quipulo-task-dialog-pri='high']")!);
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-task-dialog-save]")!);
        });
        await waitFor(() => expect(host.writeAttrs).toHaveBeenCalledWith("T1", { [ATTR.pri]: "1" }));
        expect(host.renameTask).toHaveBeenCalledWith("T1", "New title");
        expect(onChanged).toHaveBeenCalled();
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).toBeNull());
    });
});

describe("task list · responsive row layout", () => {
    it("centers the smart-list content column at 880px including quick add and rows", () => {
        const host = makeHost();
        const { container } = render(
            <TaskList
                view="today"
                tasks={[TASK]}
                today={TODAY}
                host={host}
                onChanged={() => undefined}
                onCreate={() => undefined}
                onToggleDone={() => undefined}
            />,
        );
        const column = container.querySelector("[data-quipulo-list-column='1']") as HTMLElement;
        expect(column).toBeTruthy();
        expect(column.style.maxWidth).toBe("880px");
        expect(column.parentElement?.style.alignItems).toBe("center");
        expect(column.querySelector("[data-quipulo-new]")).toBeTruthy();
        expect(column.querySelector("[data-quipulo-row-head='T1']")).toBeTruthy();
    });

    it("switches between wide and stacked rows using the list container width", () => {
        let callback: ResizeObserverCallback | null = null;
        class FakeResizeObserver {
            constructor(cb: ResizeObserverCallback) { callback = cb; }
            observe(): void {}
            unobserve(): void {}
            disconnect(): void {}
        }
        vi.stubGlobal("ResizeObserver", FakeResizeObserver);
        try {
            const host = makeHost();
            const { container } = render(
                <TaskList
                    view="today"
                    tasks={[TASK]}
                    today={TODAY}
                    host={host}
                    onChanged={() => undefined}
                    onCreate={() => undefined}
                    onToggleDone={() => undefined}
                />,
            );
            const layout = (): string | null => container.querySelector("[data-quipulo-row-layout]")?.getAttribute("data-quipulo-row-layout") ?? null;
            act(() => {
                callback?.([{ contentRect: { width: 500 } } as ResizeObserverEntry], {} as ResizeObserver);
            });
            expect(layout()).toBe("stacked");
            act(() => {
                callback?.([{ contentRect: { width: 900 } } as ResizeObserverEntry], {} as ResizeObserver);
            });
            expect(layout()).toBe("wide");
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
