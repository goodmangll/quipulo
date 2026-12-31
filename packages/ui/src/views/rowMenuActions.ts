/**
 * Click in the "⋯" menu → which host method to call — kept in a separate layer for exhaustive unit testing.
 *
 * ## Why not inline in the component
 *
 * A wrong menu rendering is visible; **a wrong host call is invisible** — on real devices it only shows as "nothing happened"
 * or "the wrong field changed", which is expensive to trace. So this "id → host method + args" mapping
 * is extracted from the component and asserted item by item with a fake host.
 *
 * ## Two easy-to-get-wrong semantics (both pinned by tests)
 *
 * 1. **Clearing a date passes `null`, not an empty string**: `setDue`'s contract is `null = clear`.
 * 2. **Inbox passes an empty string**: `setList("")` means "remove from list", and that happens to be a valid value,
 *    so "is the value empty" must not be used as "is the value valid" here.
 */

import type { Priority } from "@quipulo/core/model/priority";
import type { I18n } from "@quipulo/i18n";
import type { ViewTask } from "./model";
import type { RowMenuItem } from "./rowMenu";
import { zhI18n } from "@quipulo/i18n";
import { withDue } from "./model";

/** Host capabilities the menu needs — only the ones used; `ViewHost` is a superset */
export interface RowMenuHost {
    setPriority: (id: string, priority: Priority) => Promise<void>;
    setDue: (id: string, due: string | null) => Promise<void>;
    setList: (id: string, list: string) => Promise<void>;
    setPin: (id: string, pinned: boolean) => Promise<void>;
    setAbandon: (id: string, abandoned: boolean) => Promise<void>;
    detach: (id: string) => Promise<void>;
    openBlock: (id: string) => void;
    removeTask: (id: string) => Promise<void>;
    toast?: (message: string) => void;
}

async function dispatch(host: RowMenuHost, task: ViewTask, item: RowMenuItem, i18n: I18n): Promise<void> {
    const id = task.id;
    const value = item.value ?? "";

    // Dispatch by prefix: value shape is guaranteed by the menu model (see views/rowMenu.ts)
    if (item.id.startsWith("pri:")) {
        return host.setPriority(id, value as Priority);
    }
    if (item.id.startsWith("due:")) {
        return host.setDue(id, item.id === "due:clear" ? null : value);
    }
    if (item.id.startsWith("move:")) {
        return host.setList(id, value);
    }

    switch (item.id) {
        case "act:pin":
            // One item does two things: toggles based on current state
            return host.setPin(id, !task.pinned);
        case "act:abandon":
            return host.setAbandon(id, true);
        case "act:detach":
            return host.detach(id);
        case "act:open":
            host.openBlock(id);
            return;
        case "act:delete":
            return host.removeTask(id);
        default:
            // The menu contained an item with no implementation: say so instead of pretending it worked
            host.toast?.(i18n.t("row.menuUnknown"));
    }
}

/**
 * Execute a menu item.
 *
 * **Failures must be reported**: host attribute writes round-trip through the kernel and can throw on disconnect / invalid attributes.
 * Swallowing them looks like "menu closed, nothing changed" — the hardest kind of failure to debug.
 */
export async function applyRowMenuItem(host: RowMenuHost, task: ViewTask, item: RowMenuItem, i18n: I18n = zhI18n): Promise<void> {
    try {
        await dispatchRowMenuItem(host, task, item, i18n);
    } catch (e) {
        host.toast?.(i18n.t("error.actionPrefix", { detail: (e as Error).message || i18n.t("error.operationFailed") }));
    }
}

/** Run a menu item without swallowing write failures (for the optimistic store path, which handles rollback). */
export async function dispatchRowMenuItem(host: RowMenuHost, task: ViewTask, item: RowMenuItem, i18n: I18n = zhI18n): Promise<void> {
    return dispatch(host, task, item, i18n);
}

/**
 * Local row after a menu action, before SQL catches up.
 *
 * `null` removes the row from the view (abandon); `undefined` marks actions with no immediate row change (open).
 */
export function optimisticRowMenuAfter(task: ViewTask, item: RowMenuItem, today: string): ViewTask | null | undefined {
    const value = item.value ?? "";
    if (item.id.startsWith("pri:")) {
        return { ...task, priority: value as Priority };
    }
    if (item.id.startsWith("due:")) {
        return withDue(task, item.id === "due:clear" ? null : value, today);
    }
    if (item.id.startsWith("move:")) {
        return { ...task, list: value };
    }
    switch (item.id) {
        case "act:pin":
            return { ...task, pinned: !task.pinned };
        case "act:abandon":
            return null;
        case "act:detach": {
            const segments = task.path.split("/").filter(Boolean);
            const last = segments[segments.length - 1];
            return last ? { ...task, path: `/${last}` } : undefined;
        }
        default:
            return undefined;
    }
}
