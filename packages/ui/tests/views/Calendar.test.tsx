// @vitest-environment happy-dom
/**
 * Interaction tests for the calendar component.
 *
 * Rendered through `TabApp` (not `Calendar` alone): this exercises the **real store**,
 * covering optimistic updates / settle reconciliation too — mounting the component alone bypasses them.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { ViewHost } from "../../src/views/host";
import type { ViewTask } from "../../src/views/model";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Calendar } from "../../src/views/Calendar";
import { DEFAULT_CAL_PREFS } from "../../src/views/host";
import { TabApp } from "../../src/views/TabApp";

/** Arguments actually passed when creating a task — asserting only two positional params lets a missing priority slip through */
function createdTask(host: { createTask: unknown }): unknown {
    const calls = (host.createTask as { mock: { calls: unknown[][] } }).mock.calls;
    return calls[calls.length - 1]?.[0];
}

afterEach(cleanup);

const TODAY = "20261010";

function task(over: Partial<ViewTask> = {}): ViewTask {
    return {
        id: "T1", title: "Task one", due: TODAY, start: null, day: TODAY,
        priority: "none", list: "", repeat: null, hasReminder: false,
        path: "/Task one", done: null, pinned: false,
        overdue: false, isToday: true, tags: [],
        ...over,
    };
}

function makeHost(opts: { tasks?: ViewTask[]; lists?: string[]; today?: string } = {}) {
    const today = opts.today ?? TODAY;
    let tasks = [...(opts.tasks ?? [])];
    const host = {
        today: () => today,
        nowStamp: () => `${today}1200`,
        loadWithCounts: vi.fn(async () => ({
            tasks,
            counts: { today: 0, tomorrow: 0, next7: 0, inbox: 0, all: tasks.length, done: 0 },
        })),
        loadRange: vi.fn(async (from: string, to: string) =>
            tasks.filter(t => t.day !== null && t.day >= from && t.day < to)),
        lists: vi.fn(async () => opts.lists ?? []),
        listsWithCounts: vi.fn(async () => (opts.lists ?? []).map(n => ({ name: n, count: 0 }))),
        calPrefs: vi.fn(async () => ({ ...DEFAULT_CAL_PREFS, view: "month" as const })),
        saveCalPrefs: vi.fn(async () => {}),
        createTask: vi.fn(async (input: NewTask) => {
            const id = `NEW${tasks.length}`;
            tasks = [...tasks, task({ id, title: input.title, due: input.due, day: input.due?.slice(0, 8) ?? null })];
            return id;
        }),
        toggleDone: vi.fn(async (id: string) => {
            tasks = tasks.filter(t => t.id !== id);
        }),
        setDue: vi.fn(async (id: string, due: string | null) => {
            tasks = tasks.map(t => (t.id === id ? { ...t, due, day: due } : t));
        }),
        setRange: vi.fn(async (id: string, start: string | null, due: string | null) => {
            tasks = tasks.map(t => (t.id === id ? { ...t, start, due, day: due } : t));
        }),
        openDetail: vi.fn(),
        openBlock: vi.fn(),
        setPriority: vi.fn(async () => {}),
        setList: vi.fn(async () => {}),
        counts: vi.fn(async () => ({})),
        trends: vi.fn(async () => ({ created: [], done: [] })),
        distributions: vi.fn(async () => ({ byList: [], byPriority: [] })),
        childTasks: vi.fn(async () => []),
        addSubTask: vi.fn(async () => {}),
        linkToParent: vi.fn(async () => {}),
        detach: vi.fn(async () => {}),
        renameTask: vi.fn(async () => {}),
        setTags: vi.fn(async () => {}),
        removeTask: vi.fn(async (id: string) => { tasks = tasks.filter(t => t.id !== id); }),
    } as unknown as ViewHost;
    return host;
}

async function renderCalendar(host: ViewHost): Promise<void> {
    render(<TabApp host={host} initialView="calendar" />);
    await waitFor(() => expect(document.querySelectorAll("[data-quipulo-day]").length).toBe(42));
}

function cell(day: string): HTMLElement {
    const el = document.querySelector(`[data-quipulo-day="${day}"]`);
    if (!el) {
        throw new Error(`No cell for ${day}`);
    }
    return el as HTMLElement;
}

function cards(day: string): HTMLElement[] {
    return [...cell(day).querySelectorAll("[data-quipulo-card]")] as HTMLElement[];
}

const label = (): string => document.querySelector("[data-quipulo-cal=\"label\"]")?.textContent ?? "";
const monthCount = (): string => document.querySelector("[data-quipulo-cal-count]")?.textContent ?? "";

describe("calendar · grid and today", () => {
    it("renders 6×7 = 42 cells, today's cell is marked", async () => {
        await renderCalendar(makeHost());
        expect(document.querySelectorAll("[data-quipulo-day]").length).toBe(42);
        expect(document.querySelector("[data-quipulo-cal-weekdays]")?.textContent).toContain("Mon");
        expect(document.querySelector("[data-quipulo-cal-weekdays]")?.textContent).toContain("Sun");
        expect(cell(TODAY).getAttribute("data-quipulo-today")).toBe("1");
        // other cells must not be marked as today
        expect(cell("20261011").getAttribute("data-quipulo-today")).toBe(null);
    });

    it("tasks draw in their due cell (including overdue)", async () => {
        const host = makeHost({
            tasks: [
                task({ id: "A", day: TODAY, due: TODAY }),
                task({ id: "B", day: "20261001", due: "20261001", overdue: true }),
            ],
        });
        await renderCalendar(host);
        await waitFor(() => expect(cards(TODAY).length).toBe(1));
        // prefs start on default week view then switch to month; month-range tasks wait for month reload
        await waitFor(() => expect(cards("20261001").length).toBe(1));
    });
});

describe("calendar · current-month count (no longer misleading as all tasks)", () => {
    it("counts only anchor month, padding cells from prev/next month excluded", async () => {
        const host = makeHost({
            tasks: [
                task({ id: "A", day: "20261010", due: "20261010" }),
                task({ id: "B", day: "20261020", due: "20261020" }),
                task({ id: "C", day: "20260930", due: "20260930" }), // padding cell
            ],
        });
        await renderCalendar(host);
        await waitFor(() => expect(monthCount()).toBe("2 this month"));
    });
});

describe("calendar · double-click a day to create task", () => {
    it("double-click empty cell → input appears; Enter → creates task with that day as due", async () => {
        const host = makeHost();
        await renderCalendar(host);

        fireEvent.doubleClick(cell("20261015"));
        const input = document.querySelector("[data-quipulo-new-day=\"20261015\"]") as HTMLInputElement;
        expect(input).toBeTruthy();

        fireEvent.change(input, { target: { value: "Buy groceries" } });
        await act(async () => {
            fireEvent.keyDown(input, { key: "Enter" });
        });

        // ★ create receives a whole task object, not (title, date) params
        expect(createdTask(host)).toMatchObject({
            title: "Buy groceries", start: "20261015", due: "20261015", priority: "none",
        });
        await waitFor(() => expect(cards("20261015").length).toBe(1));
    });

    it("★ Enter shows placeholder row in same frame (without waiting for kernel), then rebinds to real id; survives SQL lag", async () => {
        const host = makeHost();
        let finish!: (id: string | null) => void;
        host.createTask = vi.fn(async () => new Promise<string | null>((resolve) => { finish = resolve; }));
        await renderCalendar(host);

        fireEvent.doubleClick(cell("20261015"));
        const input = document.querySelector("[data-quipulo-new-day=\"20261015\"]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "Buy groceries" } });
        await act(async () => {
            fireEvent.keyDown(input, { key: "Enter" });
        });

        // kernel hasn't returned id yet, placeholder row already drawn; cannot check during placeholder
        await waitFor(() => expect(cards("20261015").length).toBe(1));
        expect(cards("20261015")[0].getAttribute("data-quipulo-card")).toMatch(/^local:/);
        expect(cards("20261015")[0].textContent).toContain("Buy groceries");
        expect((cards("20261015")[0].querySelector("input[type=checkbox]") as HTMLInputElement).disabled).toBe(true);

        await act(async () => { finish("NEW1"); });
        await waitFor(() => expect(cards("20261015")[0].getAttribute("data-quipulo-card")).toBe("NEW1"));
        expect(cards("20261015").length).toBe(1);
        expect((cards("20261015")[0].querySelector("input[type=checkbox]") as HTMLInputElement).disabled).toBe(false);
    });

    it("create failure (kernel returns null) → placeholder row withdrawn", async () => {
        const host = makeHost();
        let finish!: (id: string | null) => void;
        host.createTask = vi.fn(async () => new Promise<string | null>((resolve) => { finish = resolve; }));
        await renderCalendar(host);

        fireEvent.doubleClick(cell("20261015"));
        const input = document.querySelector("[data-quipulo-new-day=\"20261015\"]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "Buy groceries" } });
        await act(async () => { fireEvent.keyDown(input, { key: "Enter" }); });
        await waitFor(() => expect(cards("20261015").length).toBe(1));

        await act(async () => { finish(null); });
        await waitFor(() => expect(cards("20261015").length).toBe(0));
    });

    it("★ parse result appears live while typing (same entry teaches same syntax)", async () => {
        const host = makeHost();
        await renderCalendar(host);
        fireEvent.doubleClick(cell("20261015"));
        const input = document.querySelector("[data-quipulo-new-day=\"20261015\"]") as HTMLInputElement;
        // placeholder carries the syntax, no need to dig through docs
        expect(input.placeholder).toContain("*");

        fireEvent.change(input, { target: { value: "Buy groceries *明天9点 !高" } });
        const preview = input.parentElement?.querySelector("[data-quipulo-new-preview=\"1\"]");
        expect(preview?.textContent, "Cell should print which characters were consumed").toContain("09:00");
        expect(preview?.textContent).toContain("Priority: High");
    });

    it("★ titles only show no preview (doesn't take cell space)", async () => {
        const host = makeHost();
        await renderCalendar(host);
        fireEvent.doubleClick(cell("20261015"));
        const input = document.querySelector("[data-quipulo-new-day=\"20261015\"]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "Buy groceries" } });
        // cell day is a fallback date, so it prints a line like "October 15"; key is that it's **not** empty
        // a totally unparseable case without fallback can't occur (cell always provides a day)
        const preview = input.parentElement?.querySelector("[data-quipulo-new-preview=\"1\"]");
        expect(preview?.textContent).toContain("Oct 15");
    });

    it("Esc cancels, no task created", async () => {
        const host = makeHost();
        await renderCalendar(host);

        fireEvent.doubleClick(cell("20261015"));
        const input = document.querySelector("[data-quipulo-new-day=\"20261015\"]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "Cancel" } });
        fireEvent.keyDown(input, { key: "Escape" });

        expect(document.querySelector("[data-quipulo-new-day=\"20261015\"]")).toBe(null);
        expect(host.createTask).not.toHaveBeenCalled();
    });
});

describe("calendar · check off inside cell", () => {
    it("disappears from cell immediately after checking (without waiting for SiYuan index)", async () => {
        const host = makeHost({ tasks: [task({ id: "A" })] });
        await renderCalendar(host);
        await waitFor(() => expect(cards(TODAY).length).toBe(1));

        const box = cell(TODAY).querySelector("input[data-quipulo-check=\"A\"]") as HTMLInputElement;
        await act(async () => {
            box.click();
        });

        await waitFor(() => expect(host.toggleDone).toHaveBeenCalledWith("A"));
        await waitFor(() => expect(cards(TODAY).length).toBe(0));
    });
});

describe("calendar · date panel", () => {
    it("click date opens panel, × closes, clicking same date again also closes", async () => {
        const host = makeHost({ tasks: [task({ id: "A" })] });
        await renderCalendar(host);
        await waitFor(() => expect(cards(TODAY).length).toBe(1));

        fireEvent.click(cell(TODAY), { detail: 1 });
        expect(document.querySelector(`[data-quipulo-cal-panel="${TODAY}"]`)).toBeTruthy();

        fireEvent.click(document.querySelector("[data-quipulo-cal-close]") as HTMLElement);
        expect(document.querySelector(`[data-quipulo-cal-panel="${TODAY}"]`)).toBe(null);

        fireEvent.click(cell(TODAY), { detail: 1 });
        expect(document.querySelector(`[data-quipulo-cal-panel="${TODAY}"]`)).toBeTruthy();
        fireEvent.click(cell(TODAY), { detail: 1 });
        expect(document.querySelector(`[data-quipulo-cal-panel="${TODAY}"]`)).toBe(null);
    });

    it("panel shows readable dates for that day's tasks", async () => {
        const host = makeHost({ tasks: [task({ id: "A" })] });
        await renderCalendar(host);
        await waitFor(() => expect(cards(TODAY).length).toBe(1));

        fireEvent.click(cell(TODAY), { detail: 1 });
        const panel = document.querySelector(`[data-quipulo-cal-panel="${TODAY}"]`) as HTMLElement;
        expect(panel.textContent).toContain("Today");
        expect(panel.textContent).toContain("Task one");
    });
});

describe("calendar · month navigation", () => {
    it("‹ › change month, Today returns to current month", async () => {
        await renderCalendar(makeHost());
        expect(label()).toBe("October 2026");

        fireEvent.click(document.querySelector("[data-quipulo-cal=\"next\"]") as HTMLElement);
        expect(label()).toBe("November 2026");
        fireEvent.click(document.querySelector("[data-quipulo-cal=\"prev\"]") as HTMLElement);
        expect(label()).toBe("October 2026");

        fireEvent.click(document.querySelector("[data-quipulo-cal=\"next\"]") as HTMLElement);
        fireEvent.click(document.querySelector("[data-quipulo-cal=\"today\"]") as HTMLElement);
        expect(label()).toBe("October 2026");
    });

    it("calendar view keyboard shortcuts are removed", async () => {
        await renderCalendar(makeHost());
        const grid = document.querySelector("[data-quipulo-cal-grid=\"1\"]") as HTMLElement;
        fireEvent.keyDown(grid, { key: "ArrowRight" });
        fireEvent.keyDown(grid, { key: "w" });
        expect(label()).toBe("October 2026");
    });

    it("wheel changes month (down = next month)", async () => {
        await renderCalendar(makeHost());
        const grid = document.querySelector("[data-quipulo-cal-grid=\"1\"]") as HTMLElement;
        fireEvent.wheel(grid, { deltaY: 120 });
        expect(label()).toBe("November 2026");
        fireEvent.wheel(grid, { deltaY: -120 });
        expect(label()).toBe("October 2026");
    });
});

describe("calendar · filter by list", () => {
    it("selecting a list keeps only it", async () => {
        const host = makeHost({
            lists: ["Work", "Life"],
            tasks: [
                task({ id: "W", list: "Work", day: TODAY, due: TODAY }),
                task({ id: "L", list: "Life", day: TODAY, due: TODAY }),
            ],
        });
        await renderCalendar(host);
        await waitFor(() => expect(cards(TODAY).length).toBe(2));

        // sidebar list filter: unchecking "life" leaves only "work"
        const life = document.querySelector("[data-quipulo-cal-list-toggle=\"Life\"] input[type=\"checkbox\"]") as HTMLInputElement;
        fireEvent.click(life);

        await waitFor(() => expect(cards(TODAY).length).toBe(1));
        expect(cards(TODAY)[0].getAttribute("data-quipulo-card")).toBe("W");
        expect(life.checked).toBe(false);
    });
});

describe("calendar · overdue", () => {
    it("overdue cards are marked, toolbar has entry, clicking lists overdue tasks", async () => {
        const host = makeHost({
            tasks: [
                task({ id: "O1", day: "20261001", due: "20261001", overdue: true }),
                task({ id: "O2", day: "20261005", due: "20261005", overdue: true }),
                task({ id: "N", day: TODAY, due: TODAY }),
            ],
        });
        await renderCalendar(host);
        await waitFor(() => expect(cards("20261001").length).toBe(1));

        expect(cards("20261001")[0].getAttribute("data-overdue")).toBe("1");
        const entry = document.querySelector("[data-quipulo-cal-overdue]") as HTMLElement;
        expect(entry.textContent).toContain("Overdue 2");

        fireEvent.click(entry);
        const panel = document.querySelector("[data-quipulo-cal-panel=\"overdue\"]") as HTMLElement;
        expect(panel.textContent).toContain("Task one");
        // earlier dates first
        const ids = [...panel.querySelectorAll("[data-quipulo-task]")].map(e => e.getAttribute("data-quipulo-task"));
        expect(ids).toEqual(["O1", "O2"]);
    });
});

describe("calendar · card information density", () => {
    it("cards with time, repeat, reminder, and tags all render", async () => {
        const host = makeHost({
            tasks: [task({
                id: "M", title: "Has meta", due: "202610101430", day: "20261010",
                repeat: "daily", hasReminder: true, tags: ["Important"],
            })],
        });
        await renderCalendar(host);
        await waitFor(() => expect(cards(TODAY).length).toBe(1));
        const c = cards(TODAY)[0];
        expect(c.textContent).toContain("14:30");
        expect(c.textContent).toContain("Has meta");
        expect(c.getAttribute("data-quipulo-repeat")).toBe("1");
        expect(c.getAttribute("data-quipulo-remind")).toBe("1");
        expect(c.querySelector("[data-quipulo-tag=\"Important\"]")).toBeTruthy();
    });
});

describe("calendar · drag to reschedule", () => {
    it("drag card to another day → reschedules to that day", async () => {
        const host = makeHost({ tasks: [task({ id: "A", day: TODAY, due: TODAY })] });
        await renderCalendar(host);
        await waitFor(() => expect(cards(TODAY).length).toBe(1));

        const dt = {
            store: {} as Record<string, string>,
            setData(k: string, v: string) { this.store[k] = v; },
            getData(k: string) { return this.store[k]; },
        };
        fireEvent.dragStart(cards(TODAY)[0], { dataTransfer: dt });
        await act(async () => {
            fireEvent.drop(cell("20261020"), { dataTransfer: dt });
        });

        await waitFor(() => expect(host.setRange).toHaveBeenCalledWith("A", null, "20261020"));
        await waitFor(() => expect(cards("20261020").length).toBe(1));
    });
});

describe("calendar · overflow in a cell", () => {
    it("more than 3 items renders 3 + \"N more\"", async () => {
        const host = makeHost({
            tasks: [1, 2, 3, 4, 5].map(i => task({ id: `T${i}`, day: TODAY, due: TODAY })),
        });
        await renderCalendar(host);
        await waitFor(() => expect(cards(TODAY).length).toBe(3));
        expect(cell(TODAY).textContent).toContain("2 more");
    });
});

/**
 * Component's "renders even without host" fallback: Calendar now requires onToggleDone.
 * This only asserts the type contract holds (doesn't throw), guarding future prop breakage.
 */
describe("calendar · component contract", () => {
    it("Calendar renders with today/host/store/onToggleDone props", async () => {
        const host = makeHost();
        render(
            <TabApp host={host} initialView="calendar" />,
        );
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-day]").length).toBe(42));
        // also confirm Calendar export still exists (used by TabApp)
        expect(typeof Calendar).toBe("function");
    });
});
