/**
 * Task-level write operations — **one shared copy for both hosts**.
 *
 * Why here instead of per host: these operations combine "domain semantics + kernel I/O",
 * and the semantics must be unique. The clearest example is `toggleTaskDone`:
 *
 *   "Complete" = write the `custom-quipulo-done` timestamp **+ generate the next instance
 *   if there is a recurrence rule**
 *
 * Missing the second half makes checking off a recurring task on the App **break the
 * recurrence chain** (desktop generates, mobile does not). And this is hard to notice from
 * code alone — so there must be only one implementation, shared by both hosts.
 *
 * Dependencies: only `./api/*` (kernel I/O) and `@quipulo/core` (domain logic). No React / DOM.
 */

import type { GenerateDeps } from "@quipulo/core/generate";
import type { NewTask } from "@quipulo/core/model/newTask";
import type { CoreI18n } from "@quipulo/i18n/core";
import { generateNextRepeat } from "@quipulo/core/generate";
import { ATTR } from "@quipulo/core/model/attrs";
import { newTaskAttrs } from "@quipulo/core/model/newTask";
import {
    callKernel, createDocWithMd, getTaskAttrs, getTaskTitle, removeDocByID, runSql, setBlockAttrs,
} from "./api/blocks";
import { docInfoOf, ensureTaskNotebook, sanitizeTitle, setAttrsAndWait } from "./api/views";

export type TaskOpCode
    = "notebook-unavailable" | "parent-doc-unavailable" | "parent-doc-move-failed"
        | "create-failed" | "repeat-generate-failed";

export interface TaskOpResult {
    ok: boolean;
    /** Structured error code (plugin translates by current locale; the App currently reads message) */
    code?: TaskOpCode;
    /** Interpolation params (e.g. { detail }) */
    params?: Record<string, string>;
    /** Chinese fallback message for the not-yet-localized App; desktop host translates code */
    message?: string;
    /** Id of the newly created document */
    id?: string;
}

const fail = (code: TaskOpCode, message: string): TaskOpResult => ({ ok: false, code, message });

/** `yyyyMMddHHmm` (local time zone) */
export function stampNow(now: Date = new Date()): string {
    const p = (n: number): string => String(n).padStart(2, "0");
    return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}${p(now.getHours())}${p(now.getMinutes())}`;
}

/**
 * Dependencies for recurring task generation — all kernel calls, host-independent.
 *
 * `now` is injectable for testing the "recur from completion time" semantics.
 */
export function buildGenerateDeps(
    now: () => Date = () => new Date(),
    i18n?: CoreI18n,
    toast?: (message: string) => void,
): GenerateDeps {
    return {
        now,
        i18n,
        toast,
        readAttrs: async (id: string) => getTaskAttrs(id),
        readTitle: async (id: string) => getTaskTitle(id),
        exportBody: async (id: string) => {
            const res = await callKernel<{ content?: string }>("/api/export/exportMdContent", { id });
            return res?.content ?? "";
        },
        notebookOf: async (id: string) => {
            const info = await docInfoOf(id);
            return info?.box ?? null;
        },
        createDoc: async (notebook: string, title: string, markdown: string) =>
            createDocWithMd(notebook, `/${sanitizeTitle(title)}`, markdown),
        writeAttrs: async (id: string, patch: Record<string, string>) => setAttrsAndWait(id, patch, ATTR.task, "1"),
    };
}

/**
 * Toggle completion state.
 *
 * Writes the `custom-quipulo-done` timestamp (documents have no checkbox), **and**:
 * transitioning from incomplete -> complete generates the next instance if a recurrence
 * rule exists.
 *
 * ⚠️ A generation failure **must not** fail the "complete" action — the user tapped
 * complete, not generate.
 */
export async function toggleTaskDone(
    id: string,
    deps: { generateDeps?: GenerateDeps; now?: () => Date } = {},
): Promise<TaskOpResult> {
    const attrs = await getTaskAttrs(id);
    const wasDone = (attrs[ATTR.done] ?? "").trim() !== "";
    const next = wasDone ? "" : stampNow(deps.now?.() ?? new Date());
    await setAttrsAndWait(id, { [ATTR.done]: next }, ATTR.done, next);

    if (!wasDone) {
        try {
            const nextId = await generateNextRepeat(id, deps.generateDeps ?? buildGenerateDeps(deps.now));
            return nextId ? { ok: true, id: nextId } : { ok: true };
        } catch (e) {
            // Generation failure does not affect "complete task" itself; keep code so the host can translate it
            const detail = (e as Error)?.message ?? "重复生成失败";
            return {
                ok: true,
                code: "repeat-generate-failed",
                params: { detail },
                message: `结绳：${detail}`,
            };
        }
    }
    return { ok: true };
}

/**
 * Create a task document (task = document).
 *
 * **Do not write `# Title` in markdown** — the title comes from the document path; writing
 * one becomes the first body block (observed on a real device).
 *
 * ## Why it takes **a whole task**, not just "title + date"
 *
 * Entries like "quick capture" naturally carry priority / list / repeat / tags
 * (e.g. `*tomorrow !high ~work ^daily #quarter`).
 * It used to take only title + date, so both hosts implemented "create first, then patch
 * attributes one by one": creating took 3~5 kernel round trips, each polling SQL via
 * `setAttrsAndWait` — slow, and **a mid-way failure left half a task** (title present,
 * priority missing).
 *
 * Now the attribute patch is **written in one shot**, and "how an attribute should be set"
 * has a single answer (`newTaskAttrs` in `core/model/newTask.ts`).
 */
export async function createTaskDoc(
    input: NewTask,
    opts: { notebook?: string | null; parentDocId?: string | null } = {},
): Promise<TaskOpResult> {
    const preferred = opts.notebook !== undefined ? opts.notebook : input.notebook;
    // Do not silently fall back to the first when a notebook is explicit; use the default only when unspecified (App)
    const notebook = await ensureTaskNotebook(preferred, { fallbackFirst: preferred == null });
    if (!notebook) {
        return fail("notebook-unavailable", "结绳：找不到可用的笔记本，无法新建任务");
    }
    const parentDocId = (opts.parentDocId ?? "").trim() || null;
    if (parentDocId) {
        const parentInfo = await docInfoOf(parentDocId);
        if (!parentInfo || parentInfo.box !== notebook) {
            return fail("parent-doc-unavailable", "结绳：默认父文档不可用（已删除、已关闭或不在目标笔记本内）");
        }
    }
    const id = await createDocWithMd(notebook, `/${sanitizeTitle(input.title)}`, "");
    if (!id) {
        return fail("create-failed", "结绳：新建任务文档失败");
    }
    if (parentDocId) {
        try {
            await callKernel<unknown>("/api/filetree/moveDocsByID", { fromIDs: [id], toID: parentDocId });
        } catch {
            try {
                await removeDocByID(id);
            } catch {
                // Keep the parent move failure as the reported error; cleanup is best-effort.
            }
            return fail("parent-doc-move-failed", "结绳：无法把新任务移动到默认父文档下");
        }
    }
    await setAttrsAndWait(id, newTaskAttrs(input), ATTR.task, "1");
    return { ok: true, id };
}

const sqlString = (value: string): string => `'${value.replace(/'/g, "''")}'`;

/**
 * Rename a list across every document carrying it (`custom-quipulo-list = from`).
 *
 * One shared implementation for both hosts: list names live as an attribute on each task document,
 * not as their own record, so a whole-list rename is a batch rewrite. Writes run in small parallel
 * batches; if any write fails, all already-written documents are restored to the old name before
 * the error is rethrown — a half-renamed list would silently merge unrelated tasks.
 */
export async function renameTaskList(from: string, to: string): Promise<number> {
    const oldName = from.trim();
    const newName = to.trim();
    if (!oldName || !newName) {
        throw new Error("List name cannot be empty");
    }
    if (oldName === newName) {
        return 0;
    }
    const rows = await runSql<{ id: string }>(
        `select distinct block_id as id from attributes where name='${ATTR.list}' and value=${sqlString(oldName)} order by block_id`,
    );
    const ids = [...new Set(rows.map(r => r.id).filter(Boolean))];
    if (ids.length === 0) {
        return 0;
    }

    const succeeded: string[] = [];
    let failure: unknown = null;
    let cursor = 0;
    const worker = async (): Promise<void> => {
        while (failure === null) {
            const id = ids[cursor];
            cursor += 1;
            if (!id) {
                return;
            }
            try {
                await setBlockAttrs(id, { [ATTR.list]: newName });
                succeeded.push(id);
            } catch (e) {
                failure = e;
                return;
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(12, ids.length) }, async () => worker()));
    if (failure !== null) {
        const rollback = await Promise.allSettled(succeeded.map(async id => setBlockAttrs(id, { [ATTR.list]: oldName })));
        const unrestored = succeeded.filter((_, i) => rollback[i]?.status === "rejected");
        if (unrestored.length > 0) {
            const detail = (failure as Error)?.message ?? String(failure);
            const err = new Error(`List rename failed (${detail}); ${unrestored.length} task(s) remain as "${newName}": ${unrestored.join(", ")}`) as Error & {
                code: string;
                rollbackFailures: string[];
                targetName: string;
            };
            err.code = "rename-rollback-failed";
            err.rollbackFailures = unrestored;
            err.targetName = newName;
            throw err;
        }
        throw failure;
    }
    return ids.length;
}
