/**
 * Host adapters — the **only** contact surface between "views/panels/menus" and SiYuan.
 *
 * Components never touch SiYuan APIs directly; everything goes through these hosts.
 * Benefits: React can be unit-tested without SiYuan (`tests/ui/*.test.tsx` works this way), and decisions about
 * "how to fetch, where to write" stay centralized instead of scattered in JSX.
 *
 * Each builder declares only what it needs (`HostDeps`), so "who depends on what" stays explicit
 * and one piece of logic can be tested without constructing the whole plugin.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { I18n } from "@quipulo/i18n";
import type { BlockMenuDeps } from "@quipulo/ui/panel/blockMenu";
import type { TaskLocationTarget, ViewHost, ViewId } from "@quipulo/ui/views/host";
import type { LocalWriteHub, LocalWriteIntent } from "@quipulo/ui/views/localWrites";
import type { TaskRow } from "@quipulo/ui/views/model";
import type { NavDockHost } from "@quipulo/ui/views/NavDock";
import type { SmartListId } from "@quipulo/ui/views/query";
import type { ViewNav } from "@quipulo/ui/views/viewNav";
import type { EditorSession } from "./session";
import { ATTR } from "@quipulo/core/model/attrs";
import { toDateStr, toDateTimeStr } from "@quipulo/core/model/date";
import { newTaskAttrs, newTaskFromInput } from "@quipulo/core/model/newTask";
import { appendTaskBody, callKernel, deleteTaskBody, getTaskAttrs, getTaskBody, insertBlockAfter, moveBlock, prependTaskBody, removeDocByID, runSql, updateTaskBody } from "@quipulo/siyuan-client/api/blocks";
import { childTasksOf,
    createSubTask, detachTask, docInfoOf, linkTaskUnder, listNotebookDocuments, listTaskNotebooks, moveTaskToLocation,
    setAttrsAndWait, setTaskTags, taskLocationOf } from "@quipulo/siyuan-client/api/views";
import { renameTaskList } from "@quipulo/siyuan-client/taskOps";
import { patchAbandon, patchList, patchPriority, patchRange } from "@quipulo/ui/panel/panelActions";
import { toViewTasks } from "@quipulo/ui/views/model";
import {
    calendarSql, countsFromRow, countsSql, listsSql, listsWithCountsSql, listWithCountsSql, smartListIds,
    sqlForView,
} from "@quipulo/ui/views/query";
import {
    createdTrendSql, doneTrendSql, fillSeries, listDistSql, priorityDistSql, recentDays,
} from "@quipulo/ui/views/stats";
import { changedTaskIds, isTaskDataChange, mergeChangedIds } from "@quipulo/ui/views/txFilter";
import { createCalendarData, defaultCalendarDataDeps } from "./calendarData";

/** Dependencies shared by all hosts — declared explicitly, no `this` fallback */
export interface HostDeps {
    /** Current locale (resolved from SiYuan's language at host startup) */
    i18n: I18n;
    /** Editor session: task at caret, navigation target, open tab */
    session: EditorSession;
    /** Current view / counts shared by left dock nav and tab */
    viewNav: ViewNav;
    /** Local write hints for the tab's optimistic overlay (absent in tests/headless hosts) */
    localWrites?: LocalWriteHub;
    /** Dock nav click → switch view and activate/open the task tab */
    selectView: (view: ViewId) => void;
    /** Today `yyyyMMdd` */
    todayStr: () => string;
    /**
     * Kernel event bus (for subscribing to `ws-main`).
     *
     * ★ This **must** use a method signature, not a property signature (`on: (...) => void`):
     *   method parameters are **bivariant**, property parameters are **contravariant** — switching to a property
     *   makes SiYuan SDK's `EventBus` unassignable (`plugin.ts` reports TS2322). `ts/method-signature-style`
     *   defaults to property style, so disable that rule here.
     */
    // eslint-disable-next-line ts/method-signature-style
    eventBus: { on(type: string, fn: (e: CustomEvent) => void): void; off(type: string, fn: (e: CustomEvent) => void): void };
    /** Jump to a block */
    openBlock: (id: string) => void;
    /** Remove from the synchronous index after "no longer a task" */
    forgetTask: (id: string) => void;
    /** Refresh/remove task doc bars right after a task-status change */
    refreshTaskBar?: () => void;
    /** Task write operations */
    toggleDone: (id: string) => Promise<void>;
    createTask: (input: NewTask) => Promise<string | null>;
    /** Resolved default destination for the creation picker; null when unavailable */
    defaultLocation: () => Promise<TaskLocationTarget | null>;
    promoteToTask: (id: string) => Promise<void>;
    toast: (message: string, ms?: number) => void;
    errorToast: (message: string) => void;
}

/** External calendar data (prefs / holidays / subscriptions) — stateless, no I/O at construction */
const calendarData = createCalendarData({ now: () => Date.now(), ...defaultCalendarDataDeps });

/** ★ One SQL query for 6 numbers. Used to be 6 concurrent IPC calls — 8 round-trips per reload */
async function loadCounts(today: string): Promise<Record<SmartListId, number>> {
    const rows = await runSql<Record<string, number>>(countsSql({ today }));
    const r = rows[0] ?? {};
    const out = {} as Record<SmartListId, number>;
    for (const id of smartListIds()) {
        out[id] = Number(r[id] ?? 0);
    }
    return out;
}

/** Host for the views layer (tab) */
export function buildViewHost(deps: HostDeps): ViewHost {
    return {
        today: () => deps.todayStr(),
        nowStamp: () => toDateTimeStr(new Date()),

        load: async (view: ViewId, today: string) => {
            // Dispatch is in views/query.sqlForView (pure function, tested) —
            // every view must map to one query; a missing case becomes "unknown smart list" on device.
            //
            // Fetching uses one SQL query. This used to call
            // `/api/notebook/lsNotebooks` extra to "default the list to the notebook name" (with a 30s cache) —
            // that fallback was deleted (see views/model).
            const rows = await runSql<TaskRow>(sqlForView(view, today));
            return toViewTasks(rows, today);
        },

        loadWithCounts: async (view: ViewId, today: string) => {
            // ★ One SQL query fetches list and 6 numbers together — same snapshot, no drift
            const rows = await runSql<TaskRow & Record<string, unknown>>(listWithCountsSql(view, today));
            // Even an empty list returns one row (list columns all NULL), so counts are always available
            const real = rows.filter(r => r.id);
            return {
                tasks: toViewTasks(real, today),
                counts: countsFromRow(rows[0] ?? {}),
            };
        },

        counts: loadCounts,

        loadRange: async (from: string, to: string, includeDone = false) => {
            const rows = await runSql<TaskRow>(calendarSql(from, to, { includeDone }));
            return toViewTasks(rows, deps.todayStr());
        },

        lists: async () => {
            const rows = await runSql<{ name: string }>(listsSql());
            return rows.map(r => r.name).filter(Boolean);
        },

        listsWithCounts: async () => {
            const rows = await runSql<{ name: string; c: number }>(listsWithCountsSql());
            return rows.filter(r => r.name).map(r => ({ name: r.name, count: Number(r.c) }));
        },

        // ── Calendar-only: display prefs / holidays / third-party subscriptions ──
        calPrefs: async () => calendarData.prefs(),
        saveCalPrefs: async p => calendarData.savePrefs(p),
        holidays: async (year: number) => calendarData.holidays(year),
        calendars: async () => calendarData.calendars(),
        addCalendar: async input => calendarData.addCalendar(input),
        removeCalendar: async (id: string) => calendarData.removeCalendar(id),
        events: async (from: string, to: string) => calendarData.events(from, to),

        trends: async (today: string, days: number) => {
            const axis = recentDays(today, days);
            const from = axis[0] ?? today;
            const to = plusOneDay(axis[axis.length - 1] ?? today);
            const [created, done] = await Promise.all([
                runSql<{ d: string; c: number }>(createdTrendSql(from, to)),
                runSql<{ d: string; c: number }>(doneTrendSql(from, to)),
            ]);
            return { created: fillSeries(created, axis), done: fillSeries(done, axis) };
        },

        distributions: async () => {
            const [byList, byPriority] = await Promise.all([
                runSql<{ name: string; c: number }>(listDistSql()),
                runSql<{ p: string; c: number }>(priorityDistSql()),
            ]);
            return { byList, byPriority };
        },

        // Tags: SiYuan's **built-in** tags attribute; writing it indexes spans automatically
        setTags: async (id: string, tags: string[]) => {
            await setTaskTags(id, tags);
        },

        // ★ Task = document; documents have no checkbox → done state is the custom-quipulo-done timestamp
        toggleDone: async (id: string) => deps.toggleDone(id),

        // ── Pin / abandon actions used by the list row "⋯" menu ──
        setPin: async (id: string, pinned: boolean) => {
            const v = pinned ? "1" : "";
            // Wait until the write is visible: otherwise the immediate list reload reads stale values and looks like "click did nothing"
            await setAttrsAndWait(id, { [ATTR.pin]: v }, ATTR.pin, v);
        },

        setAbandon: async (id: string, abandoned: boolean) => {
            await setAttrsAndWait(id, patchAbandon(abandoned), ATTR.abandoned, abandoned ? "1" : "");
        },

        openBlock: (id: string) => deps.openBlock(id),

        openDetail: (id: string) => {
            // On desktop "detail" is opening the task document: body and attributes are edited there.
            deps.openBlock(id);
        },

        setDue: async (id: string, due: string | null) => {
            const attrs = await getTaskAttrs(id);
            // Use patchRange: it already handles "shift reminders when the due date changes"
            const patch = patchRange(attrs, attrs[ATTR.start] ?? "", due ?? "");
            // Must wait until the write is **visible** before returning: otherwise the immediate reload reads stale values
            // and the UI looks like "edit didn't take effect"
            await setAttrsAndWait(id, patch, ATTR.due, due ?? "");
        },

        setRange: async (id: string, start: string | null, due: string | null) => {
            const attrs = await getTaskAttrs(id);
            const patch = patchRange(attrs, start ?? "", due ?? "");
            await setAttrsAndWait(id, patch, ATTR.due, due ?? "");
        },

        setPriority: async (id: string, priority) => {
            const patch = patchPriority(priority);
            await setAttrsAndWait(id, patch, ATTR.pri, patch[ATTR.pri]);
        },

        setList: async (id: string, list: string) => {
            // Empty string = remove from list (inbox). Empty string equals deleting the attribute.
            await setAttrsAndWait(id, patchList(list), ATTR.list, list);
        },

        renameList: async (from: string, to: string) => {
            await renameTaskList(from, to);
        },

        /**
         * Repeat rule. The value is generated by `@quipulo/core`'s `formatRule` / `fromPreset`;
         * the plugin only writes it. Clearing removes only `ATTR.repeat` (leaves `repeatFrom`, a separate setting).
         */
        setRepeat: async (id: string, rule: string | null) => {
            await setAttrsAndWait(id, { [ATTR.repeat]: rule ?? "" }, ATTR.repeat, rule ?? "");
        },

        // ★ New task = new document (with task marker); return the id since callers may want to select the document next
        createTask: async (input: NewTask) => deps.createTask(input),
        notebooks: async () => listTaskNotebooks(),
        documents: async (notebookId: string) => listNotebookDocuments(notebookId),
        defaultLocation: async () => deps.defaultLocation(),
        locationOf: async (id: string) => taskLocationOf(id),
        moveToLocation: async (id: string, target: TaskLocationTarget) => {
            await moveLocationOrThrow(id, target, deps.i18n);
        },
        writeAttrs: async (id: string, patch: Record<string, string>) => {
            await setAttrsAndWait(id, patch);
        },

        // ── Position is relation: subtask = subdocument ──
        childTasks: async (parentId: string) => childTasksOf(parentId),

        addSubTask: async (parentId: string, input: NewTask | string) => {
            const t = newTaskFromInput(input, deps.todayStr());
            const id = await createSubTask(parentId, t.title, newTaskAttrs(t));
            if (!id) {
                throw new Error(deps.i18n.t("error.task.createFailed"));
            }
        },

        linkToParent: async (taskId: string, parentId: string) => {
            await linkTaskUnder(taskId, parentId);
        },

        detach: async (taskId: string) => {
            const nb = await notebookOf(taskId);
            if (!nb) {
                deps.errorToast(deps.i18n.t("plugin.detachNotebookMissing"));
                return;
            }
            await detachTask(taskId, nb);
        },

        renameTask: async (id: string, title: string) => {
            // Use the document rename API (renames the file, i.e. blocks.content = task title)
            await callKernel("/api/filetree/renameDocByID", { id, title });
        },

        // Task document detail: attributes, body blocks, and document removal
        attrsOf: async (id: string) => getTaskAttrs(id),
        body: async (id: string) => getTaskBody(id),
        appendBody: async (id: string, text: string) => appendTaskBody(id, text),
        updateBody: async (blockId: string, text: string) => updateTaskBody(blockId, text),
        removeBody: async (blockId: string) => deleteTaskBody(blockId),
        insertBodyAfter: async (afterId: string | null, text: string) => {
            if (!afterId) {
                throw new Error(deps.i18n.t("error.insertAfterAnchor"));
            }
            return insertBlockAfter(afterId, text);
        },
        insertBodyFirst: async (taskId: string, text: string) => prependTaskBody(taskId, text),
        moveBody: async (id: string, afterId: string | null) => moveBlock(id, afterId ?? ""),
        removeTask: async (id: string) => removeDocByID(id),

        subscribe: (onChange: () => void) => subscribeTaskChanges(deps, onChange),

        toast: (m: string) => deps.toast(m, 3000),

        currentView: () => deps.viewNav.current(),
        subscribeView: fn => deps.viewNav.subscribe(fn),
        publishCounts: counts => deps.viewNav.setCounts(counts),
        subscribeLocalWrites: fn => deps.localWrites?.subscribe(fn) ?? (() => undefined),
        consumeNewTask: () => deps.viewNav.consumeNewTask(),
    };
}

/** Host for the left dock navigation */
export function buildNavHost(deps: HostDeps): NavDockHost {
    return {
        today: () => deps.todayStr(),
        counts: loadCounts,
        currentView: () => deps.viewNav.current(),
        subscribeView: fn => deps.viewNav.subscribe(fn),
        selectView: view => deps.selectView(view),
        currentCounts: () => deps.viewNav.counts(),
        subscribeCounts: fn => deps.viewNav.subscribeCounts(fn),
        newTask: () => {
            deps.selectView("today");
            deps.viewNav.requestNewTask();
            window.dispatchEvent(new CustomEvent("quipulo:new-task"));
        },
        subscribe: onChange => subscribeTaskChanges(deps, onChange),
    };
}

/** Publish a local write hint for the task views' optimistic overlay. */
function emitLocalWrite(deps: HostDeps, intent: LocalWriteIntent): void {
    deps.localWrites?.publish(intent);
}

/** Host for the block-icon menu */
export function buildBlockMenuDeps(deps: HostDeps): BlockMenuDeps {
    return {
        i18n: deps.i18n,
        now: () => new Date(),
        readAttrs: async (id: string) => getTaskAttrs(id),
        writeAttrs: async (id: string, patch: Record<string, string>) => {
            emitLocalWrite(deps, { kind: "patch", id, attrsPatch: patch });
            try {
                await setAttrsAndWait(id, patch);
            } catch (e) {
                emitLocalWrite(deps, { kind: "cancel", id });
                throw e;
            }
        },
        // ★ Task = document → "Convert to task" promotes this block into a task document
        //   (create doc → move content → delete block).
        promoteToTask: async (id: string) => deps.promoteToTask(id),
        // "No longer a task": remove the task marker, keep all content (re-add custom-quipulo-task to revert)
        demoteFromTask: async (id: string) => {
            emitLocalWrite(deps, { kind: "remove", id });
            try {
                await setAttrsAndWait(id, { [ATTR.task]: "" }, ATTR.task, "");
            } catch (e) {
                emitLocalWrite(deps, { kind: "cancel", id });
                throw e;
            }
            deps.forgetTask(id); // Remove from index, or the menu will still call it a task
            deps.refreshTaskBar?.();
            deps.toast(deps.i18n.t("toast.demotedFromTask"), 3000);
        },
        onError: (m: string) => deps.errorToast(deps.i18n.t("error.actionPrefix", { detail: m })),
    };
}

/**
 * Subscribe to "task data actually changed".
 *
 * ⚠️ **Never** refresh on every `ws-main`: that's the kernel's bus for all pushes,
 * including plugin reloads, background task progress, and sync status. On device, 10 seconds idle with
 * nothing happening caused 7 reloads (8 IPC calls each). Only accept signals classified by `views/txFilter`, plus debounce.
 */
function subscribeTaskChanges(deps: HostDeps, onChange: (ids: string[] | null) => void): () => void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    /** Union within the debounce window; `null` = a batch we can't identify precisely (see `mergeChangedIds`) */
    let pending: string[] | null = [];
    const handler = (event: CustomEvent): void => {
        if (!isTaskDataChange(event?.detail)) {
            return;
        }
        pending = mergeChangedIds(pending, changedTaskIds(event?.detail));
        if (timer !== null) {
            return; // merge the same batch of changes
        }
        timer = setTimeout(() => {
            timer = null;
            const ids = pending;
            pending = [];
            onChange(ids);
        }, 150);
    };
    deps.eventBus.on("ws-main", handler);
    return () => {
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
        deps.eventBus.off("ws-main", handler);
    };
}

function plusOneDay(day: string): string {
    const y = Number(day.slice(0, 4));
    const m = Number(day.slice(4, 6));
    const d = Number(day.slice(6, 8));
    const t = new Date(y, m - 1, d + 1);
    return toDateStr(t);
}

async function notebookOf(id: string): Promise<string | null> {
    const info = await docInfoOf(id);
    return info?.box ?? null;
}

async function moveLocationOrThrow(
    id: string,
    target: TaskLocationTarget,
    i18n: I18n,
): Promise<void> {
    const r = await moveTaskToLocation(id, target);
    if (r.ok) {
        return;
    }
    const key = r.code === "task-not-found"
        ? "error.notebook.taskNotFound"
        : r.code === "task-not-root"
            ? "error.notebook.taskNotRoot"
            : r.code === "notebook-missing"
                ? "error.notebook.missing"
                : r.code === "parent-doc-missing" || r.code === "invalid-parent"
                    ? "error.notebook.parentDocMissing"
                    : "error.notebook.moveFailed";
    throw new Error(i18n.t(key));
}
