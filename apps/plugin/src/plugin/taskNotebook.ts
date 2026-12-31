/**
 * Resolution rules for the default destination of new tasks.
 *
 * If `taskNotebookId` was explicitly saved, use the saved id (renames won't break it);
 * if not saved, only auto-bind once when a notebook with the default task notebook name exists and write it back to settings;
 * otherwise return null so the caller can prompt the user to choose in settings instead of silently
 * falling into an arbitrary notebook.
 *
 * When `taskParentDocId` is set, new tasks are created under that document. The parent must
 * still exist in an open notebook; a saved notebook id must match the parent's notebook.
 * Invalid saved state returns an explicit error instead of silently falling back to root.
 */

import type { NewTask } from "@quipulo/core/model/newTask";
import type { QuipuloSettings } from "../settings";
import { TASK_NOTEBOOK } from "@quipulo/siyuan-client/api/views";

export interface ResolveNotebookDeps {
    openNotebooks: () => Promise<{ id: string; name: string }[]>;
    save: (s: QuipuloSettings) => Promise<void>;
    /** Read the document's notebook when a default parent document is configured. */
    docInfo?: (id: string) => Promise<{ box?: string } | null>;
}

export interface ResolveNotebookResult {
    notebookId: string | null;
    settings: QuipuloSettings;
}

export type DefaultTaskLocationError = "parent-doc-unavailable" | "parent-notebook-mismatch";

export interface ResolveLocationResult {
    notebookId: string | null;
    parentDocId: string | null;
    settings: QuipuloSettings;
    error?: DefaultTaskLocationError;
}

export async function resolveDefaultTaskNotebook(
    settings: QuipuloSettings,
    deps: ResolveNotebookDeps,
): Promise<ResolveNotebookResult> {
    const saved = (settings.taskNotebookId ?? "").trim();
    if (saved) {
        return { notebookId: saved, settings };
    }
    const notebooks = await deps.openNotebooks();
    const named = notebooks.find(n => n.name === TASK_NOTEBOOK);
    if (!named) {
        return { notebookId: null, settings };
    }
    const next: QuipuloSettings = { ...settings, taskNotebookId: named.id };
    try {
        await deps.save(next);
    } catch {
        // Persisting the binding must not block this creation; retry binding next time
    }
    return { notebookId: named.id, settings: next };
}

/**
 * Resolve the default destination for new tasks.
 *
 * Rules:
 * - An explicit `taskParentDocId` wins: the parent document must still exist in an open
 *   notebook; if a notebook id is also saved, it must match the parent's notebook.
 * - Without a parent document, preserve the existing default-notebook resolution.
 */
export async function resolveDefaultTaskLocation(
    settings: QuipuloSettings,
    deps: ResolveNotebookDeps,
): Promise<ResolveLocationResult> {
    const savedParent = (settings.taskParentDocId ?? "").trim();
    if (savedParent) {
        const savedNotebook = (settings.taskNotebookId ?? "").trim();
        let docInfo: { box?: string } | null = null;
        try {
            docInfo = await (deps.docInfo?.(savedParent) ?? Promise.resolve(null));
        } catch {
            docInfo = null;
        }
        const box = (docInfo?.box ?? "").trim();
        if (!box) {
            return { notebookId: savedNotebook || null, parentDocId: savedParent, settings, error: "parent-doc-unavailable" };
        }
        const notebooks = await deps.openNotebooks();
        if (!notebooks.some(n => n.id === box)) {
            return { notebookId: savedNotebook || null, parentDocId: savedParent, settings, error: "parent-doc-unavailable" };
        }
        if (savedNotebook && savedNotebook !== box) {
            return { notebookId: savedNotebook, parentDocId: savedParent, settings, error: "parent-notebook-mismatch" };
        }
        let next = settings;
        if (!savedNotebook) {
            next = { ...settings, taskNotebookId: box };
            try {
                await deps.save(next);
            } catch {
                // Saving the derived notebook binding must not block creation.
            }
        }
        return { notebookId: box, parentDocId: savedParent, settings: next };
    }
    const notebook = await resolveDefaultTaskNotebook(settings, deps);
    return { notebookId: notebook.notebookId, parentDocId: null, settings: notebook.settings };
}

/**
 * Resolve the destination for one new task.
 *
 * No per-task override (neither notebook nor parentDocId supplied) follows the saved default
 * location and preserves its explicit errors. Supplying either field opts into a per-task
 * target: a notebook override defaults to that notebook's root unless parentDocId is given;
 * a parent-only override resolves the default notebook first.
 */
export async function resolveTaskCreationLocation(
    settings: QuipuloSettings,
    input: Pick<NewTask, "notebook" | "parentDocId">,
    deps: ResolveNotebookDeps,
): Promise<ResolveLocationResult> {
    const explicitNotebook = (input.notebook ?? "").trim();
    const parentSpecified = input.parentDocId !== undefined;
    if (!explicitNotebook && !parentSpecified) {
        return resolveDefaultTaskLocation(settings, deps);
    }
    let next = settings;
    let notebookId: string | null = explicitNotebook || null;
    if (!notebookId) {
        const notebook = await resolveDefaultTaskNotebook(settings, deps);
        notebookId = notebook.notebookId;
        next = notebook.settings;
    }
    const parentDocId = (input.parentDocId ?? "").trim() || null;
    return { notebookId, parentDocId, settings: next };
}
