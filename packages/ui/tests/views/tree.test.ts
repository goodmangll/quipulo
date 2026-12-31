import type { TreeInput } from "../../src/views/tree";
import { describe, expect, it } from "vitest";
import { buildTree, depthOf, parentPathOf } from "../../src/views/tree";

const t = (id: string, path: string, extra: Partial<TreeInput> = {}): TreeInput =>
    ({ id, path, ...extra });

describe("derive hierarchy from hpath (SiYuan doc tree uses hpath, not parent_id — measured)", () => {
    it("top-level doc depth 1", () => {
        expect(depthOf("/Work")).toBe(1);
    });
    it("child depth 2, grandchild depth 3", () => {
        expect(depthOf("/Work/Weekly")).toBe(2);
        expect(depthOf("/Work/Weekly/September")).toBe(3);
    });
    it("parent path", () => {
        expect(parentPathOf("/Work/Weekly/September")).toBe("/Work/Weekly");
        expect(parentPathOf("/Work")).toBe("");
    });
    it("malformed input does not throw", () => {
        expect(depthOf("")).toBe(0);
        expect(parentPathOf("")).toBe("");
    });
});

describe("rebuild tree (parent first, children immediately after, with depth)", () => {
    it("child follows parent and depth is marked", () => {
        const tree = buildTree([
            t("B", "/Work"), t("C", "/Work/Weekly"), t("D", "/Life"),
        ]);
        expect(tree.map(n => [n.task.id, n.depth])).toEqual([["B", 1], ["C", 2], ["D", 1]]);
    });
    it("three-level recursion stays ordered", () => {
        const tree = buildTree([
            t("A", "/a"), t("B", "/a/b"), t("C", "/a/b/c"), t("D", "/d"),
        ]);
        expect(tree.map(n => n.task.id)).toEqual(["A", "B", "C", "D"]);
    });
    it("**children still appear when parent task is not in list** (otherwise Today misses subtasks)", () => {
        const tree = buildTree([t("C", "/Work/Weekly")]);
        expect(tree.map(n => n.task.id)).toEqual(["C"]);
        expect(tree[0].depth).toBe(2);
    });
    it("same level keeps **input order**, not re-sorted by path", () => {
        // input order is SQL sort order (pin → priority → due date)
        const tree = buildTree([t("D", "/z"), t("A", "/a"), t("B", "/a/b")]);
        expect(tree.map(n => n.task.id)).toEqual(["D", "A", "B"]);
    });
    it("**pin/priority order must not be clobbered by tree** (seen on device: SQL ranked 1st, view didn't show 1st)", () => {
        // input order = [pinned, high priority, low priority], all top-level
        const tree = buildTree([t("PIN", "/pinned"), t("HIGH", "/high"), t("LOW", "/low")]);
        expect(tree.map(n => n.task.id)).toEqual(["PIN", "HIGH", "LOW"]);
    });
    it("same-level order preserved while subtree stays right after parent", () => {
        const tree = buildTree([
            t("B", "/a/b"), t("A", "/a"), t("C", "/a/c"), t("D", "/d"),
        ]);
        // order inside bucket: root level [A, D] (did A come first? No — B came first but B isn't root)
        // A is root, D is root; A's subtree B, C follows A immediately
        expect(tree.map(n => n.task.id)).toEqual(["A", "B", "C", "D"]);
    });
    it("empty input → empty array", () => {
        expect(buildTree([])).toEqual([]);
    });
});

describe("subtask count and collapse", () => {
    it("computes direct child count per node", () => {
        const tree = buildTree([t("A", "/a"), t("B", "/a/b"), t("C", "/a/c"), t("D", "/a/b/d")]);
        const byId = Object.fromEntries(tree.map(n => [n.task.id, n.childCount]));
        expect(byId.A).toBe(2);
        expect(byId.B).toBe(1);
        expect(byId.C).toBe(0);
        expect(byId.D).toBe(0);
    });
    it("collapsing a node hides **all descendants** (not just direct children)", () => {
        const all = [t("A", "/a"), t("B", "/a/b"), t("C", "/a/b/c"), t("D", "/a/d")];
        expect(buildTree(all).map(n => n.task.id)).toEqual(["A", "B", "C", "D"]);
        // collapse A → B, C, D all in A's subtree, hidden together
        expect(buildTree(all, new Set(["A"])).map(n => n.task.id)).toEqual(["A"]);
        // collapse B → hides only C, A and D remain
        expect(buildTree(all, new Set(["B"])).map(n => n.task.id)).toEqual(["A", "B", "D"]);
    });
    it("collapsing a deep node leaves same-level siblings unaffected", () => {
        const all = [t("A", "/a"), t("B", "/a/b"), t("C", "/a/b/c"), t("D", "/a/d")];
        expect(buildTree(all, new Set(["C"])).map(n => n.task.id)).toEqual(["A", "B", "C", "D"]);
    });
    it("collapsed default is expanded", () => {
        const tree = buildTree([t("A", "/a"), t("B", "/a/b")]);
        expect(tree.every(n => n.collapsed === false)).toBe(true);
    });
});

describe("top-level only / show all", () => {
    it("top-level only: those whose parent path isn't among tasks", () => {
        const tree = buildTree([t("A", "/a"), t("B", "/a/b"), t("D", "/d")]);
        expect(tree.filter(n => n.depth === 1).map(n => n.task.id)).toEqual(["A", "D"]);
    });
    it("child's parent path can be computed (used to detect whether it's a subtask)", () => {
        const tree = buildTree([t("B", "/a/b")]);
        expect(tree[0].parentPath).toBe("/a");
    });
});
