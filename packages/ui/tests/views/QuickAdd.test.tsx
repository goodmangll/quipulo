// @vitest-environment happy-dom
/**
 * Behavior of "one-line create" from the list view.
 *
 * Lists and calendar now open the same TaskCreateDialog; this file pins the list path:
 * the trigger opens the dialog, parsed title syntax and explicit fields reach `createTask`,
 * and the preview line stays in sync with the outcome.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { ViewHost, ViewId } from "../../src/views/host";
import type { ViewTask } from "../../src/views/model";
import { parseQuickAdd } from "@quipulo/core/model/quickAdd";
import { enI18n } from "@quipulo/i18n";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { previewLine } from "../../src/views/quickPreview";
import { TaskList } from "../../src/views/TaskList";

afterEach(cleanup);

const TODAY = "20261012"; // Monday

function dayOffset(n: number): string {
    const d = new Date(2026, 9, 12 + n);
    const p = (x: number) => String(x).padStart(2, "0");
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function makeHost(): ViewHost & { created: () => unknown } {
    const calls: unknown[] = [];
    const host = {
        created: () => calls[calls.length - 1],
        today: () => TODAY,
        nowStamp: () => `${TODAY}2300`,
        load: vi.fn(async () => [] as ViewTask[]),
        loadWithCounts: vi.fn(async () => ({ items: [] as ViewTask[], counts: { inbox: 0, today: 0, tomorrow: 0, done: 0 } })),
        counts: vi.fn(),
        lists: vi.fn(async () => [] as string[]),
        listsWithCounts: vi.fn(async () => [] as { name: string; count: number }[]),
        loadRange: vi.fn(async () => [] as ViewTask[]),
        trends: vi.fn(async () => []),
        distributions: vi.fn(async () => ({ byList: [], byPriority: [] })),
        toggleDone: vi.fn(async () => {}),
        openBlock: vi.fn(),
        openDetail: vi.fn(),
        setDue: vi.fn(async () => {}),
        setPriority: vi.fn(async () => {}),
        setList: vi.fn(async () => {}),
        createTask: vi.fn(async (input: unknown) => { calls.push(input); return "NEW1"; }),
        childTasks: vi.fn(async () => []),
        addSubTask: vi.fn(async () => {}),
        linkToParent: vi.fn(async () => {}),
        detach: vi.fn(async () => {}),
        renameTask: vi.fn(async () => {}),
        setTags: vi.fn(async () => {}),
    } as unknown as ViewHost & { created: () => unknown };
    return host;
}

function renderList(
    host: ViewHost,
    view: ViewId = "today",
    onCreate: (input: NewTask) => Promise<boolean> | void = (input) => { void host.createTask(input); },
): HTMLInputElement {
    render(
        <TaskList view={view} tasks={[]} today={TODAY} host={host}
            onChanged={() => {}} onCreate={onCreate} onToggleDone={() => {}} />,
    );
    return document.querySelector("[data-quipulo-new]") as HTMLInputElement;
}

function openCreate(trigger: HTMLInputElement): HTMLInputElement {
    fireEvent.click(trigger);
    return document.querySelector("[data-quipulo-new-day]") as HTMLInputElement;
}

function submitInOpen(text: string): void {
    const input = document.querySelector("[data-quipulo-new-day]") as HTMLInputElement;
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: "Enter" });
}

function submit(trigger: HTMLInputElement, text: string): void {
    openCreate(trigger);
    submitInOpen(text);
}

describe("one-line create · from dialog to createTask", () => {
    it("whole sentence passed through: title / date / priority / list / repeat / tags", () => {
        const host = makeHost();
        submit(renderList(host, "inbox"), "Write report *明天9点 !高 ~Work ^每周 #Q4");
        expect(host.created()).toEqual({
            title: "Write report",
            start: `${dayOffset(1)}0900`,
            due: `${dayOffset(1)}0930`,
            priority: "high",
            list: "Work",
            // ★ "^weekly" locks the anchor weekday (TODAY is Monday → BYDAY=MO), same as panel presets
            repeat: "FREQ=WEEKLY;BYDAY=MO",
            tags: ["Q4"],
        });
    });

    it("★ user-typed date overrides list default (typing *next Monday in Today list)", () => {
        const host = makeHost();
        submit(renderList(host, "today"), "Team sync *下周一");
        expect(host.created()).toMatchObject({ title: "Team sync", due: dayOffset(7) });
    });

    it("without typed date uses list default (today / tomorrow)", () => {
        const today = makeHost();
        submit(renderList(today, "today"), "Pay rent");
        expect(today.created()).toMatchObject({ title: "Pay rent", due: TODAY });

        cleanup();
        const tomorrow = makeHost();
        submit(renderList(tomorrow, "tomorrow"), "Pay rent");
        expect(tomorrow.created()).toMatchObject({ title: "Pay rent", due: dayOffset(1) });
    });

    it("next 7 days gets a default date that stays inside the view", () => {
        const host = makeHost();
        submit(renderList(host, "next7"), "Next week plan");
        expect(host.created()).toMatchObject({ title: "Next week plan", due: dayOffset(1) });
    });

    it("Completed view does not render a create input", () => {
        const host = makeHost();
        render(
            <TaskList view="done" tasks={[]} today={TODAY} host={host}
                onChanged={() => {}} onCreate={() => {}} onToggleDone={() => {}} />,
        );
        expect(document.querySelector("[data-quipulo-new]")).toBeNull();
    });

    it("★ inbox gets no default date (inbox means unscheduled)", () => {
        const host = makeHost();
        submit(renderList(host, "inbox"), "Buy milk");
        expect(host.created()).toMatchObject({ title: "Buy milk", due: null });
    });

    it("whitespace only creates no task", () => {
        const host = makeHost();
        submit(renderList(host), "   ");
        expect(host.createTask).not.toHaveBeenCalled();
    });

    it("dialog closes after Enter (can be opened again for the next task)", () => {
        const host = makeHost();
        const trigger = renderList(host, "inbox");
        submit(trigger, "Buy milk");
        expect(trigger.value).toBe("");
        expect(document.querySelector("[data-quipulo-new-day]")).toBe(null);
    });

    it("Escape cancels without creating", () => {
        const host = makeHost();
        const trigger = renderList(host, "inbox");
        const input = openCreate(trigger);
        fireEvent.change(input, { target: { value: "Cancel" } });
        fireEvent.keyDown(input, { key: "Escape" });
        expect(document.querySelector("[data-quipulo-new-day]")).toBe(null);
        expect(host.createTask).not.toHaveBeenCalled();
    });

    it("★ no priority written = none (no attr), not \"keep as is\"", () => {
        const host = makeHost();
        submit(renderList(host), "Buy milk");
        expect(host.created()).toMatchObject({ priority: "none" });
    });

    it("★ \"tomorrow\" in title is not eaten (without * it is not a date)", () => {
        const host = makeHost();
        submit(renderList(host, "inbox"), "Confirm tomorrow meeting time");
        expect(host.created()).toEqual({
            title: "Confirm tomorrow meeting time", start: null, due: null, priority: "none",
            list: undefined, repeat: undefined, tags: undefined,
        });
    });
});

describe("one-line create · preview line below title", () => {
    it("★ parsed segments shown live (silent misinterpretation is the costliest failure here)", () => {
        const trigger = renderList(makeHost(), "inbox");
        const input = openCreate(trigger);
        fireEvent.change(input, { target: { value: "Write report *明天9点 !高 ~Work" } });
        const preview = document.querySelector("[data-quipulo-new-preview]")?.textContent ?? "";
        expect(preview).toContain("Tomorrow 09:00");
        expect(preview).toContain("Priority: High");
        expect(preview).toContain("Work");
    });

    it("nothing typed shows no preview row (no wasted blank line)", () => {
        const trigger = renderList(makeHost(), "inbox");
        openCreate(trigger);
        expect(document.querySelector("[data-quipulo-new-preview]")).toBe(null);
    });

    it("list default date appears in preview (auto-added) while typed date replaces it", () => {
        const trigger = renderList(makeHost(), "today");
        const input = openCreate(trigger);
        fireEvent.change(input, { target: { value: "Pay rent" } });
        expect(document.querySelector("[data-quipulo-new-preview]")?.textContent).toContain("Today");
        fireEvent.change(input, { target: { value: "Pay rent *明天" } });
        expect(document.querySelector("[data-quipulo-new-preview]")?.textContent).toContain("Tomorrow");
    });

    it("previewLine keeps fallback date behavior (shared with calendar)", () => {
        expect(previewLine(parseQuickAdd("Pay rent", new Date(2026, 9, 12)), TODAY, TODAY, enI18n)).toContain("Today");
        expect(previewLine(parseQuickAdd("Pay rent *明天", new Date(2026, 9, 12)), TODAY, TODAY, enI18n)).toContain("Tomorrow");
    });

    it("placeholder teaches syntax (no need to memorize docs)", () => {
        const input = renderList(makeHost(), "inbox");
        expect(input.placeholder).toContain("*");
        expect(input.placeholder).toContain("!");
        expect(input.placeholder).toContain("~");
    });

    it("trigger has accessible name", () => {
        expect(renderList(makeHost(), "inbox").getAttribute("aria-label")).toBe("New task");
    });
});

describe("one-line create · optimistic insert wiring", () => {
    it("parsed NewTask passed straight to onCreate (production path uses TabApp placeholder then kernel)", () => {
        const host = makeHost();
        const onCreate = vi.fn();
        const input = renderList(host, "today", onCreate);
        submit(input, "Pay rent");
        expect(host.createTask).not.toHaveBeenCalled();
        expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ title: "Pay rent", due: TODAY }));
    });
});

describe("quick add · per-task location picker", () => {
    function hostWithLocation() {
        const host = makeHost();
        const base = host as unknown as Record<string, unknown>;
        base.notebooks = vi.fn(async () => [{ id: "NB1", name: "Tasks" }, { id: "NB2", name: "Archive" }]);
        base.documents = vi.fn(async (nb: string) => nb === "NB1"
            ? [{ id: "P1", title: "Project", hpath: "/Project" }, { id: "P2", title: "Plan", hpath: "/Plan" }]
            : [{ id: "Q1", title: "Archive doc", hpath: "/Archive doc" }]);
        base.defaultLocation = vi.fn(async () => ({ notebookId: "NB1", parentDocId: "P1" }));
        return host;
    }

    it("prefills the default location, marks it Default, and searches to override the parent document", async () => {
        const host = hostWithLocation();
        const trigger = renderList(host);
        openCreate(trigger);
        const location = () => document.querySelector("[data-quipulo-control='new-location']");
        await waitFor(() => expect(location()?.textContent).toContain("/Project"));
        expect(location()?.textContent).toContain("Tasks");
        expect(document.querySelector("[data-quipulo-location-default]")?.textContent).toBe("Default");
        fireEvent.click(location()!);
        const search = document.querySelector("[data-quipulo-location-search]") as HTMLInputElement;
        expect(search).toBeTruthy();
        fireEvent.change(search, { target: { value: "Plan" } });
        expect(document.querySelector("[data-quipulo-option='P1']")).toBeNull();
        fireEvent.click(document.querySelector("[data-quipulo-option='P2']")!);
        await waitFor(() => expect(location()?.textContent).toContain("/Plan"));
        expect(document.querySelector("[data-quipulo-location-default]")).toBeNull();
        submitInOpen("Write proposal");
        expect(host.created()).toMatchObject({ title: "Write proposal", notebook: "NB1", parentDocId: "P2" });
    });

    it("unchanged defaults send no location fields; switching notebook resets parent to root", async () => {
        const host = hostWithLocation();
        const trigger = renderList(host);
        const location = () => document.querySelector("[data-quipulo-control='new-location']");
        openCreate(trigger);
        await waitFor(() => expect(location()?.textContent).toContain("/Project"));
        submitInOpen("Follow defaults");
        const first = host.created() as Record<string, unknown>;
        expect(first).not.toHaveProperty("notebook");
        expect(first).not.toHaveProperty("parentDocId");

        openCreate(trigger);
        await waitFor(() => expect(location()?.textContent).toContain("/Project"));
        fireEvent.click(location()!);
        fireEvent.click(document.querySelector("[data-quipulo-location-notebook-toggle]")!);
        expect(document.querySelectorAll("[data-quipulo-notebook-option]").length).toBe(3);
        fireEvent.click(document.querySelector("[data-quipulo-notebook-option='NB2']")!);
        await waitFor(() => expect(document.querySelector("[data-quipulo-location-reset-notice]")?.textContent).toContain("reset to root"));
        await waitFor(() => expect(location()?.textContent).toContain("Archive"));
        expect(location()?.textContent).toContain("Notebook root");
        await waitFor(() => expect(document.querySelector("[data-quipulo-option='__empty']")).toBeTruthy());
        fireEvent.click(document.querySelector("[data-quipulo-option='__empty']")!);
        submitInOpen("Archive task");
        expect(host.created()).toMatchObject({ title: "Archive task", notebook: "NB2", parentDocId: null });
    });
});

describe("one-line create · failure keeps the draft", () => {
    it("reopens the create dialog with the typed draft when create resolves false", async () => {
        const host = makeHost();
        const onCreate = vi.fn(async () => false);
        const trigger = renderList(host, "inbox", onCreate);
        openCreate(trigger);
        submitInOpen("Keep draft");
        await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(document.querySelector("[data-quipulo-new-day]")).not.toBeNull());
        expect((document.querySelector("[data-quipulo-new-day]") as HTMLInputElement).value).toBe("Keep draft");
    });
});

describe("one-line create · dock new-task intent", () => {
    it("opens the create dialog on mount when a pending intent was queued before the list existed", async () => {
        const host = makeHost();
        const consume = vi.fn(() => true);
        host.consumeNewTask = consume;
        render(
            <TaskList view="today" tasks={[]} today={TODAY} host={host}
                onChanged={() => {}} onCreate={() => {}} onToggleDone={() => {}} />,
        );
        await waitFor(() => expect(document.querySelector("[data-quipulo-new-day]")).not.toBeNull());
        expect(consume).toHaveBeenCalledTimes(1);
    });
});

describe("one-line create · dock new-task while Completed hides the input", () => {
    it("keeps the intent pending across the view switch and opens the dialog in Today", async () => {
        const host = makeHost();
        let pending = true;
        host.consumeNewTask = vi.fn(() => {
            const value = pending;
            pending = false;
            return value;
        });
        const { rerender } = render(
            <TaskList view="done" tasks={[]} today={TODAY} host={host}
                onChanged={() => {}} onCreate={() => {}} onToggleDone={() => {}} />,
        );
        expect(document.querySelector("[data-quipulo-new]")).toBeNull();
        // Dock triggers the event synchronously before React has switched views.
        window.dispatchEvent(new CustomEvent("quipulo:new-task"));
        expect(document.querySelector("[data-quipulo-new-day]")).toBeNull();
        rerender(
            <TaskList view="today" tasks={[]} today={TODAY} host={host}
                onChanged={() => {}} onCreate={() => {}} onToggleDone={() => {}} />,
        );
        await waitFor(() => expect(document.querySelector("[data-quipulo-new-day]")).not.toBeNull());
    });
});
