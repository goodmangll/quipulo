// @vitest-environment happy-dom
import { cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dismissActionToast, showActionToast } from "../../src/views/ActionToast";

afterEach(() => {
    dismissActionToast();
    cleanup();
    document.body.innerHTML = "";
});

describe("ActionToast · stacking", () => {
    it("keeps an earlier delete undo toast when a save toast appears, and undo removes only its own toast", () => {
        const undoDelete = vi.fn();
        showActionToast("Deleted Tomorrow Task 4", "Undo", undoDelete, 5000);
        showActionToast("Saved", "Undo", vi.fn(), 6000);

        const toasts = [...document.querySelectorAll<HTMLElement>("[data-quipulo-action-toast]")];
        expect(toasts.map(t => t.textContent)).toEqual(["Deleted Tomorrow Task 4Undo", "SavedUndo"]);

        fireEvent.click(toasts[0].querySelector("button")!);
        expect(undoDelete).toHaveBeenCalledTimes(1);
        const remaining = [...document.querySelectorAll<HTMLElement>("[data-quipulo-action-toast]")];
        expect(remaining.map(t => t.textContent)).toEqual(["SavedUndo"]);
    });

    it("each toast removes itself on timeout; dismissActionToast clears all", () => {
        vi.useFakeTimers();
        try {
            showActionToast("First toast", "Undo", vi.fn(), 1000);
            showActionToast("Second toast", undefined, undefined, 3000);
            vi.advanceTimersByTime(1000);
            expect([...document.querySelectorAll("[data-quipulo-action-toast]")].map(t => t.textContent)).toEqual(["Second toast"]);
            dismissActionToast();
            expect(document.querySelectorAll("[data-quipulo-action-toast]").length).toBe(0);
            expect(document.querySelector("[data-quipulo-action-toast-stack]")).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });
});
