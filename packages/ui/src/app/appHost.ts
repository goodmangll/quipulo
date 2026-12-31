/**
 * **App-side view host** — the `ViewHost` implementation, matching the plugin-side host interface.
 *
 * Why it lives in `packages/ui`: it has **zero DOM references** (just wires together SQL queries, attribute patches
 * and task operations), so it is host-agnostic by nature. Having each shell write its own
 * would mean "two implementations of one semantic" — the same mistake as writing `system-ui` in 12 places.
 *
 * ⚠️ **This layer must not touch the DOM** ("zero DOM references" is a constraint, not a description): it is used by the RN shell
 * (`apps/app` — no `document`) and node-environment integration tests (`tests/integration/appHost.test.ts`).
 * Design-token CSS variable injection is the **DOM host's** job, done in `apps/plugin/src/plugin.ts`
 * (`ensureThemeCss`) — moving it here would crash the App on startup and make integration tests throw "document is not defined".
 *
 * Isomorphic with the plugin side's `apps/plugin/src/plugin/hosts.ts`, replacing 5 host-specific things:
 *
 * | Capability | Plugin (inside SiYuan) | App |
 * |---|---|---|
 * | Locate a block | Scroll there in the editor | Record it for "back to SiYuan" |
 * | Open details | Open the task document | Detail page |
 * | External change notifications | `ws-main` event bus | No subscription; refetches on foreground/view switch |
 * | Toast | SiYuan toast | Own toast |
 * | Complete / create | Shared `taskOps` | **The same** |
 *
 * Everything else (SQL queries, row mapping, attribute patches) **reuses** `packages/ui` and `packages/siyuan-client` directly.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { Priority } from "@quipulo/core/model/priority";
import type { ViewHost, ViewId } from "../views/host";
import type { TaskRow } from "../views/model";
import type { SmartListId } from "../views/query";
import { ATTR } from "@quipulo/core/model/attrs";
import { addDays, toDateStr, toDateTimeStr } from "@quipulo/core/model/date";
import { newTaskAttrs, newTaskFromInput } from "@quipulo/core/model/newTask";
import { appendTaskBody, callKernel, deleteTaskBody, getTaskAttrs, getTaskBody, insertBlockAfter, moveBlock, prependTaskBody, removeDocByID, runSql, updateTaskBody } from "@quipulo/siyuan-client/api/blocks";
import {
    childTasksOf, createSubTask, detachTask, linkTaskUnder, setAttrsAndWait,
} from "@quipulo/siyuan-client/api/views";
import { createTaskDoc, renameTaskList, toggleTaskDone } from "@quipulo/siyuan-client/taskOps";
import { patchAbandon, patchList, patchPriority, patchRange } from "../panel/panelActions";
import { toViewTasks } from "../views/model";
import {
    calendarSql, countsFromRow, countsSql, listsSql, listsWithCountsSql, listWithCountsSql, smartListIds,
    sqlForView,
} from "../views/query";
import {
    createdTrendSql, doneTrendSql, fillSeries, listDistSql, priorityDistSql, recentDays,
} from "../views/stats";

export interface AppHostDeps {
    /** Open the detail page (the App's own UI) */
    openDetail: (id: string) => void;
    /** "Locate in SiYuan" — not possible in the App; record it for the user to see */
    openBlock: (id: string) => void;
    toast: (message: string) => void;
}

/** Notebook id of the task document — needed for detaching (`detachTask` requires the target notebook) */
async function notebookOf(id: string): Promise<string | null> {
    const rows = await runSql<{ box: string }>(`select box from blocks where id='${id}' limit 1`);
    return rows[0]?.box ?? null;
}

function plusOneDay(d: string): string {
    return toDateStr(addDays(new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T00:00:00`), 1));
}

export function buildAppViewHost(deps: AppHostDeps): ViewHost {
    return {
        today: () => toDateStr(new Date()),
        nowStamp: () => toDateTimeStr(new Date()),

        load: async (view: ViewId, today: string) => {
            // Dispatch lives in views/query.sqlForView (pure function, tested) — every view must have a home
            // Fetching is a single SQL: lists don't fetch notebooks (default = Inbox)
            const rows = await runSql<TaskRow>(sqlForView(view, today));
            return toViewTasks(rows, today);
        },

        loadWithCounts: async (view: ViewId, today: string) => {
            // ★ One SQL fetches the list and 6 counts together — same snapshot, never out of sync
            const rows = await runSql<TaskRow & Record<string, unknown>>(listWithCountsSql(view, today));
            const real = rows.filter(r => r.id);
            return {
                tasks: toViewTasks(real, today),
                counts: countsFromRow(rows[0] ?? {}),
            };
        },

        counts: async (today: string) => {
            const rows = await runSql<Record<string, number>>(countsSql({ today }));
            const r = rows[0] ?? {};
            const out = {} as Record<SmartListId, number>;
            for (const id of smartListIds()) {
                out[id] = Number(r[id] ?? 0);
            }
            return out;
        },

        loadRange: async (from: string, to: string) => {
            const rows = await runSql<TaskRow>(calendarSql(from, to));
            return toViewTasks(rows, toDateStr(new Date()));
        },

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

        lists: async () => {
            const rows = await runSql<{ name: string }>(listsSql());
            return rows.map(r => r.name).filter(Boolean);
        },

        listsWithCounts: async () => {
            const rows = await runSql<{ name: string; c: number }>(listsWithCountsSql());
            return rows.filter(r => r.name).map(r => ({ name: r.name, count: Number(r.c) }));
        },

        // Tags use SiYuan's **built-in** tags attribute; SiYuan indexes it in spans automatically on write
        setTags: async (id: string, tags: string[]) => {
            const v = tags.map(x => x.trim()).filter(Boolean).join(",");
            await setAttrsAndWait(id, { tags: v }, "tags", v);
        },

        // ★ Complete = write timestamp + generate recurrence — **same implementation as the plugin** (missing it breaks the recurrence chain)
        toggleDone: async (id: string) => {
            const r = await toggleTaskDone(id);
            if (!r.ok && r.message) {
                deps.toast(r.message);
            }
        },

        openBlock: (id: string) => deps.openBlock(id),
        openDetail: (id: string) => deps.openDetail(id),

        setDue: async (id: string, due: string | null) => {
            const attrs = await runSql<{ name: string; value: string }>(
                `select name, value from attributes where block_id='${id}'`,
            ).then(rows => Object.fromEntries(rows.map(r => [r.name, r.value])));
            // Use patchRange: it already handles "reminders shift when dates change"
            const patch = patchRange(attrs, attrs[ATTR.start] ?? "", due ?? "");
            await setAttrsAndWait(id, patch, ATTR.due, due ?? "");
        },

        setRange: async (id: string, start: string | null, due: string | null) => {
            const attrs = await runSql<{ name: string; value: string }>(
                `select name, value from attributes where block_id='${id}'`,
            ).then(rows => Object.fromEntries(rows.map(r => [r.name, r.value])));
            const patch = patchRange(attrs, start ?? "", due ?? "");
            await setAttrsAndWait(id, patch, ATTR.due, due ?? "");
        },

        setPriority: async (id: string, priority: Priority) => {
            const patch = patchPriority(priority);
            await setAttrsAndWait(id, patch, ATTR.pri, patch[ATTR.pri]);
        },

        setList: async (id: string, list: string) => {
            await setAttrsAndWait(id, patchList(list), ATTR.list, list);
        },

        renameList: async (from: string, to: string) => {
            await renameTaskList(from, to);
        },

        // Two actions needed by the list row "⋯" menu — same approach as the plugin host (same attribute, same wait semantics)
        setPin: async (id: string, pinned: boolean) => {
            const v = pinned ? "1" : "";
            await setAttrsAndWait(id, { [ATTR.pin]: v }, ATTR.pin, v);
        },

        setAbandon: async (id: string, abandoned: boolean) => {
            await setAttrsAndWait(id, patchAbandon(abandoned), ATTR.abandoned, abandoned ? "1" : "");
        },

        /**
         * Recurrence rule. The value must be generated by `@quipulo/core`'s `formatRule` / `fromPreset` —
         * that is the single copy shared by plugin and panel; hand-written literals make "recurrence set but not effective".
         * `null` = clear.
         */
        setRepeat: async (id: string, rule: string | null) => {
            await setAttrsAndWait(id, { [ATTR.repeat]: rule ?? "" }, ATTR.repeat, rule ?? "");
        },

        writeAttrs: async (id: string, patch: Record<string, string>) => {
            await setAttrsAndWait(id, patch);
        },
        createTask: async (input: NewTask) => {
            const r = await createTaskDoc(input);
            if (!r.ok) {
                deps.toast(r.message ?? "新建失败");
                return null;
            }
            return r.id ?? null;
        },

        // ── Position is relationship: subtask = subdocument ──
        childTasks: async (parentId: string) => childTasksOf(parentId),
        addSubTask: async (parentId: string, input: NewTask | string) => {
            const t = newTaskFromInput(input);
            const id = await createSubTask(parentId, t.title, newTaskAttrs(t));
            if (!id) {
                throw new Error("Quipulo: failed to create subtask");
            }
        },
        linkToParent: async (taskId: string, parentId: string) => {
            await linkTaskUnder(taskId, parentId);
        },
        detach: async (taskId: string) => {
            const nb = await notebookOf(taskId);
            if (!nb) {
                deps.toast("结绳：找不到任务所在笔记本，无法解除");
                return;
            }
            await detachTask(taskId, nb);
        },

        renameTask: async (id: string, title: string) => {
            await callKernel("/api/filetree/renameDocByID", { id, title });
        },

        attrsOf: async (id: string) => getTaskAttrs(id),
        body: async (id: string) => getTaskBody(id),
        appendBody: async (id: string, text: string) => appendTaskBody(id, text),
        // All three edit actions are thin wrappers: the real implementation (including markdown round-trip) lives in siyuan-client,
        // covered by integration tests against a real kernel
        updateBody: async (blockId: string, text: string) => updateTaskBody(blockId, text),
        removeBody: async (blockId: string) => deleteTaskBody(blockId),
        insertBodyAfter: async (afterId: string | null, text: string) => {
            if (!afterId) {
                throw new Error("insertBodyAfter requires afterId (use appendBody for the end, insertBodyFirst for the front)");
            }
            return insertBlockAfter(afterId, text);
        },
        insertBodyFirst: async (taskId: string, text: string) => prependTaskBody(taskId, text),
        moveBody: async (id: string, afterId: string | null) => moveBlock(id, afterId ?? ""),
        removeTask: async (id: string) => removeDocByID(id),

        // External change notifications: the App has no kernel subscription; it refetches on foreground/view switch.
        subscribe: () => () => {},

        toast: (m: string) => deps.toast(m),
    };
}
