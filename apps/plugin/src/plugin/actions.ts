/**
 * Task write operations — behavior layer, no plugin lifecycle.
 *
 * Each function declares only what it needs (dependency injection), so it can be unit-tested without SiYuan
 * and without constructing the `Plugin` subclass.
 */

import type { GenerateDeps } from "@quipulo/core/generate";
import type { NewTask } from "@quipulo/core/model/newTask";
import type { I18n } from "@quipulo/i18n";
import type { TaskOpCode } from "@quipulo/siyuan-client/taskOps";
import { ATTR } from "@quipulo/core/model/attrs";
import { splitTaskBlock } from "@quipulo/core/model/body";
import { zhI18n } from "@quipulo/i18n";
import {
    callKernel, createDocWithMd, deleteBlock, getBlockKramdown, removeDocByID,
} from "@quipulo/siyuan-client/api/blocks";
import { docInfoOf, ensureTaskNotebook, sanitizeTitle, setAttrsAndWait } from "@quipulo/siyuan-client/api/views";
// ★ Shared between hosts: "complete = write timestamp + generate repeat" and "create task"; see taskOps comments
import {
    createTaskDoc as sharedCreateTaskDoc, buildGenerateDeps as sharedGenerateDeps,
    toggleTaskDone as sharedToggleTaskDone,
} from "@quipulo/siyuan-client/taskOps";

export type ActionCode
    = "notebook-missing" | "parent-doc-unavailable" | "parent-doc-move-failed"
        | "block-no-title" | "create-doc-failed";

export interface ActionResult {
    ok: boolean;
    /** Structured error code (host can localize) */
    code?: ActionCode | TaskOpCode;
    /** Failure reason (already localized, ready to show) */
    message?: string;
    /** Success toast (optional) */
    toast?: string;
    /** Id of the new document (for converting to task) */
    id?: string;
}

const fail = (code: ActionCode, message: string): ActionResult => ({ ok: false, code, message });

/** Repeat-task generation deps — re-exported, implemented in shared layer (`siyuan-client/taskOps`) */
export function buildGenerateDeps(i18n?: I18n, toast?: (message: string) => void): GenerateDeps {
    return sharedGenerateDeps(undefined, i18n, toast);
}

/**
 * Toggle completion state.
 *
 * Writes a `custom-quipulo-done` timestamp (documents have no checkbox), **and** when going
 * from "not done → done" with a repeat rule, also generates the next occurrence.
 */
export async function toggleTaskDone(
    id: string,
    deps: { generateDeps?: GenerateDeps } = {},
): Promise<ActionResult> {
    // Implemented in shared layer: both hosts must share one copy, or "complete generates repeat" diverges between them
    return sharedToggleTaskDone(id, deps);
}

/** Create a task document (task = document), optionally under a parent document. */
export async function createTaskDoc(
    input: NewTask,
    notebook?: string,
    parentDocId?: string | null,
): Promise<ActionResult> {
    return sharedCreateTaskDoc(input, {
        ...(notebook === undefined ? {} : { notebook }),
        ...(parentDocId === undefined ? {} : { parentDocId }),
    });
}

/**
 * Convert an **existing document** to a task in place (only set the task marker; no create/move/delete).
 *
 * Unlike `promoteBlockToTask`, which is for blocks and copies block content into a new document then deletes the original:
 * the document title menu faces a whole document, so conversion must write attributes in place with the same id.
 */
export async function markDocumentAsTask(id: string): Promise<ActionResult> {
    await setAttrsAndWait(id, { [ATTR.task]: "1" }, ATTR.task, "1");
    return { ok: true, id };
}

/** Demote a task document in place: clear only the task marker; content and other task attributes stay, so it can be re-promoted */
export async function demoteDocumentFromTask(id: string): Promise<ActionResult> {
    await setAttrsAndWait(id, { [ATTR.task]: "" }, ATTR.task, "");
    return { ok: true, id };
}

/**
 * "Convert to task (create document)".
 *
 * Order matters: **create the document first, then delete the original block** — reversed, a failed
 * document creation would lose the content.
 */
export async function promoteBlockToTask(
    blockId: string,
    i18n: I18n = zhI18n,
    notebookId?: string,
    parentDocId?: string | null,
): Promise<ActionResult> {
    const { t } = i18n;
    const notebook = await ensureTaskNotebook(notebookId, { fallbackFirst: notebookId === undefined });
    if (!notebook) {
        return fail("notebook-missing", t("actions.notebookMissing"));
    }
    const parentId = (parentDocId ?? "").trim() || null;
    if (parentId) {
        const parentInfo = await docInfoOf(parentId);
        if (!parentInfo || parentInfo.box !== notebook) {
            return fail("parent-doc-unavailable", t("error.task.parentDocUnavailable"));
        }
    }
    const kr = await getBlockKramdown(blockId);
    const { title, body } = splitTaskBlock(kr);
    if (!title) {
        return fail("block-no-title", t("actions.blockNoTitle"));
    }
    const newId = await createDocWithMd(notebook, `/${sanitizeTitle(title)}`, body);
    if (!newId) {
        return fail("create-doc-failed", t("actions.createDocFailed"));
    }
    if (parentId) {
        try {
            await callKernel<unknown>("/api/filetree/moveDocsByID", { fromIDs: [newId], toID: parentId });
        } catch {
            try {
                await removeDocByID(newId);
            } catch {
                // Best-effort cleanup; report the move failure.
            }
            return fail("parent-doc-move-failed", t("error.task.parentDocMoveFailed"));
        }
    }
    await setAttrsAndWait(newId, { [ATTR.task]: "1" }, ATTR.task, "1");
    await deleteBlock(blockId);
    return { ok: true, id: newId, toast: t("actions.promoted", { title }) };
}
