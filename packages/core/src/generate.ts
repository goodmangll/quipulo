/**
 * Recurring task generation: turn "a just-completed task" into "one more incomplete
 * task in the list".
 *
 * Task = document -> the generated next task **is also a document**:
 *     copy the previous body (without frontmatter), place it in the same notebook,
 *     and recompute due/remind/repeat.
 *
 * Date math lives in `model/repeatTask` (pure function, tested); this module only
 * handles "who reads, who writes, what gets written".
 */

import type { CoreI18n } from "@quipulo/i18n/core";
import { createCoreI18n } from "@quipulo/i18n/core";
import { ATTR, toMeta } from "./model/attrs";
import { cleanDocBody } from "./model/body";
import { priorityAttr } from "./model/priority";
import { nextRepeatTask } from "./model/repeatTask";

export interface GenerateDeps {
    now: () => Date;
    readAttrs: (id: string) => Promise<Record<string, string>>;
    readTitle: (id: string) => Promise<string>;
    /** Export the body (including frontmatter; this module strips it) */
    exportBody: (id: string) => Promise<string>;
    /** Notebook containing the document */
    notebookOf: (id: string) => Promise<string | null>;
    /** Create a document and return the new document id */
    createDoc: (notebook: string, title: string, markdown: string) => Promise<string | null>;
    writeAttrs: (id: string, patch: Record<string, string>) => Promise<void>;
    /** Notification locale; defaults to zh_CN for the mobile App and callers omitting i18n */
    i18n?: CoreI18n;
    toast?: (message: string) => void;
    /** Reports the failure detail when generation fails (returns null and never throws) */
    onError?: (detail: string) => void;
}

const DEFAULT_I18N = createCoreI18n("zh_CN");

/**
 * Body text for a new task.
 *
 * **Do not write `# Title`**: the document title comes from the path; adding an h1
 *   in the markdown makes that h1 become the first block in the body verbatim
 *   (observed on a real device: the title is duplicated).
 * Cleanup happens **internally** so callers cannot forget it — frontmatter or a
 *   duplicate title in the body is easy-to-miss dirty data.
 */
export function composeBody(title: string, body: string): string {
    const b = cleanDocBody(body ?? "", title).trim();
    return b ? `${b}\n` : "";
}

/**
 * Generate the next recurring task. Returns the new document id, or null when nothing
 * is generated.
 *
 * **Never throws** — a failed recurring generation must not fail the "complete task" action.
 */
export async function generateNextRepeat(taskId: string, deps: GenerateDeps): Promise<string | null> {
    const i18n = deps.i18n ?? DEFAULT_I18N;
    try {
        const attrs = await deps.readAttrs(taskId);
        const meta = toMeta(attrs);
        if (!meta.repeat) {
            return null;
        }

        const next = nextRepeatTask(meta, deps.now());
        if (!next) {
            deps.toast?.(i18n.t("toast.repeatEnded"));
            return null;
        }

        const notebook = await deps.notebookOf(taskId);
        if (!notebook) {
            deps.onError?.("task notebook is unavailable");
            deps.toast?.(i18n.t("toast.repeatNotebookMissing"));
            return null;
        }

        const title = await deps.readTitle(taskId);
        const body = await deps.exportBody(taskId);
        const newId = await deps.createDoc(notebook, title, composeBody(title, body));
        if (!newId) {
            deps.onError?.("creating the next task document returned no id");
            deps.toast?.(i18n.t("toast.repeatCreateFailed"));
            return null;
        }

        const patch: Record<string, string> = {
            [ATTR.task]: "1",
            [ATTR.due]: next.due ?? "",
            [ATTR.remind]: next.remind.join(" "),
            [ATTR.repeat]: next.repeat,
        };
        if (next.start !== undefined) {
            patch[ATTR.start] = next.start;
        }
        if (meta.list) {
            patch[ATTR.list] = meta.list;
        }
        const pri = priorityAttr(meta.pri);
        if (pri) {
            patch[ATTR.pri] = pri;
        }
        if (meta.repeatFrom) {
            patch[ATTR.repeatFrom] = meta.repeatFrom;
        }
        const tags = (attrs.tags ?? "").trim();
        if (tags) {
            patch.tags = tags;
        }
        await deps.writeAttrs(newId, patch);
        return newId;
    } catch (e) {
        const detail = (e as Error)?.message ?? String(e);
        deps.onError?.(detail);
        deps.toast?.(i18n.t("toast.repeatGenerateFailed", { detail }));
        return null;
    }
}
