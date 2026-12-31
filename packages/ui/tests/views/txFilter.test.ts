import { ATTR } from "@quipulo/core/model/attrs";
import { describe, expect, it } from "vitest";
import { changedTaskIds, isTaskDataChange, mergeChangedIds } from "../../src/views/txFilter";

const TX = (ops: unknown[]) => ({ cmd: "transactions", data: [{ doOperations: ops }] });
const upd = (nw: Record<string, string>, old: Record<string, string> = {}) =>
    ({ action: "updateAttrs", id: "doc1", data: { new: nw, old } });

describe("kernel push filter: reload only when task data actually changed", () => {
    it("plugin reload notice → no reload (this is the idle burn)", () => {
        expect(isTaskDataChange({ cmd: "reloadPlugin", data: { reloadPlugins: [] } })).toBe(false);
    });

    it("background task progress → no reload", () => {
        expect(isTaskDataChange({ cmd: "backgroundtask", data: { tasks: [] } })).toBe(false);
    });

    it("sync status → no reload", () => {
        expect(isTaskDataChange({ cmd: "syncEnd", data: {} })).toBe(false);
    });

    it("empty/malformed payload → no reload (don't throw either)", () => {
        expect(isTaskDataChange(null)).toBe(false);
        expect(isTaskDataChange(undefined)).toBe(false);
        expect(isTaskDataChange({})).toBe(false);
        expect(isTaskDataChange({ cmd: "transactions" })).toBe(false);
    });

    it("changed custom-quipulo-pri → reload", () => {
        expect(isTaskDataChange(TX([upd({ [ATTR.pri]: "3" }, { [ATTR.pri]: "2" })]))).toBe(true);
    });

    it("changed custom-quipulo-done → reload (tick complete)", () => {
        expect(isTaskDataChange(TX([upd({ [ATTR.done]: "202609270000" }, {})]))).toBe(true);
    });

    it("changed tags → reload", () => {
        expect(isTaskDataChange(TX([upd({ tags: "a,b" })]))).toBe(true);
    });

    it("writing body only in task doc → no reload (view doesn't show body)", () => {
        expect(isTaskDataChange(TX([{ action: "update", id: "p1", data: {} }]))).toBe(false);
    });

    it("new doc → reload (maybe new task)", () => {
        expect(isTaskDataChange(TX([{ action: "create", id: "doc2", data: {} }]))).toBe(true);
    });

    it("delete / move doc → reload (task disappears or changes list)", () => {
        expect(isTaskDataChange(TX([{ action: "delete", id: "doc2" }]))).toBe(true);
        expect(isTaskDataChange(TX([{ action: "move", id: "doc2" }]))).toBe(true);
    });

    it("batch with any relevant op reloads", () => {
        expect(isTaskDataChange(TX([
            { action: "update", id: "p1", data: {} },
            upd({ [ATTR.due]: "20260930" }),
        ]))).toBe(true);
    });

    it("unknown structure (no doOperations) → reload conservatively", () => {
        expect(isTaskDataChange({ cmd: "transactions", data: [{ other: 1 }] })).toBe(true);
    });
});

describe("two precise signals besides transactions", () => {
    it("doc rename → reload: title shown in view must follow", () => {
        expect(isTaskDataChange({ cmd: "rename", data: { id: "doc1", path: "/x.sy" } })).toBe(true);
    });

    it("index commit (databaseIndexCommit) → reload: exactly when SQL catches up with writes", () => {
        expect(isTaskDataChange({ cmd: "databaseIndexCommit", data: { rootIDs: ["doc1"] } })).toBe(true);
    });

    it("ignore all other commands (the idle burn)", () => {
        expect(isTaskDataChange({ cmd: "reloadPlugin", data: {} })).toBe(false);
        expect(isTaskDataChange({ cmd: "backgroundtask", data: { tasks: [] } })).toBe(false);
        expect(isTaskDataChange({ cmd: "syncEnd", data: {} })).toBe(false);
        expect(isTaskDataChange({ cmd: "historyCommit", data: {} })).toBe(false);
    });
});

/**
 * 'changed' is not enough — panel needs '**which one** changed'.
 *
 * Panel and row menu edit same attrs: click High in menu, if panel doesn't know which task changed,
 * it either waits until cursor moves (two UIs disagree — user sees 'conflict'),
 * or reloads on every change (wiping user's in-progress title draft / quick-add box).
 * Neither works, so extract ids.
 *
 * Return has three meanings:
 *   `null`  changed but **can't tell which** → caller treats conservatively as relevant
 *   `[]`    no task-related change → no refresh needed
 *   `[id]`  exactly these tasks
 */
describe("extract which tasks changed from the same payload", () => {
    it("task attr changed → that task", () => {
        expect(changedTaskIds(TX([upd({ [ATTR.pri]: "3" })]))).toEqual(["doc1"]);
    });

    it("block inside a doc (with rootID) → attributed to its doc", () => {
        expect(changedTaskIds(TX([
            { action: "updateAttrs", id: "block1", rootID: "doc1", data: { new: { [ATTR.due]: "20260930" } } },
        ]))).toEqual(["block1", "doc1"]);
    });

    it("body only → empty (panel needn't move)", () => {
        expect(changedTaskIds(TX([{ action: "update", id: "p1", data: {} }]))).toEqual([]);
    });

    it("batch mixing body and new task → keep only relevant, deduped", () => {
        expect(changedTaskIds(TX([
            { action: "update", id: "p1", data: {} },
            upd({ [ATTR.due]: "20260930" }),
            upd({ [ATTR.pri]: "3" }),
        ]))).toEqual(["doc1"]);
        expect(changedTaskIds(TX([
            upd({ [ATTR.due]: "20260930" }),
            { action: "create", id: "doc2", data: {} },
        ]))).toEqual(["doc1", "doc2"]);
    });

    it("new / delete / move doc → that task (panel may point at it)", () => {
        expect(changedTaskIds(TX([{ action: "delete", id: "doc2" }]))).toEqual(["doc2"]);
        expect(changedTaskIds(TX([{ action: "move", id: "doc2" }]))).toEqual(["doc2"]);
    });

    it("rename → that task (panel top shows title)", () => {
        expect(changedTaskIds({ cmd: "rename", data: { id: "doc1", path: "/x.sy" } })).toEqual(["doc1"]);
    });

    it("index commit with rootIDs → use them; without → null (can't tell, conservative)", () => {
        expect(changedTaskIds({ cmd: "databaseIndexCommit", data: { rootIDs: ["doc1", "doc2"] } }))
            .toEqual(["doc1", "doc2"]);
        expect(changedTaskIds({ cmd: "databaseIndexCommit", data: {} })).toBeNull();
    });

    it("unknown structure / malformed payload → null or empty, never throws", () => {
        expect(changedTaskIds({ cmd: "transactions", data: [{ other: 1 }] })).toBeNull();
        expect(changedTaskIds({ cmd: "transactions", data: [{ doOperations: [{ action: "updateAttrs" }] }] }))
            .toEqual([]);
        expect(changedTaskIds(null)).toEqual([]);
        expect(changedTaskIds({ cmd: "reloadPlugin" })).toEqual([]);
    });
});

describe("merge multiple change batches within debounce window", () => {
    it("union deduped, preserving appearance order", () => {
        expect(mergeChangedIds(["a"], ["b", "a"])).toEqual(["a", "b"]);
        expect(mergeChangedIds([], ["b"])).toEqual(["b"]);
    });

    it("if any batch is unclear (null) → whole batch unclear (rather over-refresh than miss)", () => {
        expect(mergeChangedIds(["a"], null)).toBeNull();
        expect(mergeChangedIds(null, ["a"])).toBeNull();
    });
});
