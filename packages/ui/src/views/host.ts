/**
 * The **only interface** between the view layer and SiYuan.
 *
 * Components never touch SiYuan APIs directly — everything goes through this host. Why:
 *   1. React components can render outside SiYuan (tests, Storybook)
 *   2. Decisions like "how to fetch, where to write" stay in host implementations, not scattered in JSX
 */

import type { BodyBlock } from "@quipulo/core/model/body";
import type { NewTask } from "@quipulo/core/model/newTask";
import type { Priority } from "@quipulo/core/model/priority";
/** View types: 5 smart lists + 4 dedicated views */
import type { MessageKey } from "@quipulo/i18n";
import type { HolidayMap } from "./holiday";
import type { LocalWriteIntent } from "./localWrites";
import type { ViewTask } from "./model";
import type { SmartListId } from "./query";

import type { SeriesPoint } from "./stats";
import type { CalView, WeekStart } from "./timegrid";

export type ViewId = SmartListId | "board" | "calendar" | "matrix" | "stats";

/**
 * Sidebar navigation items.
 *
 * `icon` is a SiYuan icon font name (`iconXxx`) or a custom-drawn name from `icons.tsx`
 * (`quipuloXxx` — these meanings aren't in the official icon set). Why icons in navigation: the 10 fixed
 * lists are the main wayfinding surface, and icon + text scans faster than text alone; SiYuan's own dock,
 * document tree and block menus all have icons, so text-only navigation would feel "non-native".
 */
export const VIEW_TABS: { id: ViewId; labelKey: MessageKey; group: "smart" | "view"; icon: string }[] = [
    { id: "today", labelKey: "view.today", group: "smart", icon: "quipuloToday" },
    { id: "tomorrow", labelKey: "view.tomorrow", group: "smart", icon: "quipuloTomorrow" },
    { id: "next7", labelKey: "view.next7", group: "smart", icon: "quipuloNext7" },
    { id: "inbox", labelKey: "view.inbox", group: "smart", icon: "iconInbox" },
    { id: "all", labelKey: "view.all", group: "smart", icon: "iconList" },
    { id: "done", labelKey: "view.done", group: "smart", icon: "iconCheck" },
    { id: "board", labelKey: "view.board", group: "view", icon: "iconBoard" },
    { id: "calendar", labelKey: "view.calendar", group: "view", icon: "iconCalendar" },
    { id: "matrix", labelKey: "view.matrix", group: "view", icon: "iconLayoutGrid" },
    { id: "stats", labelKey: "view.stats", group: "view", icon: "quipuloStats" },
];

/** Error codes for adding a subscription (translated per locale by Calendar.tsx) */
export type CalendarDataErrorCode = "invalid-url" | "duplicate-url";

export interface CalendarSub {
    id: string;
    url: string;
    name: string;
    color: string;
}

/** An external event from a subscribed calendar (read-only, not a SiYuan document) */
export interface ExternalEvent {
    id: string;
    calendarId: string;
    name: string;
    color: string;
    /** `yyyyMMdd` or `yyyyMMddHHmm` */
    start: string;
    /** End exclusive */
    end: string;
    allDay: boolean;
}

/** An open notebook in SiYuan (for the task notebook picker) */
export interface TaskNotebook {
    id: string;
    name: string;
    /** SiYuan notebook icon (hex emoji code point returned by lsNotebooks) */
    icon?: string;
}

/** A document option in a notebook location picker. */
export interface TaskDocOption {
    id: string;
    title: string;
    hpath: string;
}

/** Where a task currently lives. `movable=false` only for a subtask whose parent document is itself a task. */
export interface TaskLocation {
    notebookId: string;
    notebookName: string;
    notebookIcon?: string;
    /** Immediate parent document, when nested under another document. */
    parentDocId?: string;
    parentDocTitle?: string;
    /** True only when the parent document is a task (the task is a subtask). */
    parentIsTask?: boolean;
    movable: boolean;
}

/** Destination for moving a task. */
export interface TaskLocationTarget {
    notebookId: string;
    parentDocId?: string | null;
}

/** Calendar display preferences (persisted in plugin storage) */
export interface CalPrefs {
    view: CalView;
    weekStart: WeekStart;
    /** Also draw completed tasks */
    showDone: boolean;
    /** Show lunar dates in cells */
    showLunar: boolean;
    /** Show holidays/workday shifts in cells */
    showHoliday: boolean;
    /** Left calendar sidebar expanded */
    sidebarOpen: boolean;
    /** Hidden task list names (empty string = Inbox) */
    hiddenLists: string[];
    /** Hidden subscribed calendar ids */
    hiddenCalendars: string[];
}

export const DEFAULT_CAL_PREFS: CalPrefs = {
    view: "week", weekStart: 1, showDone: false, showLunar: true, showHoliday: true,
    sidebarOpen: true, hiddenLists: [], hiddenCalendars: [],
};

const stringList = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Normalize values read externally (storage/old versions) into valid preferences */
export function normalizeCalPrefs(raw: unknown): CalPrefs {
    const o = (raw != null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const b = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
    return {
        view: o.view === "week" || o.view === "day" || o.view === "month" ? o.view : DEFAULT_CAL_PREFS.view,
        weekStart: o.weekStart === 0 ? 0 : 1,
        showDone: b(o.showDone, DEFAULT_CAL_PREFS.showDone),
        showLunar: b(o.showLunar, DEFAULT_CAL_PREFS.showLunar),
        showHoliday: b(o.showHoliday, DEFAULT_CAL_PREFS.showHoliday),
        sidebarOpen: b(o.sidebarOpen, DEFAULT_CAL_PREFS.sidebarOpen),
        hiddenLists: stringList(o.hiddenLists),
        hiddenCalendars: stringList(o.hiddenCalendars),
    };
}

export interface ViewHost {
    /** Today (yyyyMMdd). Not read inside components, so tests can inject it. */
    today: () => string;
    /** Current time, `yyyyMMddHHmm` — for locally computing completion time in optimistic updates */
    nowStamp: () => string;
    /** Fetch tasks for a view */
    load: (view: ViewId, today: string) => Promise<ViewTask[]>;
    /**
     * List and sidebar counts fetched **in one call** (same SQL, same snapshot).
     *
     * Why not two calls: when `load` and `counts` run in parallel they **can straddle
     * the index commit** — counts already saw the write, the list hadn't. Caught on real devices:
     * `items=1 but counts.done=2`: the overlay was correctly kept, and the difference was added onto a base
     * that already included it, double-counting. The queries are tens of ms apart, so intermittent.
     */
    loadWithCounts: (view: ViewId, today: string) => Promise<{
        tasks: ViewTask[];
        counts: Record<SmartListId, number>;
    }>;
    /** Sidebar counts */
    counts: (today: string) => Promise<Record<SmartListId, number>>;
    /** All list names ever used (board columns need them: taskless lists must appear or cards can't be dragged in) */
    lists: () => Promise<string[]>;
    /**
     * List names + their **open** counts (the number right of "My lists" in the drawer).
     *
     * A separate method rather than changing `lists`' signature: `lists()`'s three callers
     * (board / calendar / quick-create) only need names; counts are useless to them.
     * Count semantics share the source with smart lists, so both sets are comparable in the drawer.
     */
    listsWithCounts: () => Promise<{ name: string; count: number }[]>;
    /** Fetch tasks in a date range (calendar), start inclusive end exclusive; `includeDone` also fetches completed */
    loadRange: (from: string, to: string, includeDone?: boolean) => Promise<ViewTask[]>;
    /** Created / completed trends for the last N days (stats) */
    trends: (today: string, days: number) => Promise<{ created: SeriesPoint[]; done: SeriesPoint[] }>;
    /** Distribution of open tasks (stats) */
    distributions: () => Promise<{ byList: { name: string; c: number }[]; byPriority: { p: string; c: number }[] }>;
    /** Toggle done / undone (handles recurring task generation internally) */
    toggleDone: (id: string) => Promise<void>;
    /**
     * Pin / unpin.
     *
     * It's a **list-layer** action (row "⋯" menu), so it must live on ViewHost.
     */
    setPin: (id: string, pinned: boolean) => Promise<void>;
    /**
     * Abandon / unabandon.
     *
     * Abandon ≠ delete: the document remains and isn't trashed, it just stops appearing in task lists.
     * Different semantics, so two separate entries (delete is a **danger** item, placed lower in the menu).
     */
    setAbandon: (id: string, abandoned: boolean) => Promise<void>;
    /** Locate this block in its document */
    openBlock: (id: string) => void;
    /**
     * Open this task's "details": desktop opens the task document (body and attributes both live there),
     * App opens the task detail page. Exact form is up to the host.
     */
    openDetail: (id: string) => void;
    /** Set due date; null = clear */
    setDue: (id: string, due: string | null) => Promise<void>;
    /** Set start and due together (calendar time blocks); null = clear */
    setRange: (id: string, start: string | null, due: string | null) => Promise<void>;
    /** Set priority */
    setPriority: (id: string, priority: Priority) => Promise<void>;
    /** Set list name; empty string = remove from lists (Inbox) */
    setList: (id: string, list: string) => Promise<void>;
    /** Rename a list across all tasks carrying it; merges into an existing target list */
    renameList?: (from: string, to: string) => Promise<void>;
    /**
     * Set recurrence rule (RRULE string); null = clear.
     * The value must come from `@quipulo/core`'s `formatRule` / `fromPreset` —
     * that's the single copy shared by plugin and views.
     */
    setRepeat: (id: string, rule: string | null) => Promise<void>;
    /**
     * Create a task (= create a document). **Returns the new document id** (callers may select it next).
     *
     * Takes **a whole task**, not just title + date: a "one line" like `*tomorrow !high ~work`
     * naturally carries multiple attributes; only two parameters would force it back into "create then edit" multi-step flows.
     */
    createTask: (input: NewTask) => Promise<string | null>;
    /** Open notebooks tasks can land/move into */
    notebooks?: () => Promise<TaskNotebook[]>;
    /** Which notebook/parent document a task is in; null if unknown or not indexed yet */
    locationOf?: (id: string) => Promise<TaskLocation | null>;
    /** Documents in one notebook (for parent-document pickers) */
    documents?: (notebookId: string) => Promise<TaskDocOption[]>;
    /** Resolved default location for new tasks; null when the saved default is unavailable */
    defaultLocation?: () => Promise<TaskLocationTarget | null>;
    /** Move a task to a notebook root or under a document in that notebook (subtasks are rejected) */
    moveToLocation?: (id: string, target: TaskLocationTarget) => Promise<void>;
    /** Write back attribute patches from the unified task edit dialog (waits until visible) */
    writeAttrs?: (id: string, patch: Record<string, string>) => Promise<void>;
    /* ── Position is relationship: subtask = subdocument ── */
    /** Direct subtasks of a task */
    childTasks: (parentId: string) => Promise<{ id: string; title: string }[]>;
    /**
     * Create a subtask (= create a subdocument under the parent).
     *
     * Takes **a whole task** (subtasks are also typed in one line: `Write report *tomorrow 9am !high`);
     * also accepts a **bare title string** — parsed by `newTaskFromInput` in `core/model/newTask`.
     */
    addSubTask: (parentId: string, input: NewTask | string) => Promise<void>;
    /** Link parent: attach a task under the target (any depth in one step) */
    linkToParent: (taskId: string, parentId: string) => Promise<void>;
    /** Detach parent: move back to the notebook top level */
    detach: (taskId: string) => Promise<void>;
    /** Rename document (= rename task) */
    renameTask: (id: string, title: string) => Promise<void>;
    /** Set tags (SiYuan native tags attribute; SiYuan indexes automatically) */
    setTags: (id: string, tags: string[]) => Promise<void>;
    /* ── Used by the detail page / App body editing (desktop leaves the body to SiYuan's native editor) ── */
    /** Read all attributes of the task (for showing current values on the detail page) */
    attrsOf: (id: string) => Promise<Record<string, string>>;
    /**
     * Read the body (**whole document tree**; block types are classified by the render layer's `bodyTypes.classifyBlock`).
     */
    body: (id: string) => Promise<BodyBlock[]>;
    /** Append a body paragraph (**append only**, existing blocks untouched) */
    appendBody: (id: string, text: string) => Promise<void>;
    /**
     * Edit a body paragraph. `blockId` is the **paragraph block id** (every item returned by `body()` has one).
     *
     * Every editor action applies locally first (optimistic), then writes back here — kernel indexing has a 2.5–4s delay
     * and may not even be reachable, so callers shouldn't await a re-read on this path.
     */
    updateBody: (blockId: string, text: string) => Promise<void>;
    /** Remove a body paragraph */
    removeBody: (blockId: string) => Promise<void>;
    /**
     * Insert a paragraph after a block, **returning the new block id** (`afterId` null appends at the end).
     * Consecutive inserts must get the id — the next paragraph anchors on the previous one (waiting for the kernel id is much faster than waiting for SQL indexing).
     */
    insertBodyAfter: (afterId: string | null, text: string) => Promise<string | null>;
    /** Insert at the very start of the body (= after the title block, not before the title) */
    insertBodyFirst: (taskId: string, text: string) => Promise<string | null>;
    /** Move a paragraph **after** `afterId` (`afterId` null = move to front) — real reorder, not content edit */
    moveBody: (id: string, afterId: string | null) => Promise<void>;
    /** Delete this task (= delete document, goes to SiYuan trash) */
    removeTask: (id: string) => Promise<void>;

    /** Notify views to refresh on external changes (edits in SiYuan); returns an unsubscribe */
    subscribe?: (onChange: () => void) => () => void;
    /** Lightweight toast */
    toast?: (message: string) => void;

    /* ── View state shared with left dock navigation (all optional: absent means Tab-only mode) ── */
    /** Current selected view (source of truth is the left dock); falls back to initialView */
    currentView?: () => ViewId;
    /** Subscribe to left dock view switches */
    subscribeView?: (fn: (view: ViewId) => void) => () => void;
    /** Publish store-computed counts (with local optimistic values) to the left dock */
    publishCounts?: (counts: Record<SmartListId, number>) => void;
    /** Consume a pending "new task" intent from the left dock (set before the tab/list mounted) */
    consumeNewTask?: () => boolean;
    /** Local write hints from block menus, the title menu, the task doc bar and task promotion */
    subscribeLocalWrites?: (fn: (intent: LocalWriteIntent) => void) => () => void;

    /* ── Calendar-specific (all optional: degrade automatically when absent) ── */
    /** Holiday/workday-shift map for a year (empty map when unavailable) */
    holidays?: (year: number) => Promise<HolidayMap>;
    /** Subscribed third-party calendars */
    calendars?: () => Promise<CalendarSub[]>;
    /** Add an ICS subscription */
    addCalendar?: (input: { url: string; name?: string; color?: string; fallbackName?: string }) => Promise<void>;
    /** Remove a subscription */
    removeCalendar?: (id: string) => Promise<void>;
    /** External events within a range (read-only) */
    events?: (from: string, to: string) => Promise<ExternalEvent[]>;
    /** Read calendar display preferences */
    calPrefs?: () => Promise<CalPrefs>;
    /** Write calendar display preferences */
    saveCalPrefs?: (p: CalPrefs) => Promise<void>;
}
