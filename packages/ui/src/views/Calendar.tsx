/**
 * Calendar: month / week / day views + left filter sidebar + peek cards + quick create + unified task edit dialog.
 *
 * This layer only orchestrates: state, data fetching, turning interactions into store/host calls; layout goes to
 * MonthView / TimeGridView / CalendarSidebar / CalendarPeek / TaskCreateDialog.
 *
 * All writes go through the store (apply locally first, then write to the database, then reconcile), so dragging doesn't wait for SiYuan's ~2.5s index delay.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type {
    DragEvent as ReactDragEvent,
    MouseEvent as ReactMouseEvent, WheelEvent as ReactWheelEvent,
} from "react";
import type { TaskStore } from "../store/taskStore";
import type { HolidayMap } from "./holiday";
import type { CalendarSub, CalPrefs, ExternalEvent, TaskLocation, TaskLocationTarget, TaskNotebook, ViewHost } from "./host";
import type { PendingListRename } from "./listRename";
import type { ViewTask } from "./model";
import type { TaskEditorChange } from "./TaskEditorDialog";
import type { CalView } from "./timegrid";
import type { DraftPreview } from "./TimeGridView";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n/context";
import { color, font, muted, radius, space, surface } from "../theme/tokens";
import { isInMonth, monthGrid, monthTaskCount, moveTaskToDay, overdueTasks, resizeTaskOnDay, shiftMonth } from "./calendar";
import { calendarCulture } from "./calendarCulture";
import { EventPeek, TaskPeek } from "./CalendarPeek";
import { CalendarSettings } from "./CalendarSettings";
import { CalendarSidebar } from "./CalendarSidebar";
import { calendarErrorMessage } from "./calendarText";
import { ErrorState, LoadingState } from "./DataState";
import { eventDays } from "./eventLayout";
import { CALENDAR_SUBSCRIPTIONS_ENABLED } from "./featureFlags";
import { DEFAULT_CAL_PREFS } from "./host";
import { renameHiddenLists, renameListNames, renameTasksInList } from "./listRename";
import { addMinutes, formatDue, isLocalId, minutesOfStamp, taskDays, withRange } from "./model";
import { MonthView } from "./MonthView";
import { TaskCreateDialog, useTaskCreateDraft } from "./TaskCreateDialog";
import { TaskEditorDialog, TaskEditorPlaceholder } from "./TaskEditorDialog";
import { saveTaskEditorChange, taskAttrsFromViewTask } from "./taskEditorHost";
import { rangeForView, shiftView, viewLabel, weekDays } from "./timegrid";
import { TimeGridView } from "./TimeGridView";
import { deleteTasksWithUndo } from "./undoDelete";

/** Accumulated wheel pixels that count as a page flip (prevents trackpad noise from bouncing back and forth) */
const WHEEL_STEP = 60;

/** How long the optimistic rename overlay waits for the SQL index to reflect all task rewrites */
const RENAME_RECONCILE_TIMEOUT_MS = 10_000;
const RENAME_RECONCILE_INTERVAL_MS = 400;

/** In-session per-host cache so leaving Calendar and coming back keeps the month/view/sidebar state. */
const calendarSession = new WeakMap<ViewHost, { anchor: string; prefs: CalPrefs }>();

type Panel = { type: "day"; day: string } | { type: "overdue" };

type PeekState
    = | { kind: "task"; id: string; at: { x: number; y: number } }
        | { kind: "event"; event: ExternalEvent; at: { x: number; y: number } };

interface QuickCreateTarget {
    day: string;
    minutes: number | null;
    minutesEnd?: number | null;
    at: { x: number; y: number };
}

/** Stable empty values for derivations, avoiding fresh arrays/objects each render that bust memo dependencies */
const EMPTY_EVENTS: ExternalEvent[] = [];
const EMPTY_HOLIDAYS: HolidayMap = {};

export function Calendar({ today, host, store, onToggleDone }: {
    today: string;
    host: ViewHost;
    store: TaskStore;
    onToggleDone: (task: ViewTask) => void;
}) {
    const i18n = useI18n();
    const { t, tp } = i18n;
    const cached = calendarSession.get(host);
    const [prefs, setPrefs] = useState<CalPrefs>(() => cached?.prefs ?? DEFAULT_CAL_PREFS);
    const [anchor, setAnchor] = useState(() => cached?.anchor ?? today);
    const reloadSeqRef = useRef(0);
    const [tasks, setTasks] = useState<ViewTask[]>([]);
    const [overdueRows, setOverdueRows] = useState<ViewTask[]>([]);
    const [loaded, setLoaded] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [auxError, setAuxError] = useState<string | null>(null);
    const [bulkConfirm, setBulkConfirm] = useState(false);
    const [eventData, setEventData] = useState<ExternalEvent[]>([]);
    const [holidayData, setHolidayData] = useState<HolidayMap>({});
    const [subs, setSubs] = useState<CalendarSub[]>([]);
    const [calVersion, setCalVersion] = useState(0);
    const [now, setNow] = useState(() => host.nowStamp());

    const [dragId, setDragId] = useState<string | null>(null);
    const [overDay, setOverDay] = useState<string | null>(null);
    const [panel, setPanel] = useState<Panel | null>(null);
    const [knownLists, setKnownLists] = useState<string[]>([]);
    const [pendingListRename, setPendingListRename] = useState<PendingListRename | null>(null);
    const [defaultLocation, setDefaultLocation] = useState<TaskLocationTarget | null>(null);
    const [selection, setSelection] = useState<Set<string>>(() => new Set());
    const [showSettings, setShowSettings] = useState(false);
    const [draftTarget, setDraftTarget] = useState<QuickCreateTarget | null>(null);
    const [peek, setPeek] = useState<PeekState | null>(null);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [notebooks, setNotebooks] = useState<TaskNotebook[]>([]);
    const [locationState, setLocationState] = useState<{ id: string; location: TaskLocation | null } | null>(null);
    const [editorAttrsState, setEditorAttrsState] = useState<{
        id: string; attrs: Record<string, string>; fresh: boolean;
    } | null>(null);
    const wheelAccRef = useRef(0);
    const renameListSeqRef = useRef(0);
    const reloadRef = useRef<() => Promise<void>>(async () => {});

    // Host lacks this capability / user disabled holiday display → treat as empty.
    // ★ Use a derivation rather than clearing state in an effect: the latter is exactly the cascading render
    //   react/set-state-in-effect blocks (effect runs → setState → re-render).
    const events = CALENDAR_SUBSCRIPTIONS_ENABLED && host.events ? eventData : EMPTY_EVENTS;
    const culture = calendarCulture(prefs, i18n.locale);
    const holidays = culture.showHoliday && host.holidays ? holidayData : EMPTY_HOLIDAYS;

    const view: CalView = prefs.view;
    const range = useMemo(() => rangeForView(view, anchor, prefs.weekStart), [view, anchor, prefs.weekStart]);
    const grid = useMemo(() => monthGrid(anchor, prefs.weekStart), [anchor, prefs.weekStart]);

    // ── Preferences: read once on entry, save changes immediately afterwards ──
    useEffect(() => {
        if (cached) {
            return;
        }
        let alive = true;
        void host.calPrefs?.().then((p) => { if (alive) { setPrefs(p); } }).catch(() => { /* use defaults */ });
        return () => { alive = false; };
    }, [host, cached]);

    useEffect(() => {
        calendarSession.set(host, { anchor, prefs });
    }, [host, anchor, prefs]);

    const patchPrefs = useCallback((patch: Partial<CalPrefs>) => {
        setPrefs((prev) => {
            const next = { ...prev, ...patch };
            void host.saveCalPrefs?.(next).catch((e: unknown) => {
                host.toast?.(i18n.t("error.actionPrefix", { detail: (e as Error)?.message || i18n.t("error.operationFailed") }));
            });
            return next;
        });
    }, [host, i18n]);

    // Current-time line advances every minute
    useEffect(() => {
        const timer = setInterval(() => { setNow(host.nowStamp()); }, 60_000);
        return () => { clearInterval(timer); };
    }, [host]);

    // ── Tasks in this view's range ──
    const reload = useCallback(async () => {
        const seq = ++reloadSeqRef.current;
        try {
            const [rows, before] = await Promise.all([
                host.loadRange(range.from, range.to, prefs.showDone),
                host.loadRange("00000000", range.from, false),
            ]);
            if (seq !== reloadSeqRef.current) {
                return;
            }
            setTasks(rows);
            setOverdueRows(before);
            setLoadError(null);
        } catch (e) {
            if (seq !== reloadSeqRef.current) {
                return;
            }
            setLoadError((e as Error)?.message || String(e));
        } finally {
            if (seq === reloadSeqRef.current) {
                setLoaded(true);
            }
        }
    }, [host, range.from, range.to, prefs.showDone]);

    // Reload only when a server snapshot lands; local optimistic notifies keep overlaying pending.
    const storeBaseVersion = useSyncExternalStore(
        fn => store.subscribe(fn),
        () => store.baseVersion(),
    );
    reloadRef.current = reload;
    useEffect(() => { void reload(); }, [reload, storeBaseVersion]);
    useEffect(() => () => { renameListSeqRef.current += 1; }, []);

    // ── List location names & subscription list ──
    useEffect(() => {
        let alive = true;
        void host.lists()
            .then((names) => { if (alive) { setKnownLists(names); } })
            .catch(() => { if (alive) { setKnownLists([]); } });
        return () => { alive = false; };
    }, [host, storeBaseVersion]);
    useEffect(() => {
        if (!host.notebooks) {
            return;
        }
        let alive = true;
        void host.notebooks().then((list) => { if (alive) { setNotebooks(list); } }).catch(() => { if (alive) { setNotebooks([]); } });
        return () => { alive = false; };
    }, [host]);
    useEffect(() => {
        if (!host.defaultLocation) {
            return;
        }
        let alive = true;
        void host.defaultLocation()
            .then((loc) => { if (alive) { setDefaultLocation(loc); } })
            .catch(() => { if (alive) { setDefaultLocation(null); } });
        return () => { alive = false; };
    }, [host]);
    useEffect(() => {
        if (!editingId || !host.locationOf) {
            return;
        }
        let alive = true;
        void host.locationOf(editingId).then((loc) => {
            if (alive) { setLocationState({ id: editingId, location: loc }); }
        }).catch(() => {
            if (alive) { setLocationState({ id: editingId, location: null }); }
        });
        return () => { alive = false; };
    }, [editingId, host]);
    useEffect(() => {
        if (!editingId) {
            return;
        }
        let alive = true;
        void host.attrsOf(editingId).then((attrs) => {
            if (alive) { setEditorAttrsState({ id: editingId, attrs, fresh: true }); }
        }).catch(() => {
            if (alive) {
                setEditorAttrsState(prev => (prev?.id === editingId ? { ...prev, fresh: true } : prev));
            }
        });
        return () => { alive = false; };
    }, [editingId, host]);
    useEffect(() => {
        if (!CALENDAR_SUBSCRIPTIONS_ENABLED) {
            return;
        }
        void host.calendars?.().then(setSubs).catch((err) => {
            setSubs([]);
            setAuxError((err as Error)?.message || "calendars");
        });
    }, [host, calVersion]);

    // ── Holidays (fetch both years when crossing a year boundary) ──
    useEffect(() => {
        if (!host.holidays || !culture.showHoliday) {
            return;
        }
        const y1 = Number(range.from.slice(0, 4));
        const y2 = Number(range.to.slice(0, 4));
        const years = y1 === y2 ? [y1] : [y1, y2];
        let alive = true;
        void Promise.all(years.map(async y => host.holidays!(y))).then((maps) => {
            if (!alive) {
                return;
            }
            const merged: HolidayMap = {};
            for (const m of maps) {
                Object.assign(merged, m);
            }
            setHolidayData(merged);
        }).catch((err) => {
            if (alive) {
                setHolidayData({});
                setAuxError((err as Error)?.message || "holidays");
            }
        });
        return () => { alive = false; };
    }, [host, range.from, range.to, culture.showHoliday, calVersion]);

    // ── Subscribed events ──
    useEffect(() => {
        if (!CALENDAR_SUBSCRIPTIONS_ENABLED || !host.events) {
            return;
        }
        let alive = true;
        void host.events(range.from, range.to).then((e) => { if (alive) { setEventData(e); } }).catch((err) => {
            if (alive) {
                setEventData([]);
                setAuxError((err as Error)?.message || "events");
            }
        });
        return () => { alive = false; };
    }, [host, range.from, range.to, calVersion]);

    /** Overlay uncommitted changes (completed items kept — the store decides), pending list rename, then filters */
    const shown = renameTasksInList(store.applyPending(tasks), pendingListRename)
        .filter(t => prefs.showDone || !t.done);
    const visible = shown.filter(t => !prefs.hiddenLists.includes(t.list));
    const visibleEvents = useMemo(
        () => events.filter(ev => !prefs.hiddenCalendars.includes(ev.calendarId)),
        [events, prefs.hiddenCalendars],
    );

    const byDay = useMemo(() => {
        const m = new Map<string, ViewTask[]>();
        for (const t of visible) {
            for (const day of taskDays(t)) {
                const arr = m.get(day);
                arr ? arr.push(t) : m.set(day, [t]);
            }
        }
        return m;
    }, [visible]);

    const listNames = useMemo(() => {
        const s = new Set<string>();
        for (const name of renameListNames(knownLists, pendingListRename)) {
            if (name) s.add(name);
        }
        for (const t of shown) {
            if (t.list) s.add(t.list);
        }
        return [...s].sort((a, b) => a.localeCompare(b, "zh"));
    }, [knownLists, shown, pendingListRename]);

    const markedDays = useMemo(() => {
        const s = new Set<string>();
        for (const t of visible) {
            for (const day of taskDays(t)) s.add(day);
        }
        for (const ev of visibleEvents) {
            for (const day of eventDays(ev)) {
                s.add(day);
            }
        }
        return s;
    }, [visible, visibleEvents]);

    const overdue = useMemo(() => {
        const extra = renameTasksInList(store.applyPending(overdueRows), pendingListRename)
            .filter(t => !t.done && !prefs.hiddenLists.includes(t.list));
        const map = new Map<string, ViewTask>();
        for (const t of [...extra, ...visible]) {
            if (!t.done) {
                map.set(t.id, t);
            }
        }
        return overdueTasks([...map.values()]);
    }, [overdueRows, visible, pendingListRename, prefs.hiddenLists, store]);
    const countText = view === "month"
        ? t("calendar.countMonth", { count: monthTaskCount(visible, anchor) })
        : view === "week"
            ? t("calendar.countWeek", { count: visible.length })
            : tp("items", visible.length, { count: visible.length });

    // ── Creation ──
    const targetStart = draftTarget === null
        ? ""
        : draftTarget.minutes === null
            ? draftTarget.day
            : addMinutes(`${draftTarget.day}0000`, draftTarget.minutes);
    const targetDue = draftTarget === null
        ? ""
        : draftTarget.minutes === null
            ? draftTarget.day
            : draftTarget.minutesEnd !== null && draftTarget.minutesEnd !== undefined
                ? addMinutes(`${draftTarget.day}0000`, draftTarget.minutesEnd)
                : addMinutes(targetStart, 30);
    const createDraft = useTaskCreateDraft({
        today,
        defaultStart: targetStart,
        defaultDue: targetDue,
        defaultLocation,
    });
    const resetCreateDraft = createDraft.reset;

    const openDraft = (
        day: string,
        minutes: number | null = null,
        at?: { x: number; y: number },
        minutesEnd: number | null = null,
    ): void => {
        const vw = typeof window === "undefined" ? 1200 : (window.innerWidth || 1200);
        setDraftTarget({ day, minutes, minutesEnd, at: at ?? { x: vw / 2, y: 120 } });
        resetCreateDraft();
        setPanel(null);
    };

    const nav = useCallback((delta: number) => {
        setAnchor(a => shiftView(view, a, delta));
    }, [view]);

    // Wheel paging only in month view; week/day views reserve the wheel for time-grid scrolling
    const onWheel = (e: ReactWheelEvent): void => {
        if (view !== "month" || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
            return;
        }
        wheelAccRef.current += e.deltaY;
        if (Math.abs(wheelAccRef.current) < WHEEL_STEP) {
            return;
        }
        nav(wheelAccRef.current > 0 ? 1 : -1);
        wheelAccRef.current = 0;
    };

    // ── Drag to reschedule (supports groups: dataTransfer holds a comma-separated id list) ──
    const dropTo = (day: string, transfer: string | undefined, minutes: number | null) => {
        const ids = (transfer || dragId || "").split(",").map(s => s.trim()).filter(Boolean);
        setDragId(null);
        setOverDay(null);
        if (ids.length === 0) {
            return;
        }
        for (const id of ids) {
            const t = shown.find(x => x.id === id);
            if (!t) {
                continue;
            }
            const { start: nextStart, due: nextDue } = moveTaskToDay(t, day, minutes);
            void store.mutate(id, withRange(t, nextStart, nextDue, today), async () => host.setRange(id, nextStart, nextDue));
        }
        if (ids.length > 1) {
            setSelection(new Set());
        }
    };

    const onDragStart = (e: ReactDragEvent, t: ViewTask): void => {
        if (isLocalId(t.id)) {
            e.preventDefault();
            return;
        }
        const ids = selection.has(t.id) ? [...selection] : [t.id];
        // dataTransfer is guaranteed non-null in dragstart (both DOM spec and types)
        e.dataTransfer.setData("text/plain", ids.join(","));
        e.dataTransfer.effectAllowed = "move";
        setDragId(t.id);
    };

    const resizeTaskEnd = (task: ViewTask, day: string, startMinutes: number, endMinutes: number): void => {
        const range = resizeTaskOnDay(task, day, startMinutes, endMinutes);
        if (!range) {
            return;
        }
        void store.mutate(task.id, withRange(task, range.start, range.due, today), async () => host.setRange(task.id, range.start, range.due));
    };

    // ── Multi-select ──
    const toggleSelect = (t: ViewTask): void => {
        setSelection((prev) => {
            const n = new Set(prev);
            n.has(t.id) ? n.delete(t.id) : n.add(t.id);
            return n;
        });
    };
    const bulkDone = (): void => {
        for (const id of [...selection]) {
            const t = tasks.find(x => x.id === id);
            if (t) {
                onToggleDone(t);
            }
        }
        setSelection(new Set());
    };

    const cancelDraft = useCallback((): void => {
        setDraftTarget(null);
        resetCreateDraft();
    }, [resetCreateDraft]);

    const submitDraft = (input: NewTask): void => {
        const target = draftTarget;
        setDraftTarget(null);
        // Show immediately with a local id (don't wait for the kernel round trip), then swap to the real document id on create success;
        // before it settles, the overlay covers SQL's ~2.5s index delay, so "created but not in the calendar" won't happen.
        void store.create(input, async () => host.createTask(input)).then((ok) => {
            if (ok) {
                resetCreateDraft();
            } else if (target) {
                setDraftTarget(target);
            }
        });
    };

    /** Selected block of the quick-create draft on the calendar: title/time/all-day update live with input */
    const draftPreview: DraftPreview | null = (() => {
        if (!draftTarget) {
            return null;
        }
        const start = createDraft.fields.start;
        const due = createDraft.fields.due;
        const startDay = start.slice(0, 8) || draftTarget.day;
        const dueDay = due.slice(0, 8) || startDay;
        const title = createDraft.parsed.title.trim();
        const startMin = minutesOfStamp(start);
        const dueMin = minutesOfStamp(due);
        if (startMin !== null && dueMin !== null && startDay === dueDay) {
            return {
                day: startDay, start: startMin,
                end: Math.max(dueMin, startMin + 15), title,
            };
        }
        if (start.length === 8 && due.length === 8) {
            return { day: startDay, start: 0, end: 24 * 60, title, allDay: true };
        }
        if (startMin !== null) {
            return { day: startDay, start: startMin, end: Math.min(24 * 60, startMin + 30), title };
        }
        return { day: dueDay, start: 0, end: 24 * 60, title, allDay: true };
    })();

    const bulkDelete = (): void => {
        if (!bulkConfirm) {
            setBulkConfirm(true);
            return;
        }
        const ids = [...selection];
        setBulkConfirm(false);
        setSelection(new Set());
        const tasks = ids.map(id => visible.find(t => t.id === id)).filter((t): t is ViewTask => !!t);
        deleteTasksWithUndo(tasks, store, host, i18n);
    };
    const bulkMoveList = (list: string): void => {
        for (const id of [...selection]) {
            const task = visible.find(t => t.id === id);
            if (task) {
                void store.mutate(id, { ...task, list }, async () => host.setList(id, list));
            }
        }
    };

    const startQuickAdd = (e: ReactMouseEvent<HTMLElement>): void => {
        const rect = e.currentTarget.getBoundingClientRect();
        openDraft(
            isInMonth(today, anchor) ? today : `${anchor.slice(0, 6)}01`,
            null,
            { x: rect.left, y: rect.bottom },
        );
    };

    const days = useMemo(
        () => (view === "week" ? weekDays(anchor, prefs.weekStart) : [anchor]),
        [view, anchor, prefs.weekStart],
    );

    const pickedTasks = panel?.type === "day" ? (byDay.get(panel.day) ?? []) : overdue;

    // ── Peek cards / editor ──
    const peekTask = peek?.kind === "task" ? visible.find(t => t.id === peek.id) ?? null : null;
    const peekSub = peek?.kind === "event" ? subs.find(s => s.id === peek.event.calendarId) ?? null : null;
    const editingTask = editingId
        ? visible.find(t => t.id === editingId) ?? shown.find(t => t.id === editingId) ?? null
        : null;
    const editorLocation = locationState?.id === editingId ? locationState.location : null;
    const openTask = (t: ViewTask, e: ReactMouseEvent<HTMLElement>): void => {
        if (isLocalId(t.id)) {
            return;
        }
        setPeek({ kind: "task", id: t.id, at: { x: e.clientX, y: e.clientY } });
    };
    const openEvent = (ev: ExternalEvent, e: ReactMouseEvent<HTMLElement>): void => {
        setPeek({ kind: "event", event: ev, at: { x: e.clientX, y: e.clientY } });
    };
    const closePeek = useCallback((): void => { setPeek(null); }, []);

    const toggleList = (name: string): void => {
        const next = prefs.hiddenLists.includes(name)
            ? prefs.hiddenLists.filter(x => x !== name)
            : [...prefs.hiddenLists, name];
        patchPrefs({ hiddenLists: next });
    };
    const toggleCalendar = (id: string): void => {
        const next = prefs.hiddenCalendars.includes(id)
            ? prefs.hiddenCalendars.filter(x => x !== id)
            : [...prefs.hiddenCalendars, id];
        patchPrefs({ hiddenCalendars: next });
    };

    const submitRenameList = (from: string, to: string): void => {
        const renameHost = host.renameList;
        if (!renameHost || !from || !to || from === to || pendingListRename) {
            return;
        }
        const seq = ++renameListSeqRef.current;
        const previousHidden = prefs.hiddenLists;
        const nextHidden = renameHiddenLists(previousHidden, from, to, listNames.includes(to));
        const hiddenChanged = nextHidden.length !== previousHidden.length
            || nextHidden.some((x, i) => x !== previousHidden[i]);
        if (hiddenChanged) {
            patchPrefs({ hiddenLists: nextHidden });
        }
        setPendingListRename({ from, to });
        void (async () => {
            try {
                await renameHost(from, to);
                setTasks(prev => renameTasksInList(prev, { from, to }));
                setKnownLists(prev => renameListNames(prev, { from, to }));
                const deadline = Date.now() + RENAME_RECONCILE_TIMEOUT_MS;
                for (;;) {
                    if (seq !== renameListSeqRef.current) {
                        return;
                    }
                    let names: string[] | null = null;
                    try {
                        names = await host.lists();
                    } catch {
                        // Keep the overlay and retry until the deadline; a failed query says nothing about the writes.
                    }
                    if (names && !names.includes(from)) {
                        if (seq !== renameListSeqRef.current) {
                            return;
                        }
                        setKnownLists(names);
                        await reloadRef.current();
                        if (seq !== renameListSeqRef.current) {
                            return;
                        }
                        setPendingListRename(null);
                        return;
                    }
                    if (Date.now() >= deadline) {
                        if (seq !== renameListSeqRef.current) {
                            return;
                        }
                        if (names) {
                            setKnownLists(names);
                        }
                        await reloadRef.current();
                        if (seq !== renameListSeqRef.current) {
                            return;
                        }
                        setPendingListRename(null);
                        return;
                    }
                    await new Promise<void>((resolve) => { setTimeout(resolve, RENAME_RECONCILE_INTERVAL_MS); });
                }
            } catch (e) {
                if (seq !== renameListSeqRef.current) {
                    return;
                }
                setPendingListRename(null);
                if (hiddenChanged) {
                    patchPrefs({ hiddenLists: previousHidden });
                }
                const err = e as { code?: string; rollbackFailures?: string[]; targetName?: string; message?: string } | null;
                const detail = err?.code === "rename-rollback-failed"
                    ? t("error.list.renameRollback", {
                            count: String(err.rollbackFailures?.length ?? 0),
                            name: err.targetName ?? "",
                            ids: (err.rollbackFailures ?? []).join(", "),
                        })
                    : (err?.message || t("error.operationFailed"));
                host.toast?.(t("error.actionPrefix", { detail }));
            }
        })();
    };

    const deleteTask = (task: ViewTask): void => {
        setPeek(null);
        deleteTasksWithUndo([task], store, host, i18n);
    };
    const editorAttrs = editorAttrsState?.id === editingId && editorAttrsState.fresh
        ? editorAttrsState.attrs
        : null;
    // Wait for the location to resolve before mounting the dialog so its initial draft
    // captures the real notebook/parent document (not an empty placeholder).
    const editorLocationReady = host.locationOf === undefined || locationState?.id === editingId;
    const saveEditingTask = async (task: ViewTask, change: TaskEditorChange): Promise<void> => {
        await saveTaskEditorChange(store, host, task, change, today, i18n, {
            attrs: editorAttrs ?? undefined,
            title: task.title,
            tags: task.tags,
            location: editorLocation,
        });
        setEditingId(null);
    };

    const toolButton: React.CSSProperties = {
        border: "none", background: "transparent", color: "inherit", cursor: "pointer",
        fontFamily: "inherit", fontSize: font.small, padding: `${space.xs}px ${space.sm}px`,
        borderRadius: radius.md,
    };

    const viewBtn = (v: CalView, label: string, hint: string): React.ReactNode => (
        <button
            key={v}
            type="button"
            data-quipulo-cal-view={v}
            title={hint}
            onClick={() => patchPrefs({ view: v })}
            style={{
                border: "none", cursor: "pointer", fontFamily: "inherit",
                fontSize: font.small, padding: `${space.hair}px ${space.md}px`, borderRadius: radius.pill,
                background: view === v ? surface.card : "transparent",
                boxShadow: view === v ? surface.cardShadow : undefined,
                fontWeight: view === v ? 600 : 400,
                color: "inherit", opacity: view === v ? 1 : muted.normal,
            }}
        >
            {label}
        </button>
    );

    return (
        <div
            className="quipulo-cal"
            style={{
                display: "flex", height: "100%", position: "relative",
                overflow: "hidden", background: "var(--b3-theme-background)",
            }}
        >
            {prefs.sidebarOpen && (
                <CalendarSidebar
                    anchor={anchor}
                    today={today}
                    prefs={prefs}
                    lists={listNames}
                    subs={subs}
                    markedDays={markedDays}
                    onPickDay={setAnchor}
                    onShiftMonth={delta => setAnchor(a => shiftMonth(a, delta))}
                    onToggleList={toggleList}
                    onToggleCalendar={toggleCalendar}
                    onManageSubs={() => setShowSettings(true)}
                    onRenameList={host.renameList ? submitRenameList : undefined}
                    renameListDisabled={pendingListRename !== null}
                />
            )}

            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
                {/* ── Toolbar ── */}
                <div style={{
                    display: "flex", alignItems: "center", gap: space.sm,
                    padding: `${space.md}px ${space.xl}px`, borderBottom: `1px solid ${surface.cardBorder}`,
                    flexWrap: "wrap",
                }}>
                    <button
                        type="button"
                        data-quipulo-cal-sidebar-toggle="1"
                        aria-label={prefs.sidebarOpen ? t("calendar.collapseSidebarAria") : t("calendar.expandSidebarAria")}
                        title={prefs.sidebarOpen ? t("calendar.collapseSidebar") : t("calendar.expandSidebar")}
                        onClick={() => patchPrefs({ sidebarOpen: !prefs.sidebarOpen })}
                        style={{ ...toolButton, padding: `${space.xs}px`, fontSize: font.base }}
                    >
                        ☰
                    </button>
                    <button
                        type="button"
                        data-quipulo-cal="new"
                        title={t("calendar.newTaskTitle")}
                        onClick={startQuickAdd}
                        style={{
                            border: "none", cursor: "pointer", fontFamily: "inherit", fontSize: font.small,
                            padding: `${space.xs}px ${space.lg}px`, borderRadius: radius.md,
                            background: color.primaryStrong, color: color.onPrimary, fontWeight: 600,
                        }}
                    >
                        {t("calendar.new")}
                    </button>
                    <button
                        type="button"
                        data-quipulo-cal="today"
                        title={t("calendar.todayTitle")}
                        onClick={() => setAnchor(today)}
                        style={{ ...toolButton, background: surface.chipNeutralBg, fontWeight: 600 }}
                    >
                        {t("view.today")}
                    </button>
                    <button type="button" data-quipulo-cal="prev" aria-label={t("calendar.prevPage")} onClick={() => nav(-1)}
                        style={{ ...toolButton, fontSize: font.title, padding: `${space.hair}px ${space.sm}px`, color: muted.color }}>
                        ‹
                    </button>
                    <button type="button" data-quipulo-cal="next" aria-label={t("calendar.nextPage")} onClick={() => nav(1)}
                        style={{ ...toolButton, fontSize: font.title, padding: `${space.hair}px ${space.sm}px`, color: muted.color }}>
                        ›
                    </button>
                    <strong data-quipulo-cal="label" style={{ fontSize: font.title, fontWeight: 600 }}>
                        {viewLabel(view, anchor, prefs.weekStart, i18n.locale)}
                    </strong>
                    <span style={{ flex: 1 }} />
                    <div data-quipulo-cal-views style={{ display: "flex", gap: space.hair, padding: space.hair, borderRadius: radius.pill, background: surface.chipNeutralBg }}>
                        {viewBtn("month", t("calendar.view.month"), t("calendar.view.monthHint"))}
                        {viewBtn("week", t("calendar.view.week"), t("calendar.view.weekHint"))}
                        {viewBtn("day", t("calendar.view.day"), t("calendar.view.dayHint"))}
                    </div>
                    <span data-quipulo-cal-count style={{ fontSize: font.small, color: muted.color }}>{countText}</span>
                    {overdue.length > 0 && (
                        <button
                            type="button"
                            data-quipulo-cal-overdue
                            onClick={() => setPanel(p => (p?.type === "overdue" ? null : { type: "overdue" }))}
                            style={{ ...toolButton, color: color.dangerText }}
                        >
                            {t("calendar.overdueCount", { count: overdue.length })}
                        </button>
                    )}
                    <button
                        type="button"
                        data-quipulo-cal="settings"
                        aria-label={t("calendar.settingsAria")}
                        title={t("calendar.settingsTitle")}
                        onClick={() => setShowSettings(s => !s)}
                        style={{ ...toolButton, fontSize: font.base, color: muted.color }}
                    >
                        ⚙
                    </button>
                </div>

                {auxError && (
                    <ErrorState
                        message={t("error.loadFailed", { detail: auxError })}
                        onRetry={() => { setAuxError(null); setCalVersion(v => v + 1); }}
                    />
                )}
                {/* ── Multi-select bulk bar ── */}
                {selection.size > 0 && (
                    <div data-quipulo-cal-bulk style={{ display: "flex", alignItems: "center", gap: space.md, padding: `${space.sm}px ${space.xl}px`, borderBottom: `1px solid ${surface.cardBorder}`, background: surface.chipNeutralBg, fontSize: font.small, flexWrap: "wrap" }}>
                        <span>{t("calendar.selected", { count: selection.size })}</span>
                        <a data-quipulo-cal-bulk-done style={{ cursor: "pointer", color: color.primaryText }} onClick={bulkDone}>{t("calendar.markDone")}</a>
                        <select
                            data-quipulo-cal-bulk-list
                            aria-label={t("calendar.bulkListAria")}
                            value=""
                            onChange={(e) => {
                                const v = e.target.value;
                                e.target.value = "";
                                if (v === "__inbox") {
                                    bulkMoveList("");
                                } else if (v) {
                                    bulkMoveList(v);
                                }
                            }}
                            style={{
                                border: `1px solid ${surface.cardBorder}`, background: surface.card,
                                color: "inherit", borderRadius: radius.md, fontSize: font.small,
                                padding: `${space.hair}px ${space.xs}px`, fontFamily: "inherit",
                            }}
                        >
                            <option value="">{t("calendar.bulkListPlaceholder")}</option>
                            <option value="__inbox">{t("list.inbox")}</option>
                            {listNames.map(name => <option key={name} value={name}>{name}</option>)}
                        </select>
                        <a
                            data-quipulo-cal-bulk-delete
                            style={{ cursor: "pointer", color: color.dangerText, fontWeight: bulkConfirm ? 600 : 400 }}
                            onClick={bulkDelete}
                        >
                            {bulkConfirm ? t("row.deleteConfirm") : t("calendar.bulkDelete")}
                        </a>
                        <span style={{ flex: 1 }} />
                        <a data-quipulo-cal-bulk-clear style={{ cursor: "pointer", color: muted.color }} onClick={() => { setBulkConfirm(false); setSelection(new Set()); }}>{t("calendar.clearSelection")}</a>
                    </div>
                )}

                {/* ── Layout ── */}
                <div onWheel={onWheel} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
                    {loadError ? (
                        <ErrorState
                            message={t("error.loadFailed", { detail: loadError })}
                            onRetry={() => { setLoaded(false); void reload(); }}
                        />
                    ) : !loaded ? (
                        <LoadingState />
                    ) : view === "month" ? (
                        <MonthView
                            grid={grid}
                            byDay={byDay}
                            events={visibleEvents}
                            today={today}
                            prefs={prefs}
                            holidays={holidays}
                            overDay={overDay}
                            draftDay={draftTarget?.day ?? null}
                            selected={id => selection.has(id)}
                            dragging={id => dragId === id}
                            onOpen={openTask}
                            onEventOpen={openEvent}
                            onToggleDone={onToggleDone}
                            onSelectToggle={toggleSelect}
                            onDragStart={onDragStart}
                            onDragEnd={() => { setDragId(null); setOverDay(null); }}
                            onDragOverDay={d => setOverDay(d)}
                            onDropDay={(day, transfer) => dropTo(day, transfer, null)}
                            onCellClick={(day, detail) => {
                                if (detail > 1) { return; }
                                setPanel(p => (p?.type === "day" && p.day === day ? null : { type: "day", day }));
                            }}
                            onCellDoubleClick={(day, at) => openDraft(day, null, at)}
                        />
                    ) : (
                        <TimeGridView
                            days={days}
                            today={today}
                            now={now}
                            prefs={prefs}
                            tasks={visible}
                            events={visibleEvents}
                            holidays={holidays}
                            draftPreview={draftPreview}
                            selected={id => selection.has(id)}
                            dragging={id => dragId === id}
                            onOpen={openTask}
                            onEventOpen={openEvent}
                            onToggleDone={onToggleDone}
                            onSelectToggle={toggleSelect}
                            onDragStart={onDragStart}
                            onDragEnd={() => { setDragId(null); setOverDay(null); }}
                            onDropAllDay={(day, transfer) => dropTo(day, transfer, null)}
                            onDropAt={(day, minutes, transfer) => dropTo(day, transfer, minutes)}
                            onResizeTask={resizeTaskEnd}
                            onCreateAt={(day, minutes, at, endMinutes) => openDraft(day, minutes, at, endMinutes ?? null)}
                        />
                    )}
                </div>

                {/* ── Bottom list (a day / overdue) ── */}
                {panel && (
                    <div
                        style={{ borderTop: `1px solid ${surface.cardBorder}`, background: surface.card, maxHeight: 170, overflowY: "auto", padding: `${space.md}px ${space.xl}px` }}
                        data-quipulo-cal-panel={panel.type === "day" ? panel.day : "overdue"}
                    >
                        <div style={{ display: "flex", alignItems: "center", fontSize: font.small, fontWeight: 600, marginBottom: space.xs }}>
                            <span style={{ flex: 1 }}>
                                {panel.type === "day"
                                    ? `${panel.day.slice(4, 6)}-${panel.day.slice(6, 8)} · ${tp("items", pickedTasks.length, { count: pickedTasks.length })}`
                                    : t("calendar.overdueHeading", { count: pickedTasks.length })}
                            </span>
                            <button
                                type="button"
                                data-quipulo-cal-close
                                aria-label={t("calendar.closePanel")}
                                style={{ border: "none", background: "transparent", cursor: "pointer", color: muted.color, fontSize: font.small }}
                                onClick={() => setPanel(null)}
                            >
                                ×
                            </button>
                        </div>
                        {pickedTasks.map(t => (
                            <div
                                key={t.id}
                                data-quipulo-task={t.id}
                                onClick={() => { if (!isLocalId(t.id)) { host.openDetail(t.id); } }}
                                style={{
                                    display: "flex", alignItems: "center", gap: space.sm, fontSize: font.small,
                                    padding: `${space.hair}px 0`, cursor: isLocalId(t.id) ? "default" : "pointer",
                                    pointerEvents: isLocalId(t.id) ? "none" : undefined,
                                }}
                            >
                                <input
                                    type="checkbox"
                                    data-quipulo-check={t.id}
                                    checked={t.done !== null}
                                    disabled={isLocalId(t.id)}
                                    onClick={e => e.stopPropagation()}
                                    onChange={() => onToggleDone(t)}
                                    style={{ margin: 0, cursor: "pointer" }}
                                />
                                {formatDue(t, today, i18n) && (
                                    <span style={{ flex: "0 0 auto", color: t.overdue ? color.dangerText : muted.color }}>
                                        {formatDue(t, today, i18n)}
                                    </span>
                                )}
                                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: t.done ? "line-through" : undefined }}>
                                    {t.title || i18n.t("list.unnamed")}
                                </span>
                            </div>
                        ))}
                        {pickedTasks.length === 0 && <div style={{ fontSize: font.small, color: muted.color }}>{t("calendar.emptyDay")}</div>}
                    </div>
                )}
            </div>

            {showSettings && (
                <CalendarSettings
                    prefs={prefs}
                    subs={subs}
                    onChange={patchPrefs}
                    onAdd={async (url, name) => host.addCalendar?.({ url, name, fallbackName: t("calendar.defaultSubscription") })
                        .then(() => {
                            setCalVersion(v => v + 1);
                            return true;
                        })
                        .catch((e) => {
                            host.toast?.(calendarErrorMessage(e, i18n));
                            return false;
                        }) ?? true}
                    onRemove={(id) => {
                        void host.removeCalendar?.(id).then(() => setCalVersion(v => v + 1)).catch((e: unknown) => {
                            host.toast?.(calendarErrorMessage(e, i18n));
                        });
                    }}
                    onClose={() => setShowSettings(false)}
                />
            )}

            {draftTarget && (
                <TaskCreateDialog
                    today={today}
                    anchor={{ x: draftTarget.at.x, y: draftTarget.at.y }}
                    defaultDay={draftTarget.day}
                    title={createDraft.title}
                    onTitleChange={createDraft.setTitle}
                    fields={createDraft.fields}
                    hint={createDraft.hint}
                    onPatchFields={createDraft.patchFields}
                    lists={listNames}
                    notebooks={host.notebooks ? notebooks : undefined}
                    documents={host.documents}
                    defaultLocation={defaultLocation}
                    onSubmit={() => {
                        const input = createDraft.buildInput();
                        if (input) {
                            submitDraft(input);
                        }
                    }}
                    onCancel={cancelDraft}
                />
            )}

            {peek?.kind === "task" && peekTask && (
                <TaskPeek
                    key={peekTask.id}
                    task={peekTask}
                    anchor={peek.at}
                    onClose={closePeek}
                    onToggleDone={() => { onToggleDone(peekTask); closePeek(); }}
                    onEdit={() => {
                        setPeek(null);
                        setEditingId(peekTask.id);
                        setEditorAttrsState({
                            id: peekTask.id,
                            attrs: taskAttrsFromViewTask(peekTask),
                            fresh: false,
                        });
                    }}
                    onOpenDoc={() => { closePeek(); host.openDetail(peekTask.id); }}
                    onDelete={() => deleteTask(peekTask)}
                />
            )}

            {peek?.kind === "event" && (
                <EventPeek
                    event={peek.event}
                    calendarName={peekSub?.name ?? ""}
                    anchor={peek.at}
                    onClose={closePeek}
                />
            )}

            {editingTask && (!editorAttrs || !editorLocationReady) && <TaskEditorPlaceholder />}
            {editingTask && editorAttrs && editorLocationReady && (
                <TaskEditorDialog
                    key={editingTask.id}
                    attrs={editorAttrs}
                    title={editingTask.title}
                    today={today}
                    tags={editingTask.tags}
                    notebooks={host.notebooks !== undefined && host.locationOf !== undefined && host.moveToLocation !== undefined ? notebooks : undefined}
                    location={editorLocation}
                    loadDocuments={host.documents}
                    selfDocId={editingTask.id}
                    initialFocus="title"
                    loadChildTasks={async () => host.childTasks(editingTask.id)}
                    onAddSubTask={async (title) => { await host.addSubTask(editingTask.id, title); }}
                    onOpenDoc={() => host.openDetail(editingTask.id)}
                    onLoadLists={async () => host.lists()}
                    onSave={async change => saveEditingTask(editingTask, change)}
                    onClose={() => setEditingId(null)}
                />
            )}
        </div>
    );
}
