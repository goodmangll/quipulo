// @vitest-environment happy-dom
import type { ViewTask } from "../../src/views/model";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RowMenu } from "../../src/views/RowMenu";

/**
 * Behavior of the "⋯" menu (content and action dispatch have separate pure-function tests in rowMenu / rowMenuActions).
 *
 * This pins the three things most likely to break on device and hardest to attribute:
 *   1. popover really mounts on `body` (otherwise SiYuan overflow containers clip it);
 *   2. keyboard path (↑↓ move, Esc returns focus) — returning focus determines whether keyboard users get thrown to top of page;
 *   3. submenu swaps content **in place** (not a second floating layer, which would always be clipped in a 260–320px dock).
 */
afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
});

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

/** On device "⋯" is a button in the row — mirrored here because positioning and focus return anchor on it */
function setup(over: Partial<ViewTask> = {}, lists: string[] = ["Work", "Life"]) {
    const anchor = document.createElement("button");
    anchor.setAttribute("data-quipulo-row-more", "t1");
    document.body.appendChild(anchor);
    const onClose = vi.fn();
    const onPick = vi.fn();
    const view = render(
        <RowMenu task={task(over)} lists={lists} anchor={anchor}
            onClose={onClose} onPick={onPick} />,
    );
    const menu = (): HTMLElement => document.querySelector("[data-quipulo-row-menu]")!;
    const item = (id: string): HTMLElement | null => document.querySelector(`[data-quipulo-menu-item="${id}"]`);
    return { anchor, onClose, onPick, view, menu, item };
}

describe("RowMenu · structure", () => {
    it("★ only the actions group remains — fields (priority/date) unified into task editor, no second copy in menu", () => {
        const { menu } = setup();
        expect(menu().getAttribute("role")).toBe("menu");
        expect([...document.querySelectorAll("[data-quipulo-menu-group]")].map(e => e.getAttribute("data-quipulo-menu-group")))
            .toEqual(["act"]);
        expect(document.querySelector("[data-quipulo-menu-item='pri:high']")).toBeNull();
        expect(document.querySelector("[data-quipulo-menu-item='due:today']")).toBeNull();
    });

    it("★ popover mounts on body, not inside render container — otherwise SiYuan overflow containers clip it", () => {
        const { view, menu } = setup();
        expect(view.container.contains(menu())).toBe(false);
        expect(menu().parentElement).toBe(document.body);
    });

    it("multi-value entries (move to list) use menuitemradio + aria-checked (selection not conveyed by color alone)", () => {
        const { item } = setup();
        fireEvent.click(item("act:move")!);
        expect(item("move:Work")!.getAttribute("role")).toBe("menuitemradio");
        expect(item("move:Work")!.getAttribute("aria-checked")).toBe("true");
        expect(item("move:Life")!.getAttribute("aria-checked")).toBe("false");
    });
});

describe("RowMenu · selection", () => {
    it("clicking Pin → hands out this item (parent calls host method)", () => {
        const { item, onPick, onClose } = setup();
        fireEvent.click(item("act:pin")!);
        expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "act:pin" }));
        // menu does **not** close itself — parent decides after action succeeds/fails, so it doesn't vanish before action lands
        expect(onClose).not.toHaveBeenCalled();
    });

    it("clicking Move to list → submenu hands out list name (empty string = Inbox)", () => {
        const { item, onPick } = setup();
        fireEvent.click(item("act:move")!);
        fireEvent.click(item("move:")!);
        expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "move:", value: "" }));
    });
});

describe("RowMenu · keyboard", () => {
    it("focus lands on first item on open (keyboard users don't need another Tab)", () => {
        setup();
        expect(document.activeElement?.getAttribute("data-quipulo-menu-item")).toBe("act:pin");
    });

    it("↓ / ↑ move between items and wrap around", () => {
        const { menu } = setup();
        fireEvent.keyDown(menu(), { key: "ArrowDown" });
        expect(document.activeElement?.getAttribute("data-quipulo-menu-item")).toBe("act:abandon");
        fireEvent.keyDown(menu(), { key: "ArrowUp" });
        fireEvent.keyDown(menu(), { key: "ArrowUp" });
        // going up from first item wraps to last (last item is Delete)
        expect(document.activeElement?.getAttribute("data-quipulo-menu-item")).toBe("act:delete");
    });

    it("★ Esc closes and returns focus to ⋯ — otherwise keyboard users are thrown back to page top", () => {
        const { menu, onClose, anchor } = setup();
        fireEvent.keyDown(menu(), { key: "Escape" });
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(anchor);
    });

    it("Enter activates currently focused item", () => {
        const { menu, onPick } = setup();
        fireEvent.keyDown(menu(), { key: "Enter" });
        expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "act:pin" }));
    });
});

describe("RowMenu · submenu (content swapped in place)", () => {
    it("clicking Move to list → shows Inbox / list names / Back, main items give way", () => {
        const { item } = setup();
        fireEvent.click(item("act:move")!);
        expect(item("move:")).toBeTruthy();
        expect(item("move:Life")).toBeTruthy();
        expect(item("back")).toBeTruthy();
        expect(item("act:pin")).toBeNull();
    });

    it("Esc in submenu goes back one level only, doesn't close whole menu", () => {
        const { item, menu, onClose } = setup();
        fireEvent.click(item("act:move")!);
        fireEvent.keyDown(menu(), { key: "Escape" });
        expect(onClose).not.toHaveBeenCalled();
        expect(item("act:pin")).toBeTruthy();
    });

    it("selecting a list in submenu → hands out list name", () => {
        const { item, onPick } = setup();
        fireEvent.click(item("act:move")!);
        fireEvent.click(item("move:Life")!);
        expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "move:Life", value: "Life" }));
    });
});

describe("RowMenu · closing", () => {
    it("clicking outside menu → closes", () => {
        const { onClose } = setup();
        fireEvent.mouseDown(document.body);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("scrolling list → closes (popover remembers position at open; after scroll it points at another task)", () => {
        const { onClose } = setup();
        window.dispatchEvent(new Event("scroll"));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
