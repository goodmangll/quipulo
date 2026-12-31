/**
 * "Task" submenu items for the block icon menu.
 *
 * ⚠️ **Construction must be synchronous**: SiYuan's `click-blockicon` is a synchronous event, and `menu.addItem` must be called
 *    before the event callback returns; otherwise the menu has already rendered and later items never appear.
 *    So attributes are not read here — `readAttrs` is deferred to **click time** (see `write`).
 *
 * Deciding "what was clicked and whether it is a task" doesn't happen here either:
 * that belongs to `api/dom.blockHitFromElement()` (synchronous, pure DOM) + the caller's task id index.
 */

import type { I18n } from "@quipulo/i18n";
import type { Attrs, Patch } from "./panelActions";
import { ATTR } from "@quipulo/core/model/attrs";
import { zhI18n } from "@quipulo/i18n";
import { patchDue, patchPriority } from "./panelActions";

export interface MenuItemLike {
    icon?: string;
    label: string;
    click: () => void | Promise<void>;
}

export interface BlockMenuDeps {
    now: () => Date;
    /** Read merged attributes (called only **at click time**) */
    readAttrs: (id: string) => Promise<Record<string, string>>;
    writeAttrs: (id: string, patch: Patch) => Promise<void>;
    /**
     * **Promote a `- [ ]` block to a task document**.
     * ★ Task = document, so `- [ ]` blocks from the old model are no longer tasks;
     *   to turn a quick note into a real task, it must become a document.
     */
    promoteToTask?: (id: string) => Promise<void>;
    /** Remove the task mark: no longer a task, but all content stays */
    demoteFromTask?: (id: string) => Promise<void>;
    /** Error callback (optional) */
    onError?: (message: string) => void;
    /** Current locale; defaults to Chinese when omitted */
    i18n?: I18n;
}

const ICON = "iconQuipulo";

/**
 * What was clicked this time.
 *
 * The decision belongs to the caller (plugin), which has a synchronous task id index.
 * This only assembles items from that decision — **pure, synchronous, no attribute reads, no I/O**.
 */
export interface BlockMenuTarget {
    /** Target: task document id or plain block id */
    id: string;
    /** This id is already a task document */
    isTask: boolean;
}

export interface DocTitleMenuDeps {
    /** Mark the current document as a task in place (no new/moved document) */
    markAsTask?: (id: string) => Promise<void> | void;
    /** Remove task status from the current document in place (only clears the task mark; content and other attributes remain) */
    demoteTask?: (id: string) => Promise<void> | void;
    i18n?: I18n;
}

/**
 * Direct items for the document title icon menu.
 *
 * Separate from `buildBlockMenuItems`: the block menu's "Convert to task (create document)" promotes a plain block to a new document;
 * the title icon faces **an existing whole document**, so conversion can only write the task mark in place, never copy/delete the document.
 * Plain documents get "Convert to task"; documents already tasks get "Stop being a task" (reversible, keeps content).
 */
export function buildDocTitleMenuItems(
    target: BlockMenuTarget | null | undefined,
    deps: DocTitleMenuDeps,
): MenuItemLike[] {
    if (!target?.id) {
        return [];
    }
    const i18n = deps.i18n ?? zhI18n;
    if (target.isTask) {
        return [{
            icon: ICON,
            label: i18n.t("menu.demoteFromTask"),
            click: async () => { await deps.demoteTask?.(target.id); },
        }];
    }
    return [{
        icon: ICON,
        label: i18n.t("menu.markAsTask"),
        click: async () => { await deps.markAsTask?.(target.id); },
    }];
}

/**
 * Assemble menu items. Returns an empty array when `target` is empty (caller then skips the menu).
 * **Returns synchronously**, no attribute reads, no I/O.
 *
 * ⚠️ There are **two item sets by clicked target**, not one size fits all —
 *    the old implementation always emitted 11 items (including both "Convert to task" **and** "Stop being a task"),
 *    and offering "Convert to task" for a document that is already a task is self-contradictory.
 */
export function buildBlockMenuItems(
    target: BlockMenuTarget | null | undefined,
    deps: BlockMenuDeps,
): MenuItemLike[] {
    if (!target?.id) {
        return [];
    }
    const id = target.id;
    const i18n = deps.i18n ?? zhI18n;
    const { t } = i18n;

    // Already a task → only "edit this task" actions; not → only "make it a task"
    if (!target.isTask) {
        return [{
            icon: ICON,
            label: t("menu.promoteToTask"),
            click: run(async () => deps.promoteToTask?.(id), deps),
        }];
    }

    const write = (make: (attrs: Attrs) => Patch | null) => async (): Promise<void> => {
        try {
            let attrs: Attrs = {};
            try {
                attrs = await deps.readAttrs(id);
            } catch {
                attrs = {};
            }
            const patch = make(attrs);
            if (patch && patch[ATTR.due] === undefined && Object.keys(attrs).length === 0) {
                // Attributes unreadable and the action depends on existing shape (e.g. "Tomorrow" preserves the original time) — better not to write
                return;
            }
            if (patch) {
                await deps.writeAttrs(id, patch);
            }
        } catch (e) {
            deps.onError?.((e as Error).message || t("error.writeFailed"));
        }
    };

    return [
        { icon: ICON, label: t("row.dueToday"), click: write(a => patchDue(a, "today", deps.now())) },
        { icon: ICON, label: t("row.dueTomorrow"), click: write(a => patchDue(a, "tomorrow", deps.now())) },
        { icon: ICON, label: t("row.dueDayAfter"), click: write(a => patchDue(a, "dayAfter", deps.now())) },
        { icon: ICON, label: t("row.clearDue"), click: write(a => patchDue(a, "clear", deps.now())) },
        { icon: ICON, label: t("menu.priorityHigh"), click: write(() => patchPriority("high")) },
        { icon: ICON, label: t("menu.priorityMedium"), click: write(() => patchPriority("medium")) },
        { icon: ICON, label: t("menu.priorityLow"), click: write(() => patchPriority("low")) },
        { icon: ICON, label: t("menu.clearPriority"), click: write(() => patchPriority("none")) },
        {
            icon: ICON,
            label: t("menu.demoteFromTask"),
            click: run(async () => deps.demoteFromTask?.(id), deps),
        },
    ];
}

/**
 * Wrap error handling; menu clicks must not throw into SiYuan.
 *
 * ⚠️ The return value is that async function itself; callers use `click: run(...)` directly —
 *    writing `click: () => run(...)` only **returns** the function and never calls it,
 *    showing up as "clicking the menu does nothing" (hit on real devices and in unit tests).
 */
function run(fn: () => Promise<void> | undefined, deps: BlockMenuDeps): () => Promise<void> {
    return async () => {
        try {
            await fn();
        } catch (e) {
            deps.onError?.((e as Error).message || (deps.i18n ?? zhI18n).t("error.executionFailed"));
        }
    };
}
