// @vitest-environment happy-dom
import type { TaskStore } from "../../src/store/taskStore";
import type { ViewHost } from "../../src/views/host";
import type { ViewTask } from "../../src/views/model";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskRow } from "../../src/views/TaskRow";

/**
 * Behavior of task row "⋯" at the **row layer**.
 *
 * Why this layer must have tests (previously only `RowMenu` / `rowMenuActions` layers had tests):
 *   · those two layers test "how popover draws", "id → which host method is called";
 *   · the **row layer** tests "is entry there, does click really reach host" —
 *     when this line breaks, symptom is "click does nothing" while code-layer tests are all green (attribution cost seen on device).
 *
 * Covers row menu entry, immediate selection wiring, and keyboard reachability of "⋯".
 */
afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
});

const TODAY = "20261015";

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

/** Fake host: implements only methods this row uses, leaves rest blank (`ViewHost` is too large to pretend-implement) */
function makeHost() {
    const setPriority = vi.fn(async () => {});
    const setPin = vi.fn(async () => {});
    const renameTask = vi.fn(async () => {});
    const addSubTask = vi.fn(async () => {});
    const host = {
        setPriority,
        setPin,
        renameTask,
        addSubTask,
        childTasks: vi.fn(async () => [] as { id: string; title: string }[]),
        body: vi.fn(async () => [] as { id: string; text: string }[]),
        setDue: vi.fn(async () => {}),
        setList: vi.fn(async () => {}),
        setAbandon: vi.fn(async () => {}),
        detach: vi.fn(async () => {}),
        openBlock: vi.fn(),
        removeTask: vi.fn(async () => {}),
        toast: vi.fn(),
        openDetail: vi.fn(),
    };
    return { host: host as unknown as ViewHost, setPriority, setPin, renameTask, addSubTask, toast: host.toast };
}

function setup(over: Partial<ViewTask> = {}, props: { onEdit?: () => void; wide?: boolean; store?: TaskStore } = {}) {
    const { host, setPriority, setPin, renameTask, addSubTask, toast } = makeHost();
    const hostSetAbandon = (host as unknown as { setAbandon: ReturnType<typeof vi.fn> }).setAbandon;
    const setList = (host as unknown as { setList: ReturnType<typeof vi.fn> }).setList;
    const onChanged = vi.fn();
    const onToggleDone = vi.fn();
    const view = render(
        <TaskRow task={task(over)} today={TODAY} host={host}
            onToggleDone={onToggleDone} onChanged={onChanged} lists={["Work", "Life"]}
            onEdit={props.onEdit} wide={props.wide} store={props.store} />,
    );
    const more = (): HTMLElement => view.container.querySelector("[data-quipulo-row-more]")!;
    const head = (): HTMLElement => view.container.querySelector("[data-quipulo-row-head]")!;
    const editor = (): HTMLElement | null => view.container.querySelector("[data-quipulo-row-editor]");
    const menu = (): HTMLElement | null => document.querySelector("[role='menu']");
    const item = (id: string): HTMLElement | null => document.querySelector(`[data-quipulo-menu-item="${id}"]`);
    return { view, more, head, editor, menu, item, setPriority, setPin, setList, setAbandon: hostSetAbandon, renameTask, addSubTask, toast, onChanged, onToggleDone };
}

describe("TaskRow · entry and menu (T8)", () => {
    it("★ menu not rendered by default — dozens of rows per screen; a popover on each would drag scrolling", () => {
        const { menu } = setup();
        expect(menu()).toBeNull();
    });

    it("★ click ⋯ → role=menu appears and aria-expanded follows", async () => {
        const { more, menu } = setup();
        expect(more().getAttribute("aria-expanded")).toBe("false");
        fireEvent.click(more());
        expect(menu()).not.toBeNull();
        expect(menu()!.getAttribute("role")).toBe("menu");
        expect(more().getAttribute("aria-expanded")).toBe("true");
        await waitFor(() => expect(document.querySelector("[data-quipulo-row-menu='t1']")).not.toBeNull());
    });

    it("menu mounts on body (SiYuan overflow containers clip in-row popovers)", () => {
        const { more, menu, view } = setup();
        fireEvent.click(more());
        expect(view.container.contains(menu())).toBe(false);
        expect(menu()!.parentElement).toBe(document.body);
    });

    it("★ clicking a menu item inside the portal does not bubble to the row and open the editor", async () => {
        const onEdit = vi.fn();
        const { more, item, setList } = setup({}, { onEdit });
        fireEvent.click(more());
        fireEvent.click(item("act:move")!);
        expect(item("move:Life")).not.toBeNull();
        expect(onEdit).not.toHaveBeenCalled();
        fireEvent.click(item("move:Life")!);
        await waitFor(() => expect(setList).toHaveBeenCalledWith("t1", "Life"));
        expect(onEdit).not.toHaveBeenCalled();
    });
});

describe("TaskRow · select applies immediately (T9 / T10: row → host wiring)", () => {
    it("★ click Abandon → really calls host.setAbandon and closes menu (menu only has actions, no fields)", async () => {
        const { more, item, setAbandon, menu, onChanged } = setup();
        fireEvent.click(more());
        fireEvent.click(item("act:abandon")!);
        await waitFor(() => expect(setAbandon).toHaveBeenCalledWith("t1", true));
        expect(menu()).toBeNull();
        expect(onChanged).toHaveBeenCalled();
        // ★ fields no longer appear a second time in menu (direct source of "settings everywhere")
        expect(item("pri:high")).toBeNull();
        expect(item("due:today")).toBeNull();
    });

    it("★ click Pin → host.setPin(id, true) (item toggles based on current state)", async () => {
        const { more, item, setPin } = setup({ pinned: false });
        fireEvent.click(more());
        fireEvent.click(item("act:pin")!);
        await waitFor(() => expect(setPin).toHaveBeenCalledWith("t1", true));
    });

    it("clicking again when already pinned → host.setPin(id, false)", async () => {
        const { more, item, setPin } = setup({ pinned: true });
        fireEvent.click(more());
        fireEvent.click(item("act:pin")!);
        await waitFor(() => expect(setPin).toHaveBeenCalledWith("t1", false));
    });

    it("host write failure → must toast (silent swallow shows as 'menu closed, nothing changed')", async () => {
        const { more, item, setPin, toast } = setup();
        setPin.mockRejectedValueOnce(new Error("Kernel disconnected"));
        fireEvent.click(more());
        fireEvent.click(item("act:pin")!);
        await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining("Kernel disconnected")));
    });
});

describe("TaskRow · visibility of ⋯ (T14: keyboard must also reach it)", () => {
    it("★ when not hovered or focused, ⋯ is transparent (opacity 0) but **still in DOM**", () => {
        const { more } = setup();
        expect(more()).toBeTruthy();
        expect(more().style.opacity).toBe("0");
    });

    it("★ keyboard focus on ⋯ → appears (opacity 1 + clickable)", () => {
        const { more } = setup();
        fireEvent.focus(more());
        expect(more().style.opacity).toBe("1");
        expect(more().style.pointerEvents).toBe("auto");
    });

    it("blur after focus → hidden again (no lingering always-visible entry)", () => {
        const { more } = setup();
        fireEvent.focus(more());
        fireEvent.blur(more());
        expect(more().style.opacity).toBe("0");
    });

    it("mouse hover on row → appears (mouse users needn't guess where it is)", () => {
        const { view, more } = setup();
        const row = view.container.querySelector("[data-quipulo-row-head='t1']")!;
        fireEvent.mouseEnter(row);
        expect(more().style.opacity).toBe("1");
        fireEvent.mouseLeave(row);
        expect(more().style.opacity).toBe("0");
    });

    it("⋯ is not tabIndex=-1 — otherwise keyboard users can never reach it", () => {
        const { more } = setup();
        expect(more().getAttribute("tabindex")).not.toBe("-1");
        expect((more() as HTMLButtonElement).disabled).toBe(false);
    });
});

describe("TaskRow · row click opens unified editor dialog", () => {
    it("clicking row body → calls onEdit (no second inline editor)", () => {
        const onEdit = vi.fn();
        const { head, editor } = setup({}, { onEdit });
        expect(editor()).toBeNull();
        fireEvent.click(head());
        expect(onEdit).toHaveBeenCalledTimes(1);
    });

    it("subtask collapse bar still clickable", () => {
        const onToggleCollapse = vi.fn();
        const { container } = render(
            <TaskRow task={task()} today={TODAY} host={makeHost().host} onToggleDone={() => undefined}
                childCount={2} onToggleCollapse={onToggleCollapse} />,
        );
        fireEvent.click(container.querySelector("[data-quipulo-fold]")!);
        expect(onToggleCollapse).toHaveBeenCalledTimes(1);
    });

    it("row head is keyboard reachable: Enter opens the editor", () => {
        const onEdit = vi.fn();
        const { head } = setup({}, { onEdit });
        expect(head().getAttribute("role")).toBe("button");
        expect(head().getAttribute("tabindex")).toBe("0");
        fireEvent.keyDown(head(), { key: "Enter" });
        expect(onEdit).toHaveBeenCalledTimes(1);
    });

    it("placeholder row click does not open editor; title/meta still shown as-is", () => {
        const onEdit = vi.fn();
        const { head, view } = setup({ id: "local:1", title: "New task" }, { onEdit });
        fireEvent.click(head());
        expect(onEdit).not.toHaveBeenCalled();
        expect(view.container.textContent).toContain("New task");
    });
});

describe("TaskRow · responsive layout", () => {
    const LONG_TITLE = "This is a very long task title to verify metadata is not pushed to the next line on wide screens";

    it("wide: title and metadata share one line with metadata right-aligned before actions", () => {
        const { view } = setup({ title: LONG_TITLE, list: "Fitness", priority: "medium" }, { wide: true });
        const container = view.container;
        const head = container.querySelector("[data-quipulo-row-head]") as HTMLElement;
        const main = container.querySelector("[data-quipulo-row-main]") as HTMLElement;
        const title = container.querySelector("[data-quipulo-row-title]") as HTMLElement;
        const meta = container.querySelector("[data-quipulo-row-meta]") as HTMLElement;
        expect(head.getAttribute("data-quipulo-row-layout")).toBe("wide");
        expect(head.style.alignItems).toBe("center");
        expect(main.style.flexDirection).toBe("row");
        expect(meta.style.justifyContent).toBe("flex-end");
        expect(meta.style.maxWidth).toBe("55%");
        expect(title.style.whiteSpace).toBe("nowrap");
        expect(title.style.textOverflow).toBe("ellipsis");
        expect(title.getAttribute("title")).toBe(LONG_TITLE);
        expect(meta.textContent).toContain("@Fitness");
    });

    it("narrow/stacked: metadata falls back below the title and keeps wrapping", () => {
        const { view } = setup({ title: LONG_TITLE, list: "Fitness", priority: "medium" }, { wide: false });
        const container = view.container;
        const head = container.querySelector("[data-quipulo-row-head]") as HTMLElement;
        const main = container.querySelector("[data-quipulo-row-main]") as HTMLElement;
        const title = container.querySelector("[data-quipulo-row-title]") as HTMLElement;
        const meta = container.querySelector("[data-quipulo-row-meta]") as HTMLElement;
        expect(head.getAttribute("data-quipulo-row-layout")).toBe("stacked");
        expect(head.style.alignItems).toBe("flex-start");
        expect(main.style.flexDirection).toBe("column");
        expect(meta.style.justifyContent).toBe("flex-start");
        expect(meta.style.marginTop).toBe("4px");
        expect(title.style.whiteSpace).toBe("");
        expect(title.getAttribute("title")).toBeNull();
    });

    it("row menu writes through the optimistic store instead of refreshing after SQL", async () => {
        const mutate = vi.fn(async (_id: string, _after: ViewTask | null, run: () => Promise<unknown>) => { await run(); });
        const store = { mutate } as unknown as TaskStore;
        const { more, item, setList, onChanged } = setup({}, { store });
        fireEvent.click(more());
        fireEvent.click(item("act:move")!);
        fireEvent.click(item("move:Life")!);
        await waitFor(() => expect(setList).toHaveBeenCalledWith("t1", "Life"));
        expect(mutate).toHaveBeenCalledWith(
            "t1",
            expect.objectContaining({ list: "Life" }),
            expect.any(Function),
            { rethrow: true },
        );
        expect(onChanged).not.toHaveBeenCalled();
    });

    it("wide layout without metadata renders no empty metadata wrapper", () => {
        const { view } = setup({ title: "Title only", list: "" }, { wide: true });
        const container = view.container;
        expect(container.querySelector("[data-quipulo-row-meta]")).toBeNull();
        expect(container.querySelector("[data-quipulo-row-main]")?.textContent).toContain("Title only");
    });
});
