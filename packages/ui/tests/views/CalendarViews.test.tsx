// @vitest-environment happy-dom
/**
 * Component tests for calendar multi-view + settings + multi-select + subscriptions.
 *
 * Rendered through TabApp with real store. Pure logic (timegrid / lunar / holiday / ics) has separate unit tests.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { HolidayMap } from "../../src/views/holiday";
import type { CalendarSub, CalPrefs, ExternalEvent, ViewHost } from "../../src/views/host";
import type { ViewTask } from "../../src/views/model";
import { ATTR } from "@quipulo/core/model/attrs";
import { enI18n, zhI18n } from "@quipulo/i18n";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../src/i18n/context";
import { dismissActionToast } from "../../src/views/ActionToast";
import { DEFAULT_CAL_PREFS, normalizeCalPrefs } from "../../src/views/host";
import { TabApp } from "../../src/views/TabApp";

/** Arguments passed when creating a task — asserting only two positional params lets a missing priority slip through */
function pickControlOption(testId: string, value: string): void {
    fireEvent.click(document.querySelector(`[data-quipulo-control='${testId}']`)!);
    fireEvent.click(document.querySelector(`[data-quipulo-option='${value || "__empty"}']`)!);
}
function pickNotebook(testId: string, value: string): void {
    fireEvent.click(document.querySelector(`[data-quipulo-control='${testId}']`)!);
    fireEvent.click(document.querySelector("[data-quipulo-location-notebook-toggle]")!);
    fireEvent.click(document.querySelector(`[data-quipulo-notebook-option='${value || "__empty"}']`)!);
}
function pickControlDate(testId: string, day: string): void {
    fireEvent.click(document.querySelector(`[data-quipulo-control='${testId}']`)!);
    fireEvent.click(document.querySelector(`[data-quipulo-pick-day='${day}']`)!);
}
function pickControlTime(testId: string, hour: string, minute: string): void {
    fireEvent.click(document.querySelector(`[data-quipulo-control='${testId}']`)!);
    fireEvent.click(document.querySelector(`[data-quipulo-pick-hour='${hour}']`)!);
    fireEvent.click(document.querySelector(`[data-quipulo-pick-minute='${minute}']`)!);
}

function createdTask(host: { createTask: unknown }): unknown {
    const calls = (host.createTask as { mock: { calls: unknown[][] } }).mock.calls;
    return calls[calls.length - 1]?.[0];
}

afterEach(() => {
    dismissActionToast();
    cleanup();
});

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

function makeHost(opts: {
    tasks?: ViewTask[];
    holidays?: HolidayMap;
    prefs?: Partial<CalPrefs>;
    subs?: CalendarSub[];
    events?: ExternalEvent[];
    lists?: string[];
} = {}) {
    let tasks = [...(opts.tasks ?? [])];
    // these cases mostly test month view interactions; default view is asserted separately below, so set month explicitly here
    const prefs: CalPrefs = { ...DEFAULT_CAL_PREFS, view: "month", ...opts.prefs };
    const host = {
        today: () => TODAY,
        nowStamp: () => `${TODAY}1200`,
        loadWithCounts: vi.fn(async () => ({
            tasks, counts: { today: 0, tomorrow: 0, next7: 0, inbox: 0, all: tasks.length, done: 0 },
        })),
        loadRange: vi.fn(async (from: string, to: string) =>
            tasks.filter(t => t.day !== null && t.day >= from && t.day < to)),
        lists: vi.fn(async () => opts.lists ?? []),
        listsWithCounts: vi.fn(async () => (opts.lists ?? []).map(n => ({ name: n, count: 0 }))),
        calendars: vi.fn(async () => opts.subs ?? []),
        events: vi.fn(async () => opts.events ?? []),
        holidays: vi.fn(async () => opts.holidays ?? {}),
        calPrefs: vi.fn(async () => ({ ...prefs })),
        saveCalPrefs: vi.fn(async () => {}),
        addCalendar: vi.fn(async () => {}),
        removeCalendar: vi.fn(async () => {}),
        createTask: vi.fn(async (input: NewTask) => {
            const id = `NEW${tasks.length}`;
            tasks = [...tasks, task({
                id, title: input.title, start: input.start ?? null,
                due: input.due, day: input.due?.slice(0, 8) ?? null,
            })];
            return id;
        }),
        toggleDone: vi.fn(async (id: string) => { tasks = tasks.filter(t => t.id !== id); }),
        setDue: vi.fn(async (id: string, due: string | null) => {
            tasks = tasks.map(t => (t.id === id ? { ...t, due, day: due?.slice(0, 8) ?? null } : t));
        }),
        setRange: vi.fn(async (id: string, start: string | null, due: string | null) => {
            tasks = tasks.map(t => (t.id === id
                ? { ...t, start, due, day: due?.slice(0, 8) ?? null }
                : t));
        }),
        openDetail: vi.fn(),
        openBlock: vi.fn(),
        counts: vi.fn(async () => ({})),
        trends: vi.fn(async () => ({ created: [], done: [] })),
        distributions: vi.fn(async () => ({ byList: [], byPriority: [] })),
        childTasks: vi.fn(async () => []),
        addSubTask: vi.fn(async () => {}),
        linkToParent: vi.fn(async () => {}),
        detach: vi.fn(async () => {}),
        renameTask: vi.fn(async (id: string, title: string) => {
            tasks = tasks.map(t => (t.id === id ? { ...t, title } : t));
        }),
        setPriority: vi.fn(async (id: string, priority: ViewTask["priority"]) => {
            tasks = tasks.map(t => (t.id === id ? { ...t, priority } : t));
        }),
        setList: vi.fn(async (id: string, list: string) => {
            tasks = tasks.map(t => (t.id === id ? { ...t, list } : t));
        }),
        renameList: vi.fn(async (from: string, to: string) => {
            if (opts.lists?.includes(from)) {
                opts.lists = [...new Set(opts.lists.map(name => (name === from ? to : name)))];
            }
            tasks = tasks.map(t => (t.list === from ? { ...t, list: to } : t));
        }),
        setRepeat: vi.fn(async (id: string, rule: string | null) => {
            tasks = tasks.map(t => (t.id === id ? { ...t, repeat: rule } : t));
        }),
        setTags: vi.fn(async (id: string, tags: string[]) => {
            tasks = tasks.map(t => (t.id === id ? { ...t, tags } : t));
        }),
        removeTask: vi.fn(async (id: string) => { tasks = tasks.filter(t => t.id !== id); }),
        attrsOf: vi.fn(async (id: string) => {
            const t = tasks.find(x => x.id === id);
            if (!t) return {};
            return {
                [ATTR.task]: "1",
                ...(t.due ? { [ATTR.due]: t.due } : {}),
                ...(t.start ? { [ATTR.start]: t.start } : {}),
                ...(t.priority !== "none" ? { [ATTR.pri]: t.priority === "high" ? "1" : t.priority === "medium" ? "2" : "3" } : {}),
                ...(t.list ? { [ATTR.list]: t.list } : {}),
                ...(t.repeat ? { [ATTR.repeat]: t.repeat } : {}),
            };
        }),
        writeAttrs: vi.fn(async (id: string, patch: Record<string, string>) => {
            tasks = tasks.map((t) => {
                if (t.id !== id) return t;
                const next = { ...t };
                if (ATTR.due in patch) { next.due = patch[ATTR.due] || null; next.day = next.due?.slice(0, 8) ?? null; }
                if (ATTR.start in patch) next.start = patch[ATTR.start] || null;
                if (ATTR.pri in patch) next.priority = patch[ATTR.pri] === "1" ? "high" : patch[ATTR.pri] === "2" ? "medium" : patch[ATTR.pri] === "3" ? "low" : "none";
                if (ATTR.list in patch) next.list = patch[ATTR.list];
                if (ATTR.repeat in patch) next.repeat = patch[ATTR.repeat] || null;
                return next;
            });
        }),
        notebooks: vi.fn(async () => [
            { id: "NB_TASK", name: "Tasks" },
            { id: "NB_WORK", name: "Work" },
        ]),
        locationOf: vi.fn(async () => ({ notebookId: "NB_TASK", notebookName: "Tasks", movable: true })),
        documents: vi.fn(async () => [{ id: "P1", title: "Project", hpath: "/Project" }]),
        moveToLocation: vi.fn(async () => {}),
        toast: vi.fn(),
    } as unknown as ViewHost;
    return host;
}

async function renderCal(host: ViewHost, i18n = enI18n): Promise<void> {
    render(
        <I18nProvider value={i18n}>
            <TabApp host={host} initialView="calendar" />
        </I18nProvider>,
    );
    await waitFor(() => expect(document.querySelectorAll("[data-quipulo-day]").length).toBe(42));
}

const viewBtn = (v: string): HTMLElement => document.querySelector(`[data-quipulo-cal-view="${v}"]`) as HTMLElement;
const label = (): string => document.querySelector("[data-quipulo-cal=\"label\"]")?.textContent ?? "";

describe("calendar · view switching", () => {
    it("month → week: 7-column timeline; week → day: 1 column", async () => {
        const host = makeHost();
        await renderCal(host);

        fireEvent.click(viewBtn("week"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(7));
        expect(label()).toBe("Oct 5 – 11, 2026");

        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(1));
        expect(label()).toBe("Saturday, October 10, 2026");
    });

    it("week view: all-day tasks in all-day area, timed tasks in timeline", async () => {
        const host = makeHost({
            tasks: [
                task({ id: "ALL", day: TODAY, due: TODAY, title: "All-day task" }),
                task({ id: "AT9", day: TODAY, due: "202610100900", title: "Morning standup" }),
            ],
        });
        await renderCal(host);
        fireEvent.click(viewBtn("week"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(7));

        await waitFor(() => expect(document.querySelector(`[data-quipulo-allday="${TODAY}"]`)?.textContent).toContain("All-day task"));
        const col = document.querySelector(`[data-quipulo-col="${TODAY}"]`) as HTMLElement;
        expect(col.textContent).toContain("Morning standup");
    });

    it("week view: timeline scrollbar width fills to right of day headers and all-day area, column lines align below", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(viewBtn("week"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(7));
        const scroller = document.querySelector("[data-quipulo-time-scroll]") as HTMLElement;
        Object.defineProperty(scroller, "offsetWidth", { configurable: true, value: 1000 });
        Object.defineProperty(scroller, "clientWidth", { configurable: true, value: 985 });
        await act(async () => {
            window.dispatchEvent(new Event("resize"));
        });
        await waitFor(() => {
            expect((document.querySelector("[data-quipulo-day-header]") as HTMLElement).style.paddingRight).toBe("15px");
        });
        expect((document.querySelector("[data-quipulo-allday-row]") as HTMLElement).style.paddingRight).toBe("15px");
    });

    it("week view paging = one week", async () => {
        await renderCal(makeHost());
        fireEvent.click(viewBtn("week"));
        fireEvent.click(document.querySelector("[data-quipulo-cal=\"next\"]") as HTMLElement);
        expect(label()).toBe("Oct 12 – 18, 2026");
    });
});

describe("calendar · lunar / holidays", () => {
    it("lunar: 2026-10-10 is day 1 of month 9; cell shows the month name", async () => {
        await renderCal(makeHost(), zhI18n);
        expect(document.querySelector("[data-quipulo-day=\"20261010\"]")?.textContent).toContain("九月");
    });
    it("holiday takes precedence over lunar date, and marks adjusted workday", async () => {
        const host = makeHost({
            holidays: {
                20261001: { name: "国庆节", kind: "off" },
                20261011: { name: "国庆节", kind: "work" },
            },
        });
        await renderCal(host, zhI18n);
        await waitFor(() => expect(document.querySelector("[data-quipulo-day=\"20261001\"]")?.textContent).toContain("国庆节"));
        expect(document.querySelector("[data-quipulo-day=\"20261011\"]")?.textContent).toContain("班");
    });
});

describe("calendar · display settings", () => {
    it("turning off show lunar removes lunar text from cells", async () => {
        await renderCal(makeHost(), zhI18n);
        expect(document.querySelector("[data-quipulo-day=\"20261010\"]")?.textContent).toContain("九月");

        fireEvent.click(document.querySelector("[data-quipulo-cal=\"settings\"]") as HTMLElement);
        const panel = document.querySelector("[data-quipulo-cal-settings]") as HTMLElement;
        expect(panel).toBeTruthy();
        const boxes = panel.querySelectorAll("input[type=\"checkbox\"]");
        // order: show completed / show lunar / show holidays
        fireEvent.click(boxes[1]);
        await waitFor(() => expect(document.querySelector("[data-quipulo-day=\"20261010\"]")?.textContent).not.toContain("九月"));
    });

    it("show completed fetches completed tasks too (loadRange with includeDone)", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(document.querySelector("[data-quipulo-cal=\"settings\"]") as HTMLElement);
        const boxes = (document.querySelector("[data-quipulo-cal-settings]") as HTMLElement).querySelectorAll("input[type=\"checkbox\"]");
        fireEvent.click(boxes[0]); // show completed
        await waitFor(() => {
            expect((host.loadRange as ReturnType<typeof vi.fn>).mock.calls.some(c => c[2] === true)).toBe(true);
        });
    });

    it("changing week start to Sunday: first week-view column becomes Sunday", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(viewBtn("week"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(7));
        expect(label()).toBe("Oct 5 – 11, 2026");

        fireEvent.click(document.querySelector("[data-quipulo-cal=\"settings\"]") as HTMLElement);
        const sel = document.querySelector("[data-quipulo-cal-weekstart]") as HTMLSelectElement;
        fireEvent.change(sel, { target: { value: "0" } });
        await waitFor(() => expect(label()).toBe("Oct 4 – 10, 2026"));
    });

    it("preferences are persisted back to host", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(host.saveCalPrefs).toHaveBeenCalled());
        const calls = (host.saveCalPrefs as ReturnType<typeof vi.fn>).mock.calls;
        const saved = calls[calls.length - 1]?.[0] as CalPrefs;
        expect(saved.view).toBe("day");
    });
});

describe("calendar · multi-select batch", () => {
    it("Ctrl-click two items → batch complete", async () => {
        const host = makeHost({
            tasks: [
                task({ id: "A", day: TODAY, due: TODAY }),
                task({ id: "B", day: TODAY, due: TODAY }),
            ],
        });
        await renderCal(host);
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(2));

        const cards = document.querySelectorAll("[data-quipulo-card]");
        fireEvent.click(cards[0], { ctrlKey: true });
        fireEvent.click(cards[1], { ctrlKey: true });

        const bulk = document.querySelector("[data-quipulo-cal-bulk]") as HTMLElement;
        expect(bulk.textContent).toContain("2 selected");

        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-cal-bulk-done]") as HTMLElement);
        });
        await waitFor(() => expect(host.toggleDone).toHaveBeenCalledTimes(2));
    });

    it("clearing selection hides batch bar", async () => {
        const host = makeHost({ tasks: [task({ id: "A", day: TODAY, due: TODAY })] });
        await renderCal(host);
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(1));
        fireEvent.click(document.querySelector("[data-quipulo-card]") as HTMLElement, { ctrlKey: true });
        expect(document.querySelector("[data-quipulo-cal-bulk]")).toBeTruthy();
        fireEvent.click(document.querySelector("[data-quipulo-cal-bulk-clear]") as HTMLElement);
        expect(document.querySelector("[data-quipulo-cal-bulk]")).toBe(null);
    });
});

describe("calendar · subscriptions disabled", () => {
    it("does not fetch or render existing subscriptions while the feature is hidden", async () => {
        const sub: CalendarSub = { id: "s1", url: "https://x/c.ics", name: "Work", color: "#3f8ae0" };
        const ev: ExternalEvent = { id: "s1:e1", calendarId: "s1", name: "Company party", color: "#3f8ae0", start: "20261010", end: "20261011", allDay: true };

        const host = makeHost({ subs: [sub], events: [ev] });
        await renderCal(host);
        await waitFor(() => expect(document.querySelector("[data-quipulo-cal-sidebar]")).toBeTruthy());
        expect(document.querySelector("[data-quipulo-event]")).toBeNull();
        expect(document.querySelector("[data-quipulo-cal-subs]")).toBeNull();
        expect(document.querySelector("[data-quipulo-cal-manage]")).toBeNull();
        expect(host.calendars).not.toHaveBeenCalled();
        expect(host.events).not.toHaveBeenCalled();

        fireEvent.click(document.querySelector("[data-quipulo-cal=\"settings\"]") as HTMLElement);
        const panel = document.querySelector("[data-quipulo-cal-settings]") as HTMLElement;
        expect(panel).toBeTruthy();
        expect(panel.querySelector("[data-quipulo-cal-sub-url]")).toBeNull();
        expect(panel.querySelector("[data-quipulo-cal-sub-add]")).toBeNull();
        expect(panel.querySelector("[data-quipulo-cal-sub=\"s1\"]")).toBeNull();
        expect(host.addCalendar).not.toHaveBeenCalled();
        expect(host.removeCalendar).not.toHaveBeenCalled();
    });
});

describe("calendar · rename whole list", () => {
    async function openRename(host: ViewHost, list: string): Promise<HTMLInputElement> {
        await renderCal(host);
        await waitFor(() => expect(document.querySelector(`[data-quipulo-cal-list-menu="${list}"]`)).toBeTruthy());
        fireEvent.click(document.querySelector(`[data-quipulo-cal-list-menu="${list}"]`) as HTMLElement);
        expect(document.querySelector(`[data-quipulo-list-menu="${list}"]`)?.parentElement).toBe(document.body);
        fireEvent.click(document.querySelector("[data-quipulo-list-menu-item=\"rename\"]") as HTMLElement);
        const input = document.querySelector("[data-quipulo-list-rename-input]") as HTMLInputElement;
        expect(input.value).toBe(list);
        return input;
    }

    it("renames every task in the list, merges into an existing target, and updates the sidebar immediately", async () => {
        const host = makeHost({
            lists: ["Work", "Life"],
            tasks: [
                task({ id: "A", title: "Task A", list: "Work", day: TODAY, due: TODAY }),
                task({ id: "B", title: "Task B", list: "Work", day: "20261012", due: "20261012" }),
                task({ id: "C", title: "Task C", list: "Life", day: TODAY, due: TODAY }),
            ],
        });
        const input = await openRename(host, "Work");
        fireEvent.change(input, { target: { value: "Life" } });
        expect(document.querySelector("[data-quipulo-list-rename-merge]")?.textContent).toContain("Life");
        fireEvent.click(document.querySelector("[data-quipulo-list-rename-save]") as HTMLElement);

        await waitFor(() => expect(host.renameList).toHaveBeenCalledWith("Work", "Life"));
        await waitFor(() => expect(document.querySelector(`[data-quipulo-cal-list-toggle="Work"]`)).toBe(null));
        expect(document.querySelector(`[data-quipulo-cal-list-toggle="Life"]`)).toBeTruthy();
        await waitFor(() => expect(document.querySelector(`[data-quipulo-cal-list-menu="Work"]`)).toBe(null));
        const cardsOn = (day: string): (string | null)[] =>
            [...document.querySelectorAll(`[data-quipulo-day="${day}"] [data-quipulo-card]`)]
                .map(card => card.getAttribute("data-quipulo-card"));
        expect(cardsOn(TODAY).sort()).toEqual(["A", "C"]);
        expect(cardsOn("20261012")).toEqual(["B"]);
    });

    it("right-clicking a list opens rename; empty names are blocked; Esc closes", async () => {
        const host = makeHost({ lists: ["Work"], tasks: [task({ id: "A", list: "Work", day: TODAY, due: TODAY })] });
        await renderCal(host);
        await waitFor(() => expect(document.querySelector(`[data-quipulo-cal-list-toggle="Work"]`)).toBeTruthy());
        fireEvent.contextMenu(document.querySelector(`[data-quipulo-cal-list-toggle="Work"]`) as HTMLElement);
        fireEvent.click(document.querySelector("[data-quipulo-list-menu-item=\"rename\"]") as HTMLElement);
        const input = document.querySelector("[data-quipulo-list-rename-input]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "   " } });
        expect(document.querySelector("[data-quipulo-list-rename-error]")?.textContent).toContain("cannot be empty");
        expect((document.querySelector("[data-quipulo-list-rename-save]") as HTMLButtonElement).disabled).toBe(true);
        fireEvent.keyDown(input, { key: "Enter" });
        expect(host.renameList).not.toHaveBeenCalled();
        expect(document.querySelector("[data-quipulo-list-rename-dialog]")).toBeTruthy();
        fireEvent.keyDown(input, { key: "Escape" });
        expect(document.querySelector("[data-quipulo-list-rename-dialog]")).toBe(null);
    });

    it("rolls back the sidebar list and restores tasks when the host write fails", async () => {
        const host = makeHost({
            lists: ["Work"],
            tasks: [task({ id: "A", list: "Work", day: TODAY, due: TODAY })],
        });
        const renameList = vi.fn(async () => { throw new Error("boom"); });
        (host as unknown as { renameList: typeof renameList }).renameList = renameList;
        const input = await openRename(host, "Work");
        fireEvent.change(input, { target: { value: "New list" } });
        fireEvent.click(document.querySelector("[data-quipulo-list-rename-save]") as HTMLElement);

        await waitFor(() => expect(renameList).toHaveBeenCalledWith("Work", "New list"));
        await waitFor(() => expect(host.toast).toHaveBeenCalledWith("Quipulo: boom"));
        await waitFor(() => expect(document.querySelector(`[data-quipulo-cal-list-toggle="Work"]`)).toBeTruthy());
        expect(document.querySelector(`[data-quipulo-cal-list-toggle="New list"]`)).toBeNull();
        expect(document.querySelector(`[data-quipulo-cal-list-menu="Work"]`)).toBeTruthy();
    });

    it("saving the unchanged name just closes the dialog", async () => {
        const host = makeHost({ lists: ["Work"], tasks: [task({ id: "A", list: "Work", day: TODAY, due: TODAY })] });
        await openRename(host, "Work");
        fireEvent.click(document.querySelector("[data-quipulo-list-rename-save]") as HTMLElement);
        expect(document.querySelector("[data-quipulo-list-rename-dialog]")).toBe(null);
        expect(host.renameList).not.toHaveBeenCalled();
    });
});

describe("calendar · create in week view (time slots)", () => {
    it("double-click time slot → create task at that time", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(1));

        const col = document.querySelector(`[data-quipulo-col="${TODAY}"]`) as HTMLElement;
        // happy-dom rect.top = 0; each 44px is one hour. clientY=88 → 120 min = 02:00
        fireEvent.doubleClick(col, { clientY: 88 });
        const input = document.querySelector(`[data-quipulo-new-day="${TODAY}"]`) as HTMLInputElement;
        expect(input).toBeTruthy();
        fireEvent.change(input, { target: { value: "Write report" } });
        await act(async () => {
            fireEvent.keyDown(input, { key: "Enter" });
        });
        expect(createdTask(host)).toMatchObject({
            title: "Write report", start: `${TODAY}0200`, due: `${TODAY}0230`, priority: "none",
        });
    });
});

describe("calendar · sidebar filters and mini month", () => {
    it("renders mini month / my lists, hides subscriptions, and can collapse", async () => {
        const host = makeHost({ lists: ["Work"], tasks: [task({ id: "A", list: "Work", day: TODAY, due: TODAY })] });
        await renderCal(host);
        const side = document.querySelector("[data-quipulo-cal-sidebar]") as HTMLElement;
        expect(side).toBeTruthy();
        expect(side.querySelector("[data-quipulo-cal-subs]")).toBeNull();
        expect(document.querySelectorAll("[data-quipulo-mini-day]").length).toBe(42);
        expect(side.textContent).toContain("My lists");
        await waitFor(() => expect(document.querySelector("[data-quipulo-cal-sidebar]")?.textContent).toContain("Work"));

        fireEvent.click(document.querySelector("[data-quipulo-cal-sidebar-toggle]") as HTMLElement);
        expect(document.querySelector("[data-quipulo-cal-sidebar]")).toBe(null);
        await waitFor(() => expect(host.saveCalPrefs).toHaveBeenCalled());
        const calls = (host.saveCalPrefs as ReturnType<typeof vi.fn>).mock.calls;
        const saved = calls[calls.length - 1]?.[0] as CalPrefs;
        expect(saved.sidebarOpen).toBe(false);

        fireEvent.click(document.querySelector("[data-quipulo-cal-sidebar-toggle]") as HTMLElement);
        expect(document.querySelector("[data-quipulo-cal-sidebar]")).toBeTruthy();
    });

    it("mini month arrows change month, clicking date navigates", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(document.querySelector("[data-quipulo-mini-next]") as HTMLElement);
        expect(label()).toBe("November 2026");
        fireEvent.click(document.querySelector("[data-quipulo-mini-day=\"20261120\"]") as HTMLElement);
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(label()).toBe("Friday, November 20, 2026"));
    });
});

describe("calendar · task peek card and editor dialog", () => {
    it("clicking task opens peek first; complete button calls toggleDone and closes", async () => {
        const host = makeHost({ tasks: [task({ id: "A", title: "Task one", day: TODAY, due: TODAY })] });
        await renderCal(host);
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(1));

        fireEvent.click(document.querySelector("[data-quipulo-card=\"A\"]") as HTMLElement);
        const peek = document.querySelector("[data-quipulo-peek=\"A\"]") as HTMLElement;
        expect(peek).toBeTruthy();
        expect(peek.textContent).toContain("Task one");
        expect(peek.textContent).toContain("All day");
        expect(peek.querySelector("[data-quipulo-peek-edit]")).toBeTruthy();
        expect(host.openDetail).not.toHaveBeenCalled();

        await act(async () => {
            fireEvent.click(peek.querySelector("[data-quipulo-peek-done]") as HTMLElement);
        });
        await waitFor(() => expect(host.toggleDone).toHaveBeenCalledWith("A"));
        expect(document.querySelector("[data-quipulo-peek=\"A\"]")).toBe(null);
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(0));
    });

    it("editor dialog: saving draft writes back attrs / title / tags in one go", async () => {
        const host = makeHost({
            lists: ["Work", "Life"],
            tasks: [task({ id: "A", title: "Old title", day: TODAY, due: TODAY })],
        });
        await renderCal(host);
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(1));

        fireEvent.click(document.querySelector("[data-quipulo-card=\"A\"]") as HTMLElement);
        fireEvent.click(document.querySelector("[data-quipulo-peek-edit]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).toBeTruthy());
        const dialog = document.querySelector("[data-quipulo-task-dialog]") as HTMLElement;

        fireEvent.change(dialog.querySelector("[data-quipulo-task-dialog-title]") as HTMLInputElement, { target: { value: "New title" } });
        fireEvent.click(dialog.querySelector("[data-quipulo-task-dialog-quick=\"tomorrow\"]") as HTMLElement);
        fireEvent.click(dialog.querySelector("[data-quipulo-task-dialog-pri=\"high\"]") as HTMLElement);
        pickControlOption("list", "Work");
        pickControlOption("repeat", "daily");
        const tags = dialog.querySelector("[data-quipulo-task-dialog-tag-input]") as HTMLInputElement;
        fireEvent.change(tags, { target: { value: "Important Client" } });
        fireEvent.keyDown(tags, { key: "Enter" });

        expect(host.writeAttrs).not.toHaveBeenCalled();
        await act(async () => {
            fireEvent.click(dialog.querySelector("[data-quipulo-task-dialog-save]") as HTMLElement);
        });
        await waitFor(() => expect(host.writeAttrs).toHaveBeenCalledWith("A", expect.objectContaining({
            [ATTR.due]: "20261011", [ATTR.pri]: "1", [ATTR.list]: "Work", [ATTR.repeat]: "FREQ=DAILY",
        })));
        expect(host.renameTask).toHaveBeenCalledWith("A", "New title");
        expect(host.setTags).toHaveBeenCalledWith("A", ["Important", "Client"]);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).toBeNull());
    });

    it("delete requires two confirmations; confirmed shows undo toast, undo brings task back to calendar", async () => {
        const host = makeHost({ tasks: [task({ id: "A", title: "Task one", day: TODAY, due: TODAY })] });
        await renderCal(host);
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(1));

        fireEvent.click(document.querySelector("[data-quipulo-card=\"A\"]") as HTMLElement);
        const del = document.querySelector("[data-quipulo-peek-delete]") as HTMLElement;
        fireEvent.click(del);
        expect(host.removeTask).not.toHaveBeenCalled();
        expect(del.textContent).toContain("Confirm delete");

        await act(async () => {
            fireEvent.click(del);
        });
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(0));
        const toastEls = [...document.querySelectorAll("[data-quipulo-action-toast]")];
        expect(toastEls[toastEls.length - 1]?.textContent).toContain("Deleted Task one");
        expect(host.removeTask).not.toHaveBeenCalled();
        const undoButtons = [...document.querySelectorAll("[data-quipulo-toast-action]")];
        await act(async () => {
            fireEvent.click(undoButtons[undoButtons.length - 1]);
        });
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(1));
        expect(host.removeTask).not.toHaveBeenCalled();
    });
});

describe("calendar · week/day view details", () => {
    it("auto-scrolls to 08:00 on open and draws current-time line in today's column", async () => {
        await renderCal(makeHost());
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(1));

        const scroll = document.querySelector("[data-quipulo-time-scroll]") as HTMLElement;
        expect(scroll.scrollTop).toBe(8 * 44);
        expect(document.querySelector(`[data-quipulo-col="${TODAY}"] [data-quipulo-now="1"]`)).toBeTruthy();
    });
});

describe("calendar preference normalization", () => {
    it("default view is week view; old data without view also falls back to week", () => {
        expect(DEFAULT_CAL_PREFS.view).toBe("week");
        expect(normalizeCalPrefs({}).view).toBe("week");
        expect(normalizeCalPrefs({ view: "day" }).view).toBe("day");
    });

    it("old data missing new fields gets defaults; non-strings in arrays filtered out", () => {
        const old = normalizeCalPrefs({ view: "week", weekStart: 0 });
        expect(old).toMatchObject({ view: "week", weekStart: 0, sidebarOpen: true, hiddenLists: [], hiddenCalendars: [] });
        const next = normalizeCalPrefs({ hiddenLists: ["Work", 3, null], hiddenCalendars: ["s1"], sidebarOpen: false });
        expect(next.hiddenLists).toEqual(["Work"]);
        expect(next.hiddenCalendars).toEqual(["s1"]);
        expect(next.sidebarOpen).toBe(false);
    });

    it("unsaved prefs (host returns defaults) opens calendar directly in week view", async () => {
        const host = makeHost({ prefs: { view: "week" } });
        render(<TabApp host={host} initialView="calendar" />);
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(7));
        expect(label()).toBe("Oct 5 – 11, 2026");
    });
});

describe("calendar · multi-day tasks and overdue", () => {
    it("month view shows a cross-day task on every day it spans", async () => {
        const host = makeHost({
            tasks: [task({ id: "SPAN", title: "Business trip", day: "20261013", due: "20261013", start: "20261009" })],
        });
        await renderCal(host);
        fireEvent.click(viewBtn("month"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card=\"SPAN\"]").length).toBeGreaterThanOrEqual(3));
    });

    it("overdue count includes tasks before the currently viewed range", async () => {
        const host = makeHost({ tasks: [task({ id: "OLD", day: "20260920", due: "20260920", overdue: true })] });
        await renderCal(host);
        await waitFor(() => expect(document.querySelector("[data-quipulo-cal-overdue]")?.textContent).toContain("1"));
    });

    it("only the due day exposes a resize handle for a cross-day timed task", async () => {
        const host = makeHost({
            tasks: [task({ id: "SPAN", title: "Multi-day", start: "202610091000", due: "202610111200", day: "20261011" })],
        });
        await renderCal(host);
        fireEvent.click(viewBtn("week"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(7));
        expect(document.querySelector("[data-quipulo-col=\"20261009\"] [data-quipulo-resize-handle=\"SPAN\"]")).toBeNull();
        expect(document.querySelector("[data-quipulo-col=\"20261010\"] [data-quipulo-resize-handle=\"SPAN\"]")).toBeNull();
        expect(document.querySelector("[data-quipulo-col=\"20261011\"] [data-quipulo-resize-handle=\"SPAN\"]")).not.toBeNull();
    });

    it("excludes completed tasks from the overdue count when showDone is on", async () => {
        const doneOld = task({ id: "DONE", title: "Done", day: "20260920", due: "20260920", overdue: true, done: "202609201200" });
        const host = makeHost({ tasks: [doneOld], prefs: { showDone: true } });
        await renderCal(host);
        expect(document.querySelector("[data-quipulo-cal-overdue]")).toBeNull();
    });

    it("all-day task remains visible in the week all-day area", async () => {
        const host = makeHost({ tasks: [task({ id: "ALL", day: TODAY, due: TODAY, title: "All-day task" })] });
        await renderCal(host);
        fireEvent.click(viewBtn("week"));
        await waitFor(() => expect(document.querySelector(`[data-quipulo-allday="${TODAY}"]`)?.textContent).toContain("All-day task"));
    });
});

describe("calendar · quick create fields and drag-select", () => {
    it("quick create expanded more: date / time / priority / list / repeat / tags all written", async () => {
        const host = makeHost({ lists: ["Work"] });
        await renderCal(host);
        fireEvent.click(document.querySelector("[data-quipulo-cal=\"new\"]") as HTMLElement);
        const input = document.querySelector("[data-quipulo-new-day]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "Write report" } });

        pickControlDate("new-end-date", "20261020");
        pickControlDate("new-start-date", "20261020");
        pickControlTime("new-start-time", "09", "30");
        pickControlTime("new-end-time", "10", "45");
        pickControlOption("new-priority", "high");
        pickControlOption("new-list", "Work");
        fireEvent.click(document.querySelector("[data-quipulo-new-more]") as HTMLElement);
        pickControlOption("new-repeat", "daily");
        fireEvent.change(document.querySelector("[data-quipulo-new-tags]") as HTMLInputElement, { target: { value: "Important Client" } });
        expect(document.querySelector("[data-quipulo-new-when]")?.textContent).toContain("09:30");

        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-new-save]") as HTMLElement);
        });
        expect(createdTask(host)).toMatchObject({
            title: "Write report",
            start: "202610200930",
            due: "202610201045",
            priority: "high",
            list: "Work",
            repeat: "FREQ=DAILY",
            tags: ["Important", "Client"],
        });
    });

    it("timeline drag-select 15-minute range → creates task starting at start time", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(1));

        const col = document.querySelector(`[data-quipulo-col="${TODAY}"]`) as HTMLElement;
        fireEvent.mouseDown(col, { button: 0, clientY: 88 });
        fireEvent.mouseMove(col, { clientY: 132 });
        expect(document.querySelector("[data-quipulo-time-selection]")).toBeTruthy();
        fireEvent.mouseUp(col, { clientY: 132, clientX: 10 });

        const input = document.querySelector("[data-quipulo-new-day]") as HTMLInputElement;
        expect(input).toBeTruthy();
        fireEvent.change(input, { target: { value: "Dragged out" } });
        await act(async () => {
            fireEvent.keyDown(input, { key: "Enter" });
        });
        expect(createdTask(host)).toMatchObject({
            title: "Dragged out", start: `${TODAY}0200`, due: `${TODAY}0300`,
        });
    });
});

describe("calendar · start/end time ranges", () => {
    it("timeline task block renders by start→due height and shows start/end times", async () => {
        const host = makeHost({
            tasks: [task({
                id: "R", title: "Review", start: `${TODAY}0900`, due: `${TODAY}1100`, day: TODAY,
            })],
        });
        await renderCal(host);
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(1));

        await waitFor(() => expect(document.querySelector("[data-quipulo-card=\"R\"]")).toBeTruthy());
        const chip = document.querySelector("[data-quipulo-card=\"R\"]") as HTMLElement;
        expect(chip.textContent).toContain("09:00–11:00");
        // 2 hours * 44px - 2px gap
        expect(chip.parentElement?.style.height).toBe("86px");
        expect(chip.style.height).toBe("100%");
    });

    it("peek card and editor dialog show and edit start/end times", async () => {
        const host = makeHost({
            tasks: [task({
                id: "A", title: "Review", start: `${TODAY}0900`, due: `${TODAY}1000`, day: TODAY,
            })],
        });
        await renderCal(host);
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-card]").length).toBe(1));
        fireEvent.click(document.querySelector("[data-quipulo-card=\"A\"]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-peek=\"A\"]")).toBeTruthy());
        const peek = document.querySelector("[data-quipulo-peek=\"A\"]") as HTMLElement;
        expect(peek.textContent).toContain("09:00 – 10:00");

        fireEvent.click(peek.querySelector("[data-quipulo-peek-edit]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).toBeTruthy());
        const dialog = document.querySelector("[data-quipulo-task-dialog]") as HTMLElement;
        expect(dialog.querySelector("[data-quipulo-control='start-time']")?.textContent).toContain("09:00");
        expect(dialog.querySelector("[data-quipulo-control='due-time']")?.textContent).toContain("10:00");

        pickControlTime("start-time", "09", "30");
        pickControlTime("due-time", "11", "00");
        await act(async () => {
            fireEvent.click(dialog.querySelector("[data-quipulo-task-dialog-save]") as HTMLElement);
        });
        await waitFor(() => expect(host.writeAttrs).toHaveBeenCalledWith("A", expect.objectContaining({
            [ATTR.start]: `${TODAY}0930`, [ATTR.due]: `${TODAY}1100`,
        })));
    });

    it("editor save updates the timeline block immediately while SQL still returns the old time", async () => {
        const host = makeHost({
            tasks: [task({
                id: "A", title: "Review", start: `${TODAY}0900`, due: `${TODAY}1000`, day: TODAY,
            })],
        });
        // Write succeeds, but the SQL snapshot stays stale (SiYuan index visibility lag)
        (host.writeAttrs as ReturnType<typeof vi.fn>).mockImplementation(async () => {});
        await renderCal(host);
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(1));
        await waitFor(() => expect(document.querySelector("[data-quipulo-card=\"A\"]")).toBeTruthy());
        expect(document.querySelector("[data-quipulo-card=\"A\"]")?.textContent).toContain("09:00–10:00");

        fireEvent.click(document.querySelector("[data-quipulo-card=\"A\"]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-peek=\"A\"]")).toBeTruthy());
        fireEvent.click(document.querySelector("[data-quipulo-peek-edit]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).toBeTruthy());
        pickControlTime("start-time", "09", "30");
        pickControlTime("due-time", "11", "00");
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-task-dialog-save]") as HTMLElement);
        });

        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog]")).toBeNull());
        await waitFor(() => {
            const chip = document.querySelector("[data-quipulo-card=\"A\"]") as HTMLElement;
            expect(chip.textContent).toContain("09:30–11:00");
            // 1.5h * 44px - 2px gap = 64px
            expect(chip.parentElement?.style.height).toBe("64px");
        });
    });
});

describe("calendar · quick-create selected block", () => {
    it("opening quick create draws selected time range on timeline; title updates live; disappears on cancel", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-col]").length).toBe(1));

        const col = document.querySelector(`[data-quipulo-col="${TODAY}"]`) as HTMLElement;
        fireEvent.click(col, { clientY: 88 });
        await waitFor(() => expect(document.querySelector("[data-quipulo-draft-block]")).toBeTruthy());
        let block = document.querySelector("[data-quipulo-draft-block]") as HTMLElement;
        expect(block.textContent).toContain("(Untitled)");
        expect(block.textContent).toContain("02:00 – 02:30");

        const input = document.querySelector("[data-quipulo-new-day]") as HTMLInputElement;
        fireEvent.change(input, { target: { value: "Write report" } });
        await waitFor(() => expect(document.querySelector("[data-quipulo-draft-block]")?.textContent).toContain("Write report"));

        // change end time: block duration/label follows
        pickControlTime("new-end-time", "04", "00");
        await waitFor(() => {
            block = document.querySelector("[data-quipulo-draft-block]") as HTMLElement;
            expect(block.textContent).toContain("02:00 – 04:00");
        });

        fireEvent.keyDown(input, { key: "Escape" });
        await waitFor(() => expect(document.querySelector("[data-quipulo-draft-block]")).toBe(null));
    });

    it("month view double-click cell: that cell highlights; highlight removed on cancel", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.doubleClick(document.querySelector("[data-quipulo-day=\"20261015\"]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-draft-day=\"1\"]")?.getAttribute("data-quipulo-day")).toBe("20261015"));

        const input = document.querySelector("[data-quipulo-new-day]") as HTMLInputElement;
        fireEvent.keyDown(input, { key: "Escape" });
        await waitFor(() => expect(document.querySelector("[data-quipulo-draft-day=\"1\"]")).toBe(null));
    });
});

describe("calendar · English mode", () => {
    it("title / weekdays / no Chinese lunar or holidays; settings hide Chinese-only options", async () => {
        const host = makeHost({ tasks: [task({ id: "E", title: "Plan", day: TODAY, due: TODAY })] });
        await renderCal(host, enI18n);
        expect(label()).toBe("October 2026");
        const weekdays = document.querySelector("[data-quipulo-cal-weekdays]")?.textContent ?? "";
        expect(weekdays).toContain("Mon");
        expect(weekdays).toContain("Sat");
        expect(document.querySelector(`[data-quipulo-day="${TODAY}"]`)?.textContent).not.toMatch(/[\u3400-\u9FFF]/);
        expect(host.holidays).not.toHaveBeenCalled();

        fireEvent.click(document.querySelector("[data-quipulo-cal=\"settings\"]") as HTMLElement);
        const panel = document.querySelector("[data-quipulo-cal-settings]") as HTMLElement;
        expect(panel.textContent).toContain("Display settings");
        expect(panel.textContent).toContain("Show completed tasks");
        expect(panel.textContent).not.toContain("Show lunar calendar");
        expect(panel.textContent).not.toContain("Show holidays & workdays");
    });

    it("subscription controls stay hidden in English settings", async () => {
        const host = makeHost();
        await renderCal(host, enI18n);
        fireEvent.click(document.querySelector("[data-quipulo-cal=\"settings\"]") as HTMLElement);
        const panel = document.querySelector("[data-quipulo-cal-settings]") as HTMLElement;
        expect(panel).toBeTruthy();
        expect(panel.querySelector("[data-quipulo-cal-sub-url]")).toBeNull();
        expect(panel.querySelector("[data-quipulo-cal-sub-add]")).toBeNull();
        expect(host.addCalendar).not.toHaveBeenCalled();
    });

    it("English week view uses English week title while subscribed events stay disabled", async () => {
        const sub: CalendarSub = { id: "s1", url: "https://x/c.ics", name: "", color: "#3f8ae0" };
        const ev: ExternalEvent = { id: "s1:e1", calendarId: "s1", name: "", color: "#3f8ae0", start: TODAY, end: "20261011", allDay: true };
        const host = makeHost({ subs: [sub], events: [ev], prefs: { view: "week" } });
        render(
            <I18nProvider value={enI18n}>
                <TabApp host={host} initialView="calendar" />
            </I18nProvider>,
        );
        await waitFor(() => expect(document.querySelector("[data-quipulo-cal=\"label\"]")?.textContent).toBe("Oct 5 – 11, 2026"));
        expect(host.events).not.toHaveBeenCalled();
        expect(document.querySelector("[data-quipulo-event=\"s1:e1\"]")).toBeNull();
    });
});

describe("calendar · task notebook", () => {
    it("quick create prefills the default parent document and lets the user override it or choose root", async () => {
        const host = makeHost();
        (host as unknown as Record<string, unknown>).defaultLocation = vi.fn(async () => ({ notebookId: "NB_TASK", parentDocId: "P1" }));
        (host.documents as ReturnType<typeof vi.fn>).mockResolvedValue([
            { id: "P1", title: "Project", hpath: "/Project" },
            { id: "P2", title: "Plan", hpath: "/Plan" },
        ]);
        await renderCal(host);
        fireEvent.click(document.querySelector("[data-quipulo-cal=\"new\"]") as HTMLElement);
        fireEvent.change(document.querySelector("[data-quipulo-new-day]") as HTMLInputElement, { target: { value: "Subtask" } });
        fireEvent.click(document.querySelector("[data-quipulo-new-more]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-control='new-location']")?.textContent).toContain("/Project"));
        pickControlOption("new-location", "P2");
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-new-save]") as HTMLElement);
        });
        expect(createdTask(host)).toMatchObject({ title: "Subtask", notebook: "NB_TASK", parentDocId: "P2" });

        fireEvent.click(document.querySelector("[data-quipulo-cal=\"new\"]") as HTMLElement);
        fireEvent.change(document.querySelector("[data-quipulo-new-day]") as HTMLInputElement, { target: { value: "Root task" } });
        fireEvent.click(document.querySelector("[data-quipulo-new-more]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-control='new-location']")?.textContent).toContain("/Project"));
        pickControlOption("new-location", "");
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-new-save]") as HTMLElement);
        });
        expect(createdTask(host)).toMatchObject({ title: "Root task", notebook: "NB_TASK", parentDocId: null });
    });

    it("quick create more allows choosing another notebook for single new task, passed to createTask", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(document.querySelector("[data-quipulo-cal=\"new\"]") as HTMLElement);
        fireEvent.change(document.querySelector("[data-quipulo-new-day]") as HTMLInputElement, { target: { value: "Buy materials" } });
        fireEvent.click(document.querySelector("[data-quipulo-new-more]") as HTMLElement);
        fireEvent.click(document.querySelector("[data-quipulo-control='new-location']")!);
        fireEvent.click(document.querySelector("[data-quipulo-location-notebook-toggle]")!);
        const optionEls = [...document.querySelectorAll("[data-quipulo-notebook-option]")];
        expect(optionEls.length).toBe(3);
        expect(document.querySelector("[data-quipulo-notebook-option='NB_WORK']")?.textContent).toContain("Work");
        fireEvent.click(document.querySelector("[data-quipulo-notebook-option='NB_WORK']")!);
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-new-save]") as HTMLElement);
        });
        expect(createdTask(host)).toMatchObject({ title: "Buy materials", notebook: "NB_WORK" });
    });

    it("editor dialog shows current notebook; changing and saving calls moveToLocation", async () => {
        const host = makeHost({
            tasks: [task({ id: "A", title: "Task one", day: TODAY, due: TODAY })],
        });
        await renderCal(host);
        fireEvent.click(document.querySelector("[data-quipulo-card=\"A\"]") as HTMLElement);
        fireEvent.click(document.querySelector("[data-quipulo-peek-edit]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-control='notebook']")).toBeTruthy());
        pickNotebook("notebook", "NB_WORK");
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-task-dialog-save]") as HTMLElement);
        });
        await waitFor(() => expect(host.moveToLocation).toHaveBeenCalledWith("A", { notebookId: "NB_WORK", parentDocId: null }));
    });

    it("subtasks show containing notebook read-only, no move selector", async () => {
        const host = makeHost({
            tasks: [task({ id: "S", title: "Subtask", day: TODAY, due: TODAY })],
        });
        (host.locationOf as ReturnType<typeof vi.fn>).mockResolvedValue({
            notebookId: "NB_TASK", notebookName: "Tasks", movable: false,
        });
        await renderCal(host);
        fireEvent.click(document.querySelector("[data-quipulo-card=\"S\"]") as HTMLElement);
        fireEvent.click(document.querySelector("[data-quipulo-peek-edit]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-task-dialog-notebook-readonly]")).toBeTruthy());
        expect(document.querySelector("[data-quipulo-control='notebook']")).toBeNull();
        expect(document.querySelector("[data-quipulo-task-dialog-notebook-readonly]")?.textContent).toContain("Tasks");
    });
});

describe("calendar · load failure and retry", () => {
    it("load failure shows error state instead of empty calendar; retry then draws tasks", async () => {
        const host = makeHost({ tasks: [task({ id: "E1", title: "Appears after retry", day: TODAY, due: TODAY })] });
        let fail = true;
        (host.loadRange as ReturnType<typeof vi.fn>).mockImplementation(async () => {
            if (fail) {
                throw new Error("boom");
            }
            return [task({ id: "E1", title: "Appears after retry", day: TODAY, due: TODAY })];
        });
        render(
            <I18nProvider value={enI18n}>
                <TabApp host={host} initialView="calendar" />
            </I18nProvider>,
        );
        await waitFor(() => expect(document.querySelector("[data-quipulo-state='error']")).not.toBeNull());
        expect(document.querySelector("[data-quipulo-state='error']")?.textContent).toContain("boom");
        fail = false;
        await act(async () => {
            fireEvent.click(document.querySelector("[data-quipulo-retry='1']")!);
        });
        await waitFor(() => expect(document.querySelector("[data-quipulo-day]")).not.toBeNull());
        await waitFor(() => expect(document.querySelector("[data-quipulo-card='E1']")).not.toBeNull());
    });
});

describe("calendar · session state and drag feedback", () => {
    it("returning to calendar keeps the previously browsed month and view", async () => {
        const host = makeHost();
        await renderCal(host);
        fireEvent.click(document.querySelector("[data-quipulo-cal=\"next\"]") as HTMLElement);
        await waitFor(() => expect(document.querySelector("[data-quipulo-cal=\"label\"]")?.textContent).toContain("November"));

        cleanup();
        render(
            <I18nProvider value={enI18n}>
                <TabApp host={host} initialView="calendar" />
            </I18nProvider>,
        );
        await waitFor(() => expect(document.querySelectorAll("[data-quipulo-day]").length).toBe(42));
        expect(document.querySelector("[data-quipulo-cal=\"label\"]")?.textContent).toContain("November");
    });

    it("task chip is keyboard reachable and Enter opens its peek", async () => {
        const host = makeHost({ tasks: [task({ id: "K1", title: "Keyboard task" })] });
        await renderCal(host);
        const card = document.querySelector("[data-quipulo-card='K1']") as HTMLElement;
        expect(card.getAttribute("tabindex")).toBe("0");
        fireEvent.keyDown(card, { key: "Enter" });
        await waitFor(() => expect(document.querySelector("[data-quipulo-peek='K1']")).toBeTruthy());
    });

    it("dragging a timed task's resize handle previews live and commits the new end time", async () => {
        const host = makeHost({
            tasks: [task({
                id: "R", title: "Review", start: `${TODAY}0900`, due: `${TODAY}1000`, day: TODAY,
            })],
        });
        await renderCal(host);
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(document.querySelector("[data-quipulo-resize-handle='R']")).toBeTruthy());
        const handle = document.querySelector("[data-quipulo-resize-handle='R']") as HTMLElement;
        fireEvent.mouseDown(handle, { clientY: 100, button: 0 });
        fireEvent(window, new MouseEvent("mousemove", { bubbles: true, clientY: 188 }));
        await waitFor(() => {
            const chip = document.querySelector("[data-quipulo-card='R']") as HTMLElement;
            expect(chip.textContent).toContain("09:00–12:00");
            expect(chip.parentElement?.style.height).toBe("130px");
        });
        fireEvent(window, new MouseEvent("mouseup", { bubbles: true, clientY: 188 }));
        await waitFor(() => expect(host.setRange).toHaveBeenCalledWith("R", `${TODAY}0900`, `${TODAY}1200`));
        expect(host.writeAttrs).not.toHaveBeenCalled();
    });

    it("dragging over the time grid shows a snapped preview block with start/end", async () => {
        const host = makeHost({
            tasks: [task({ id: "R", title: "Review", start: `${TODAY}0900`, due: `${TODAY}1000`, day: TODAY })],
        });
        await renderCal(host);
        fireEvent.click(viewBtn("day"));
        await waitFor(() => expect(document.querySelector(`[data-quipulo-col="${TODAY}"]`)).toBeTruthy());
        const col = document.querySelector(`[data-quipulo-col="${TODAY}"]`) as HTMLElement;
        col.getBoundingClientRect = () => ({
            top: 0, left: 0, bottom: 1056, right: 200, width: 200, height: 1056,
            x: 0, y: 0, toJSON: () => ({}),
        });
        fireEvent(col, new MouseEvent("dragover", { bubbles: true, cancelable: true, clientY: 88 }));
        await waitFor(() => {
            const preview = document.querySelector("[data-quipulo-drag-preview='1']");
            expect(preview?.textContent).toContain("02:00 – 02:30");
        });
        fireEvent.dragLeave(col);
        await waitFor(() => expect(document.querySelector("[data-quipulo-drag-preview='1']")).toBeNull());
    });
});
