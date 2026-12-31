/**
 * **Content model** for the task row "⋯" menu — pure functions, no DOM.
 *
 * ★ Fields (priority / date) were removed from the menu and moved to the task edit dialog; the menu keeps only **actions**.
 * Putting the four priority levels in the menu too made the UI feel like "settings everywhere" (user's words).
 *
 * ## Why this layer
 *
 * "What appears, what is checked, what value gets written on click" are all **functions of the task's current state**:
 * no due date means no "Clear date", top-level tasks have no "Detach parent task", changing the day should preserve the existing time…
 * Embedded in JSX, these judgments could only be verified by clicking through on a real device. Once extracted,
 * the component only renders items and passes each value to the matching host method.
 *
 * Values live here too (`value`): date items are `yyyyMMdd[HHmm]`, list items are the list name (empty string = Inbox),
 * priority items are the level — so "what clicking does" is covered by unit tests, not just "what was drawn".
 */

import type { I18n } from "@quipulo/i18n";
import type { ViewTask } from "./model";
import { zhI18n } from "@quipulo/i18n";
import { inboxLabel } from "./model";

export interface RowMenuItem {
    /** Stable id: used by tests and `data-quipulo` hooks */
    id: string;
    label: string;
    /**
     * The value this item **writes directly**. Priority item = level; date item = `yyyyMMdd[HHmm]` (empty string = clear);
     * list item = list name (empty string = Inbox).
     */
    value?: string;
    /** Current value (rendered as checked) */
    checked?: boolean;
    /** Dangerous action — use danger color, and must require more deliberate confirmation than other items */
    danger?: boolean;
    /** Submenu (used by "Move to list") */
    submenu?: RowMenuItem[];
}

export interface RowMenuGroup {
    /** `pri` priority · `due` date · `act` action — the component draws separators between groups */
    id: "pri" | "due" | "act";
    items: RowMenuItem[];
}

/** Number of segments in `hpath`: `/weekly` = 1 (top-level), `/work/weekly` = 2 (has a parent task) */
function depthOf(path: string): number {
    return path.split("/").filter(Boolean).length;
}

/** Candidates for "Move to list": Inbox first, others deduplicated by name */
function moveItems(task: ViewTask, lists: string[], i18n: I18n): RowMenuItem[] {
    const names = [...new Set(lists.map(n => n.trim()).filter(Boolean))];
    return [
        { id: "move:", label: inboxLabel(i18n), value: "", checked: task.list === "" },
        ...names.map(n => ({ id: `move:${n}`, label: n, value: n, checked: n === task.list })),
    ];
}

export function buildRowMenu({ task, lists, i18n = zhI18n }: {
    task: ViewTask;
    /** Existing list names (from `host.lists()`) */
    lists: string[];
    i18n?: I18n;
}): RowMenuGroup[] {
    const act: RowMenuItem[] = [
        { id: "act:pin", label: task.pinned ? i18n.t("row.unpin") : i18n.t("row.pin") },
        { id: "act:abandon", label: i18n.t("row.abandon") },
        { id: "act:move", label: i18n.t("row.moveToList"), submenu: moveItems(task, lists, i18n) },
    ];
    if (depthOf(task.path) > 1) {
        // Top-level tasks have no parent to detach — showing it would just be a click that does nothing
        act.push({ id: "act:detach", label: i18n.t("row.detach") });
    }
    act.push({ id: "act:open", label: i18n.t("row.open") });
    act.push({ id: "act:delete", label: i18n.t("row.delete"), danger: true });

    return [{ id: "act", items: act }];
}
