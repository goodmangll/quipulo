import { ATTR } from "@quipulo/core/model/attrs";

/**
 * Kernel push → "should the view reload?".
 *
 * ## Why this exists
 *
 * `subscribe` used to listen on SiYuan's `ws-main` and **reload the whole table on every message**. But `ws-main`
 * is the bus for **all** kernel pushes, not "data changed". Captured cmds while idle for 10 seconds:
 *
 *   reloadPlugin / reloadPlugin / backgroundtask / reloadPlugin ...
 *
 * So just sitting there reloaded 7 times and ran 49 SQL queries in 10 seconds.
 * A reload is 8 IPC calls (1 list + 1 notebook table + 6 counts), so idle cost was
 * pure waste, and it repeatedly wiped what the user was looking at.
 *
 * What actually means "data changed" is `cmd === "transactions"`, and it carries enough detail:
 *
 *   {"cmd":"transactions","data":[{"doOperations":[{
 *      "action":"updateAttrs",
 *      "id":"20260101000000-abcdefg","rootID":"20260101000000-abcdefg",
 *      "data":{"new":{"custom-quipulo-pri":"3",...},"old":{"custom-quipulo-pri":"2",...}}}]}]}
 *
 * So we can recognize only "task-related changes": edits to `custom-*` / `tags` attributes,
 * or creating/deleting/moving documents. **Writing body text in a task document doesn't count** — views don't show bodies.
 */

/** Task attributes that appear in views. Only changes to these require reload. Names come from `ATTR` — single source. */
const TASK_ATTRS: string[] = [...Object.values(ATTR), "tags"];

/** Actions that change the "document set": without reloading, added/disappeared tasks would be missed. */
const DOC_ACTIONS = ["create", "delete", "move", "unfold", "fold", "rename"];

function hasTaskAttr(v: unknown): boolean {
    if (v == null || typeof v !== "object") {
        return false;
    }
    const o = v as Record<string, unknown>;
    return TASK_ATTRS.some(k => k in o);
}

/** The fields we care about in one transaction op */
interface TxOp { action?: unknown; id?: unknown; rootID?: unknown; data?: unknown }

/**
 * Whether this operation **might** change what views display.
 *
 * `isTaskDataChange` and `changedTaskIds` share it — both answer the same question
 * ("does this count as task data changing"); judging separately would eventually diverge.
 */
function opRelevant(op: unknown): boolean {
    const o = op as TxOp | null;
    if (!o) {
        return false;
    }
    if (DOC_ACTIONS.includes(String(o.action ?? ""))) {
        return true;
    }
    const d = o.data as { new?: unknown; old?: unknown } | undefined;
    return hasTaskAttr(d?.new) || hasTaskAttr(d?.old);
}

/**
 * Besides `transactions`, two **precise** signals must be recognized.
 *
 * Captured kernel push distribution while idle for 20 seconds:
 *   reloadPlugin ×7 · backgroundtask ×3 · everything else 0
 * — the first two are pure noise (other plugins reloaded, background task progress),
 *   and `databaseIndexCommit` **never** fires while idle because it only fires when something is actually indexed.
 *
 * - `rename`: document renamed. Views show titles, so it must be followed.
 *   (Note: renaming in the editor does **not** emit `transactions`, so this is the only signal)
 * - `databaseIndexCommit`: index just committed — exactly when "SQL caught up with writes".
 *   It's also the only fallback signal for "something changed externally without transactions".
 */
const REFRESH_CMDS = ["rename", "databaseIndexCommit"];

/**
 * Whether this kernel push **might** change what views display.
 *
 * Better to reload once too many than miss one — a miss means "changed but UI frozen", far worse than extra reloads.
 * So document-level actions always count; only things clearly "unrelated to tasks" are ignored.
 */
export function isTaskDataChange(payload: unknown): boolean {
    const p = payload as { cmd?: unknown; data?: unknown } | null | undefined;
    if (!p) {
        return false;
    }
    if (REFRESH_CMDS.includes(String(p.cmd))) {
        return true;
    }
    if (p.cmd !== "transactions") {
        return false;
    }
    const txs = Array.isArray(p.data) ? p.data : [];
    for (const tx of txs) {
        const ops = (tx as { doOperations?: unknown })?.doOperations;
        if (!Array.isArray(ops)) {
            // Unrecognized structure — reload conservatively
            return true;
        }
        for (const op of ops) {
            if (opRelevant(op)) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Extracts **which tasks changed** from the same payload.
 *
 * ## Why "something changed" isn't enough
 *
 * The unified task edit dialog and the row menu touch the same attributes. If subscribers don't know **which** task changed,
 * both paths are bad:
 *
 * - Waiting until cursor movement to re-read — click "High" in the menu and the editor still shows the old value, so the user sees
 *   "two UIs contradicting each other" (exactly where overlap becomes conflict).
 * - Reloading on any change — the edit dialog has draft inputs (its `key` follows attributes,
 *   so a reload remounts it) and title drafts: editing another task wipes what the user is typing.
 *
 * Three return values:
 *
 * | Return | Meaning | Caller should |
 * |---|---|---|
 * | `null` | Changed, but **unclear which task** | Conservatively treat as relevant (better extra reload than a miss) |
 * | `[]` | No task-related changes | No refresh needed |
 * | `[id]` | Exactly these tasks (deduplicated, in order of appearance) | Refresh only if it's this task (or its subtask) |
 */
export function changedTaskIds(payload: unknown): string[] | null {
    const p = payload as { cmd?: unknown; data?: unknown } | null | undefined;
    if (!p || typeof p !== "object") {
        return [];
    }
    const cmd = String(p.cmd ?? "");
    if (cmd === "rename") {
        // Rename: edit dialog title, must keep up
        const id = (p.data as { id?: unknown } | undefined)?.id;
        return typeof id === "string" && id !== "" ? [id] : null;
    }
    if (cmd === "databaseIndexCommit") {
        // Fallback signal for "SQL caught up with writes"; use rootIDs if present, otherwise unclear
        const roots = (p.data as { rootIDs?: unknown } | undefined)?.rootIDs;
        return Array.isArray(roots) && roots.length > 0 ? roots.map(String) : null;
    }
    if (cmd !== "transactions") {
        return [];
    }
    const txs = Array.isArray(p.data) ? p.data : [];
    const ids: string[] = [];
    for (const tx of txs) {
        const ops = (tx as { doOperations?: unknown })?.doOperations;
        if (!Array.isArray(ops)) {
            // Unrecognized structure — unclear, let the caller handle conservatively
            return null;
        }
        for (const op of ops) {
            if (!opRelevant(op)) {
                continue;
            }
            const o = op as TxOp;
            // `id` first, `rootID` second: when setting attributes on a block inside a document, `rootID` is
            // the task shown in views (task = document)
            for (const id of [o.id, o.rootID]) {
                if (typeof id === "string" && id !== "" && !ids.includes(id)) {
                    ids.push(id);
                }
            }
        }
    }
    return ids;
}

/**
 * A batch of pushes may land in the same debounce window (one kernel action often emits several).
 * Callers merge them per window, so ids must be unioned — if any batch is **unclear which task**,
 * the whole batch is treated as unclear (better an extra reload than missing our own task).
 */
export function mergeChangedIds(a: string[] | null, b: string[] | null): string[] | null {
    if (a === null || b === null) {
        return null;
    }
    const out = [...a];
    for (const id of b) {
        if (!out.includes(id)) {
            out.push(id);
        }
    }
    return out;
}
