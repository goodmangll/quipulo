/**
 * Data access for the view layer: view queries, task creation and location, calendar data.
 * **I/O only, no logic** — all logic lives in views/query.ts and views/model.ts (pure, testable).
 */

import { ATTR } from "@quipulo/core/model/attrs";
import { waitFor } from "../util/waitFor";
import { callKernel, createDocWithMd, getBlockAttrs, runSql, setBlockAttrs } from "./blocks";

export interface Notebook { id: string; name: string; icon?: string; closed?: boolean }

async function allNotebooks(): Promise<Notebook[]> {
    const res = await callKernel<{ notebooks?: Notebook[] }>("/api/notebook/lsNotebooks", {});
    return res?.notebooks ?? [];
}

/** Open notebooks */
export async function openNotebooks(): Promise<Notebook[]> {
    return (await allNotebooks()).filter(n => !n.closed);
}

/** Notebooks a new task can go into (open only, preserving kernel order) */
export async function listTaskNotebooks(): Promise<{ id: string; name: string; icon?: string }[]> {
    return (await openNotebooks()).map(n => ({ id: n.id, name: n.name, ...(n.icon ? { icon: n.icon } : {}) }));
}

/** A document option for location pickers (parent document / default task parent). */
export interface TaskDocOption {
    id: string;
    title: string;
    hpath: string;
}

/** All documents in one notebook, ordered by SiYuan hpath. SQL-backed; used only by pickers/settings. */
export async function listNotebookDocuments(notebookId: string): Promise<TaskDocOption[]> {
    const safe = (notebookId ?? "").replace(/'/g, "''");
    if (!safe) {
        return [];
    }
    const rows = await runSql<{ id: string; content: string | null; hpath: string | null }>(
        `select id, content, hpath from blocks where type='d' and box='${safe}' order by hpath limit 1000`,
    );
    return rows.map(r => ({
        id: r.id,
        title: (r.content ?? "").trim() || r.id,
        hpath: r.hpath || "/",
    }));
}

interface DocInfo {
    box: string;
    path: string;
    title: string;
}

/** Read document location/title from SiYuan's in-memory block tree (no SQL index lag). */
export async function docInfoOf(id: string): Promise<DocInfo | null> {
    try {
        const info = await callKernel<{ box?: string; path?: string; rootTitle?: string }>(
            "/api/block/getBlockInfo",
            { id },
        );
        const box = (info?.box ?? "").trim();
        if (!box) {
            return null;
        }
        return { box, path: info?.path ?? "", title: (info?.rootTitle ?? "").trim() || id };
    } catch {
        return null;
    }
}

function parentDocIdOf(path: string): string | null {
    const segments = (path ?? "").split("/").filter(Boolean);
    if (segments.length < 2) {
        return null;
    }
    return segments[segments.length - 2].replace(/\.sy$/, "");
}

/**
 * Wait until this attribute is visible in the **SQL index** (slow: measured ~2.5s).
 *
 * Only callers that **must read via SQL immediately after writing** need it (integration
 * tests, or offline queue reconciliation).
 * The UI must **never** use it — the UI should go through `taskStore`'s optimistic overlay,
 * otherwise every write waits pointlessly on the slow index.
 */
export async function waitAttrInSql(
    id: string, name: string, value: string, timeoutMs = 10_000,
): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const rows = await runSql<{ v: string | null }>(
            `select (select value from attributes where block_id=b.id and name='${name}') as v
             from blocks b where b.id='${id}' limit 1`,
        );
        if ((rows[0]?.v ?? "") === value) {
            return true;
        }
        if (Date.now() >= deadline) {
            return false;
        }
        await new Promise(r => setTimeout(r, 150));
    }
}

/**
 * Read one attribute value from SiYuan's **in-memory block tree** (`getBlockAttrs`).
 *
 * Used to judge "is the write visible yet": the SQL `attributes` table lags ~2.5s behind
 * `setBlockAttrs` (measured on a real device: write returns in ~97ms, SQL sees it at ~2519ms),
 * while the in-memory tree is visible in ~2ms.
 *
 * ⚠️ View queries still use SQL, so the list itself lags ~2.5s — that gap is covered by
 * `taskStore`'s optimistic overlay (`pending`) and should not be waited on here.
 */
async function readAttrValue(id: string, name: string): Promise<string> {
    const attrs = await getBlockAttrs(id);
    return attrs[name] ?? "";
}

/**
 * Write attributes and **wait until they are actually readable**.
 *
 * Reloading immediately after `setBlockAttrs` reads stale values — measured ~1s
 * visibility delay on a real device. That is why the view "changes the date but still
 * shows the old one".
 */
export async function setAttrsAndWait(
    id: string, patch: Record<string, string>, expectKey?: string, expectValue?: string,
): Promise<void> {
    await setBlockAttrs(id, patch);
    if (expectKey === undefined) {
        return;
    }
    await waitFor(
        async () => readAttrValue(id, expectKey),
        v => v === (expectValue ?? ""),
    );
}

/** Default notebook for task documents (created if absent) */
export const TASK_NOTEBOOK = "任务";

/**
 * Find a notebook that can hold task documents.
 *
 * When `preferred` (explicit notebook id) is given it must match, otherwise null — never
 * silently switch targets. When unspecified, use the default fallback: first look for a
 * notebook with the default task notebook name, then fall back to the first open one unless
 * `fallbackFirst === false`.
 */
export async function ensureTaskNotebook(
    preferred?: string | null,
    opts: { fallbackFirst?: boolean } = {},
): Promise<string | null> {
    const notebooks = await openNotebooks();
    if (preferred) {
        return notebooks.find(n => n.id === preferred)?.id ?? null;
    }
    const named = notebooks.find(n => n.name === TASK_NOTEBOOK);
    if (named) {
        return named.id;
    }
    return opts.fallbackFirst === false ? null : (notebooks[0]?.id ?? null);
}

export interface TaskLocationInfo {
    notebookId: string;
    notebookName: string;
    notebookIcon?: string;
    /** Immediate parent document when the task is nested; absent at notebook root. */
    parentDocId?: string;
    parentDocTitle?: string;
    /** True only when the parent document itself is a task (making this a subtask). */
    parentIsTask?: boolean;
    /** Tasks under plain documents are still standalone and movable; subtasks under a task are not. */
    movable: boolean;
}

/**
 * The task document's current location.
 *
 * Uses `/api/block/getBlockInfo` (in-memory document tree info with `box` and `path`)
 * rather than SQL: SQL indexing lags after creation, and this still resolves when the task
 * edit modal opens right after creation.
 * A top-level document path is `/<docId>.sy`; a nested document has extra parent segments.
 * Only a parent that is itself a task makes the document a **subtask**; a task placed under
 * an ordinary document is still a standalone task with a movable location.
 */
export async function taskLocationOf(taskId: string): Promise<TaskLocationInfo | null> {
    const info = await docInfoOf(taskId);
    if (!info) {
        return null;
    }
    const notebooks = await allNotebooks().catch(() => []);
    const nb = notebooks.find(n => n.id === info.box);
    const parentDocId = parentDocIdOf(info.path);
    let parentFields: Pick<TaskLocationInfo, "parentDocId" | "parentDocTitle" | "parentIsTask"> = {};
    if (parentDocId) {
        const parentInfo = await docInfoOf(parentDocId);
        const parentAttrs: Record<string, string> = await getBlockAttrs(parentDocId).catch(() => ({}));
        const parentIsTask = (parentAttrs[ATTR.task] ?? "").trim() === "1";
        parentFields = {
            parentDocId,
            parentDocTitle: parentInfo?.title ?? parentDocId,
            parentIsTask,
        };
    }
    return {
        notebookId: info.box,
        notebookName: nb?.name ?? info.box,
        ...(nb?.icon ? { notebookIcon: nb.icon } : {}),
        ...parentFields,
        movable: parentFields.parentIsTask !== true,
    };
}

export interface TaskLocationTarget {
    notebookId: string;
    /** Optional parent document inside the target notebook; null/empty = notebook root. */
    parentDocId?: string | null;
}

export type MoveTaskToLocationCode
    = "task-not-found" | "task-not-root" | "notebook-missing" | "parent-doc-missing" | "invalid-parent" | "move-failed";
export interface MoveTaskToLocationResult {
    ok: boolean;
    code?: MoveTaskToLocationCode;
}

/**
 * Move a task document to a notebook root or under a document inside that notebook.
 *
 * Subtasks (parent document is itself a task) cannot move alone -> `task-not-root`.
 * The target notebook must be open; an optional parent document must belong to that notebook
 * and cannot be the task itself or one of its descendants.
 */
export async function moveTaskToLocation(
    taskId: string,
    target: TaskLocationTarget,
): Promise<MoveTaskToLocationResult> {
    const loc = await taskLocationOf(taskId);
    if (!loc) {
        return { ok: false, code: "task-not-found" };
    }
    if (!loc.movable) {
        return { ok: false, code: "task-not-root" };
    }
    const targetNb = (await openNotebooks()).find(n => n.id === target.notebookId);
    if (!targetNb) {
        return { ok: false, code: "notebook-missing" };
    }
    const parentDocId = (target.parentDocId ?? "").trim() || null;
    if (parentDocId) {
        if (parentDocId === taskId) {
            return { ok: false, code: "invalid-parent" };
        }
        const parentInfo = await docInfoOf(parentDocId);
        if (!parentInfo || parentInfo.box !== target.notebookId) {
            return { ok: false, code: "parent-doc-missing" };
        }
        const parentSegs = parentInfo.path.split("/").filter(Boolean).map(x => x.replace(/\.sy$/, ""));
        if (parentSegs.includes(taskId)) {
            return { ok: false, code: "invalid-parent" };
        }
    }
    if (loc.notebookId === target.notebookId && (loc.parentDocId ?? null) === parentDocId) {
        return { ok: true };
    }
    try {
        await callKernel<unknown>("/api/filetree/moveDocsByID", {
            fromIDs: [taskId],
            toID: parentDocId ?? target.notebookId,
        });
    } catch {
        return { ok: false, code: "move-failed" };
    }
    return { ok: true };
}

/**
 * Document title -> safe path segment.
 *
 * SiYuan document paths cannot contain characters like `/` or the document lands in a
 * different directory. The title itself (`blocks.content`) is unaffected; only the path
 * uses the sanitized version.
 */
export function sanitizeTitle(title: string): string {
    const cleaned = (title ?? "").replace(/[\\/:*?"<>|#\n\r\t]/g, " ").trim();
    return cleaned || "未命名任务";
}

/* ────────────────────────────────────────────────────────────────────────────
 * "Position is relationship": subtask = child document.
 * Parent-child is carried by **file tree position** (SiYuan's document tree relies on
 * hpath; parent_id is empty — verified).
 * Attach/detach parent-child = move the document with moveDocsByID.
 * ──────────────────────────────────────────────────────────────────────────── */

/** Attach a task under another task (= become its subtask). Works at any depth in one step. */
export async function linkTaskUnder(taskId: string, parentId: string): Promise<void> {
    const res = await callKernel<unknown>("/api/filetree/moveDocsByID", {
        fromIDs: [taskId],
        toID: parentId,
    });
    void res;
}

/** Detach a task back to its notebook root (= remove parent task) */
export async function detachTask(taskId: string, notebook: string): Promise<void> {
    // ⚠️ This used the **path-based** `/api/filetree/moveDocs`, which **always** failed:
    //      `{"code":-1,"msg":"block not found"}` — even with a perfectly correct hpath,
    //      with or without `.sy` suffix (tried each on a real kernel).
    //      Paths also came from async SQL indexing and were racy.
    // ✨ Switched to the ID-based endpoint: `toID` = **notebook ID** moves to that
    //      notebook's root (per official API docs). Measured `code: 0`, document indeed
    //      returned to the notebook root.
    await callKernel<unknown>("/api/filetree/moveDocsByID", { fromIDs: [taskId], toID: notebook });
}

/** SQLite LIKE prefix literal for an hpath subtree: quote single quotes and escape LIKE wildcards. */
function sqlLikePrefix(prefix: string): string {
    const escaped = prefix
        .replace(/\\/g, "\\\\")
        .replace(/'/g, "''")
        .replace(/%/g, "\\%")
        .replace(/_/g, "\\_");
    return `'${escaped}/%'`;
}

/**
 * Create a subtask under a task (= create a child document).
 *
 * The approach is "create at root first, then attach" rather than building hpath directly:
 * paths may contain characters needing escaping, and this reuses the verified attach path.
 *
 * `attrs` and the task marker are **written in one shot** (same rule as
 * `taskOps.createTaskDoc`) — subtasks are also typed as one line
 * (e.g. `write report *tomorrow9am !high`); writing in two steps leaves a dateless subtask if the second
 * fails.
 */
export async function createSubTask(
    parentId: string,
    title: string,
    attrs: Record<string, string> = {},
): Promise<string | null> {
    const info = await docInfoOf(parentId);
    const notebook = info?.box ?? "";
    if (!notebook || !title.trim()) {
        return null;
    }
    const id = await createDocWithMd(notebook, `/${sanitizeTitle(title)}`, "");
    if (!id) {
        return null;
    }
    await linkTaskUnder(id, parentId);
    await setAttrsAndWait(id, { ...attrs, [ATTR.task]: "1" }, ATTR.task, "1");
    // SQL's hpath/attributes index lags ~2.5s; the editor reloads children right after this resolves.
    await waitFor(async () => childTasksOf(parentId), list => list.some(c => c.id === id), { timeoutMs: 4000 });
    return id;
}

export interface ChildProgress {
    /** Number of direct subtasks completed */
    done: number;
    /** Total number of direct subtasks */
    total: number;
}

/**
 * Completion progress of direct subtasks — the `⤷ 2/5` on the task document info bar.
 *
 * Counts only **direct** child documents (hpath segment count = parent + 1), and each must
 * itself be a task (`custom-quipulo-task=1`) — otherwise "an ordinary note hanging under a
 * task document" would count as a subtask.
 */
export async function childTaskProgress(parentId: string): Promise<ChildProgress> {
    const rows = await runSql<{ hpath: string }>(
        `select hpath from blocks where id='${parentId}' limit 1`,
    );
    const hp = rows[0]?.hpath;
    if (!hp) {
        return { done: 0, total: 0 };
    }
    const depth = hp.split("/").filter(Boolean).length;
    const children = await runSql<{ hpath: string; done: string | null }>(
        `select b.hpath,
                (select value from attributes a where a.block_id=b.id and a.name='${ATTR.done}') as done
         from blocks b
         where b.type='d' and b.hpath like ${sqlLikePrefix(hp)} escape '\\'
           and exists (select 1 from attributes t where t.block_id=b.id and t.name='${ATTR.task}' and t.value='1')
           and ((select value from attributes ab where ab.block_id=b.id and ab.name='${ATTR.abandoned}') is null or (select value from attributes ab where ab.block_id=b.id and ab.name='${ATTR.abandoned}') != '1')`,
    );
    const direct = children.filter(c => c.hpath.split("/").filter(Boolean).length === depth + 1);
    return { done: direct.filter(c => !!c.done).length, total: direct.length };
}

export async function childTasksOf(parentId: string): Promise<{ id: string; title: string }[]> {
    const rows = await runSql<{ hpath: string }>(
        `select hpath from blocks where id='${parentId}' limit 1`,
    );
    const hp = rows[0]?.hpath;
    if (!hp) {
        return [];
    }
    // The hpath prefix frames the whole subtree; then filter deeper levels by '/' segment count to keep only direct children
    const depth = hp.split("/").filter(Boolean).length;
    const children = await runSql<{ id: string; hpath: string; title: string }>(
        `select id, hpath, content as title from blocks b
         where type='d' and hpath like ${sqlLikePrefix(hp)} escape '\\'
           and exists (select 1 from attributes t where t.block_id=b.id and t.name='${ATTR.task}' and t.value='1')
           and ((select value from attributes ab where ab.block_id=b.id and ab.name='${ATTR.abandoned}') is null or (select value from attributes ab where ab.block_id=b.id and ab.name='${ATTR.abandoned}') != '1')
         order by hpath`,
    );
    return children
        .filter(c => c.hpath.split("/").filter(Boolean).length === depth + 1)
        .map(c => ({ id: c.id, title: c.title }));
}

/** Read the document's native tags (type='tag' spans content, comma string, unsorted before dedupe) */
export async function taskTagsOf(id: string): Promise<string[]> {
    const rows = await runSql<{ t: string | null }>(
        `select (select group_concat(s.content, ',') from spans s
          where s.type='tag' and s.root_id=b.id) t from blocks b where b.id='${id}'`,
    );
    return (rows[0]?.t ?? "").split(",").map(x => x.trim()).filter(Boolean);
}

/** Write the document's native tags attribute (SiYuan builds the spans index automatically) */
export async function setTaskTags(id: string, tags: string[]): Promise<void> {
    const v = tags.map(x => x.trim()).filter(Boolean).join(",");
    await setAttrsAndWait(id, { tags: v }, "tags", v);
}
