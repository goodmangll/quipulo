// @vitest-environment happy-dom
import type { ViewHost } from "../../src/views/host";
import type { ViewTask } from "../../src/views/model";
import type { NavDockHost } from "../../src/views/NavDock";
import { ATTR } from "@quipulo/core/model/attrs";
import { enI18n } from "@quipulo/i18n";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../../src/i18n/context";
import { buildBlockMenuItems } from "../../src/panel/blockMenu";
import { calendarCulture } from "../../src/views/calendarCulture";
import { EventPeek, TaskPeek } from "../../src/views/CalendarPeek";
import { CalendarSettings } from "../../src/views/CalendarSettings";
import { CalendarSidebar } from "../../src/views/CalendarSidebar";
import { calendarErrorMessage, eventDisplayName } from "../../src/views/calendarText";
import { DEFAULT_CAL_PREFS } from "../../src/views/host";
import { NavDock } from "../../src/views/NavDock";
import { previewLine } from "../../src/views/quickPreview";
import { buildRowMenu } from "../../src/views/rowMenu";
import { TabApp } from "../../src/views/TabApp";
import { TaskCreateDialog, useTaskCreateDraft } from "../../src/views/TaskCreateDialog";
import { TaskDocBar } from "../../src/views/TaskDocBar";

afterEach(cleanup);

const CJK = /[\u3400-\u9FFF]/;
const noCjk = (text: string | null | undefined): void => {
    expect(text ?? "").not.toMatch(CJK);
};

const TODAY = "20261010";

function task(over: Partial<ViewTask> = {}): ViewTask {
    return {
        id: "T1", title: "Plan", due: TODAY, start: null, day: TODAY,
        priority: "high", list: "Work", repeat: null, hasReminder: false,
        path: "/Plan", done: null, pinned: false,
        overdue: false, isToday: true, tags: [],
        ...over,
    };
}

describe("i18n · navigation and pure functions", () => {
    it("NavDock in English and data-quipulo-nav uses stable view ids", async () => {
        const selectView = vi.fn();
        const host: NavDockHost = {
            today: () => TODAY,
            counts: vi.fn(async () => ({ today: 1, tomorrow: 0, next7: 1, inbox: 0, all: 1, done: 0 })),
            currentView: () => "today",
            subscribeView: () => () => {},
            selectView,
        };
        const { container } = render(<I18nProvider value={enI18n}><NavDock host={host} /></I18nProvider>);
        await waitFor(() => expect(container.textContent).toContain("Today"));
        expect(container.textContent).toContain("Smart lists");
        expect(container.textContent).toContain("Board");
        expect(container.textContent).toContain("Calendar");
        noCjk(container.textContent);
        const todayBtn = container.querySelector("[data-quipulo-nav=\"today\"]") as HTMLElement;
        expect(todayBtn).toBeTruthy();
        fireEvent.click(container.querySelector("[data-quipulo-nav=\"board\"]") as HTMLElement);
        expect(selectView).toHaveBeenCalledWith("board");
    });

    it("row menu / quick syntax pure functions are all English", () => {
        const t = task({ list: "", pinned: false });
        const menu = buildRowMenu({ task: t, lists: ["Work"], i18n: enI18n });
        const labels = menu[0].items.map(i => i.label);
        expect(labels).toEqual(["Pin", "Abandon", "Move to list", "Open document", "Delete"]);
        const moveSub = menu[0].items.find(i => i.id === "act:move")?.submenu ?? [];
        expect(moveSub.map(i => i.label)).toEqual(["Inbox", "Work"]);
        noCjk(JSON.stringify({ labels, moveSub }));
        expect(previewLine({ title: "x", due: "202610110900", priority: "high", repeat: "FREQ=DAILY", tags: ["q"] }, TODAY, null, enI18n))
            .toBe("Tomorrow 09:00 · Priority: High · daily · #q");
    });

    it("block menu English labels and error messages", async () => {
        const onError = vi.fn();
        const deps = {
            i18n: enI18n,
            now: () => new Date("2026-10-10T10:00:00"),
            readAttrs: vi.fn(async () => ({})),
            writeAttrs: vi.fn(async () => { throw new Error("boom"); }),
            promoteToTask: async () => { throw new Error("promote boom"); },
            onError,
        };
        const items = buildBlockMenuItems({ id: "T1", isTask: true }, deps);
        expect(items.map(i => i.label)).toEqual([
            "Today", "Tomorrow", "Day after tomorrow", "Clear due date",
            "Priority: High", "Priority: Medium", "Priority: Low", "Clear priority",
            "Remove task status",
        ]);
        const nonTask = buildBlockMenuItems({ id: "B1", isTask: false }, deps);
        expect(nonTask[0].label).toBe("Convert to task (create document)");
        await nonTask[0].click();
        expect(onError).toHaveBeenCalledWith("promote boom");
        const today = items.find(i => i.label === "Today");
        await today?.click();
        expect(onError).toHaveBeenCalledWith("boom");
        noCjk(items.map(i => i.label).join(" "));
    });

    it("calendar culture/event/error helpers in English", () => {
        expect(calendarCulture({ showLunar: true, showHoliday: true }, "en_US")).toEqual({ showLunar: false, showHoliday: false });
        expect(calendarCulture({ showLunar: true, showHoliday: true }, "zh_CN")).toEqual({ showLunar: true, showHoliday: true });
        expect(eventDisplayName({ name: "" }, enI18n)).toBe("(Untitled)");
        expect(calendarErrorMessage({ code: "invalid-url" }, enI18n)).toBe("Subscription URL must be an http(s) URL");
        expect(calendarErrorMessage({ code: "duplicate-url" }, enI18n)).toBe("This URL is already subscribed");
        expect(calendarErrorMessage(new Error("x"), enI18n)).toBe("Quipulo: x");
    });
});

describe("i18n · React component English mount points", () => {
    it("TaskCreateDialog English placeholder / aria / preview line", () => {
        function Harness() {
            const draft = useTaskCreateDraft({ today: TODAY, defaultStart: "", defaultDue: "" });
            return (
                <TaskCreateDialog
                    today={TODAY}
                    anchor={{ x: 10, y: 10 }}
                    defaultDay={TODAY}
                    title={draft.title}
                    onTitleChange={draft.setTitle}
                    fields={draft.fields}
                    hint={draft.hint}
                    onPatchFields={draft.patchFields}
                    lists={[]}
                    onSubmit={() => {}}
                    onCancel={() => {}}
                />
            );
        }
        render(<I18nProvider value={enI18n}><Harness /></I18nProvider>);
        const input = document.querySelector("[data-quipulo-new-title]") as HTMLInputElement;
        expect(input.placeholder).toBe("Write report *tomorrow9:00 !high ~work");
        expect(input.getAttribute("aria-label")).toBe("New task title");
        fireEvent.change(input, { target: { value: "Write report *tomorrow9:00 !high ^daily #q" } });
        const preview = document.querySelector("[data-quipulo-new-preview]")?.textContent ?? "";
        expect(preview).toContain("Priority: High");
        expect(preview).toContain("Tomorrow 09:00");
        expect(preview).toContain("#q");
        noCjk(document.body.textContent);
    });

    it("TaskDocBar in English", () => {
        const { container } = render(
            <I18nProvider value={enI18n}>
                <TaskDocBar
                    attrs={{ [ATTR.task]: "1", [ATTR.due]: "20261009", [ATTR.done]: "202610101200", [ATTR.pri]: "1" }}
                    today={TODAY}
                    onToggleDone={() => {}}
                />
            </I18nProvider>,
        );
        expect(container.textContent).toContain("Completed 10-10");
        expect(container.textContent).toContain("High");
        noCjk(container.textContent);
    });

    it("calendar sidebar / settings / quick create / peek cards in English", async () => {
        const common = render(
            <I18nProvider value={enI18n}>
                <div>
                    <CalendarSidebar
                        anchor={TODAY} today={TODAY} prefs={{ ...DEFAULT_CAL_PREFS }} lists={["Work"]} subs={[]}
                        markedDays={new Set()} onPickDay={() => {}} onShiftMonth={() => {}}
                        onToggleList={() => {}} onToggleCalendar={() => {}} onManageSubs={() => {}}
                    />
                    <CalendarSettings
                        prefs={{ ...DEFAULT_CAL_PREFS }} subs={[]} onChange={() => {}} onAdd={() => {}}
                        onRemove={() => {}} onClose={() => {}}
                    />
                    <TaskCreateDialog
                        today={TODAY}
                        anchor={{ x: 10, y: 10 }}
                        defaultDay={TODAY}
                        title=""
                        onTitleChange={() => {}}
                        fields={{ start: `${TODAY}0900`, due: `${TODAY}1000`, priority: "none", list: "", repeat: "", tags: [] }}
                        hint=""
                        onPatchFields={() => {}}
                        lists={["Work"]}
                        onSubmit={() => {}}
                        onCancel={() => {}}
                    />
                    <TaskPeek
                        task={task({ due: `${TODAY}1000`, start: `${TODAY}0900` })} anchor={{ x: 10, y: 10 }}
                        onClose={() => {}} onToggleDone={() => {}} onEdit={() => {}} onOpenDoc={() => {}} onDelete={() => {}}
                    />
                    <EventPeek
                        event={{ id: "e1", calendarId: "s1", name: "", color: "#3f8ae0", start: TODAY, end: "20261011", allDay: true }}
                        calendarName="" anchor={{ x: 10, y: 10 }} onClose={() => {}}
                    />
                </div>
            </I18nProvider>,
        );
        await waitFor(() => expect(common.getByText("My lists")).toBeTruthy());
        const text = document.body.textContent ?? "";
        expect(text).toContain("October 2026");
        expect(text).toContain("Mon");
        expect(text).toContain("Display settings");
        expect(text).toContain("Show completed tasks");
        expect(text).not.toContain("Show lunar calendar");
        expect(text).toContain("New task");
        expect(text).toContain("Start");
        expect(text).toContain("End");
        expect(text).toContain("Priority: High");
        expect(text).toContain("(Untitled)");
        expect(text).toContain("Calendar subscription");
        expect(text).toContain("Read only");
        fireEvent.click(document.querySelector("[data-quipulo-peek-delete]") as HTMLElement);
        await waitFor(() => expect(document.body.textContent).toContain("Confirm delete"));
        noCjk(document.body.textContent);
    });

    it("list rename menu and dialog in English", () => {
        render(
            <I18nProvider value={enI18n}>
                <CalendarSidebar
                    anchor={TODAY} today={TODAY} prefs={{ ...DEFAULT_CAL_PREFS }} lists={["Work", "Life"]} subs={[]}
                    markedDays={new Set()} onPickDay={() => {}} onShiftMonth={() => {}}
                    onToggleList={() => {}} onToggleCalendar={() => {}} onManageSubs={() => {}}
                    onRenameList={() => {}}
                />
            </I18nProvider>,
        );
        fireEvent.click(document.querySelector("[data-quipulo-cal-list-menu=\"Work\"]") as HTMLElement);
        expect(document.body.textContent).toContain("Rename list");
        fireEvent.click(document.querySelector("[data-quipulo-list-menu-item=\"rename\"]") as HTMLElement);
        const input = document.querySelector("[data-quipulo-list-rename-input]") as HTMLInputElement;
        expect(input.getAttribute("aria-label")).toBe("List name");
        fireEvent.change(input, { target: { value: "Life" } });
        expect(document.body.textContent).toContain("tasks will merge into it");
        fireEvent.change(input, { target: { value: "" } });
        expect(document.body.textContent).toContain("List name cannot be empty");
        noCjk(document.body.textContent);
    });

    it("TabApp English title, plural counts, and refresh button", async () => {
        const host = {
            today: () => TODAY,
            nowStamp: () => `${TODAY}1200`,
            loadWithCounts: vi.fn(async () => ({ tasks: [task()], counts: { today: 1, tomorrow: 0, next7: 1, inbox: 0, all: 1, done: 0 } })),
            counts: vi.fn(), lists: vi.fn(async () => ["Work"]), listsWithCounts: vi.fn(async () => []),
            loadRange: vi.fn(async () => []), trends: vi.fn(), distributions: vi.fn(),
            toggleDone: vi.fn(), openBlock: vi.fn(), openDetail: vi.fn(), setDue: vi.fn(), setPriority: vi.fn(),
            setList: vi.fn(), createTask: vi.fn(), childTasks: vi.fn(async () => []), addSubTask: vi.fn(),
            linkToParent: vi.fn(), detach: vi.fn(), renameTask: vi.fn(), setTags: vi.fn(),
        } as unknown as ViewHost;
        const { container } = render(
            <I18nProvider value={enI18n}><TabApp host={host} /></I18nProvider>,
        );
        await waitFor(() => expect(container.textContent).toContain("1 item"));
        expect(container.textContent).toContain("Today");
        expect(container.textContent).toContain("Refresh");
        expect(container.textContent).not.toMatch(CJK);
    });
});
