/**
 * Task tree — reconstruct hierarchy from `hpath`.
 *
 * ⚠️ **SiYuan's document tree does not use `parent_id`** (verified on real devices: document parent_ids are empty),
 *    hierarchy is expressed entirely by `hpath`:
 *      /work
 *      /work/weekly
 *      /work/weekly/september
 *    So depth and parent-child relationships are all derived from paths.
 *
 * ★ Under the "task = document" model, **subtask = subdocument**, recursively. This layer turns
 *   flat query results into an ordered list with "parent first, children right after" so views can indent them.
 */

export interface TreeInput {
    id: string;
    /** Document path, e.g. `/work/weekly` */
    path: string;
}

export interface TreeNode<T extends TreeInput = TreeInput> {
    task: T;
    /** 1 = top-level document, 2 = subdocument, 3 = grandchild… */
    depth: number;
    /** Parent path; empty string for top level */
    parentPath: string;
    /** Direct child count (only children in **this result set**; unqueried ones don't count) */
    childCount: number;
    /** Whether collapsed (determined by the caller-provided collapsed set) */
    collapsed: boolean;
}

const norm = (p: string): string => {
    const s = (p ?? "").trim();
    if (!s) return "";
    return s.startsWith("/") ? s : `/${s}`;
};

/** Path depth: `/a` → 1, `/a/b` → 2, `/a/b/c` → 3. Empty path → 0 */
export function depthOf(path: string): number {
    const p = norm(path);
    if (!p) return 0;
    return p.split("/").filter(Boolean).length;
}

/** Parent path; empty string for top-level documents */
export function parentPathOf(path: string): string {
    const p = norm(path);
    if (!p) return "";
    const idx = p.lastIndexOf("/");
    return idx <= 0 ? "" : p.slice(0, idx);
}

/**
 * Turns a flat task list into a tree, returning a list **already in display order**.
 *
 * Ordering: compare each path segment in sequence (parents always precede children); identical paths keep input order.
 * When a parent task isn't in the result set, its children **still appear** — otherwise "Today" would miss
 * the real case "parent not due today, child due today".
 *
 * @param tasks        Task list (with parent relationships); may be null, treated as empty
 * @param collapsedIds Collapsed node id set; **all descendants** of collapsed nodes are hidden
 */
export function buildTree<T extends TreeInput>(
    tasks: (T | null | undefined)[] | null | undefined,
    collapsedIds?: Set<string> | null,
): TreeNode<T>[] {
    // Upstream arrays may contain nulls (holes while assembling results); filter them out (narrow back to T with a type predicate)
    const list = (tasks ?? []).filter((t): t is T => t != null && t.id !== "");
    if (!list.length) {
        return [];
    }

    const collapsed = collapsedIds ?? new Set<string>();

    // Bucket by parent path, **keeping input order within each bucket** — input order is the SQL ordering
    // (pinned → priority → due date), which tree traversal **must not** disturb.
    //
    // This used to globally sort by path, which broke custom-quipulo-pin ordering completely:
    // on real devices the pinned task ranked 1st in SQL but wasn't first in the view.
    const byParent = new Map<string, T[]>();
    const paths = new Set(list.map(t => norm(t.path)));
    for (const t of list) {
        const pp = parentPathOf(t.path);
        const arr = byParent.get(pp);
        if (arr) {
            arr.push(t);
        } else {
            byParent.set(pp, [t]);
        }
    }

    // Direct child counts
    const childCount = new Map<string, number>();
    for (const t of list) {
        const pp = parentPathOf(t.path);
        childCount.set(pp, (childCount.get(pp) ?? 0) + 1);
    }

    const out: TreeNode<T>[] = [];
    const emit = (parent: string, ancestors: Set<string>): void => {
        for (const t of byParent.get(parent) ?? []) {
            const p = norm(t.path);
            const isCollapsed = collapsed.has(t.id);
            out.push({
                task: t,
                depth: depthOf(p),
                parentPath: parent,
                childCount: childCount.get(p) ?? 0,
                collapsed: isCollapsed,
            });
            // Collapsed → don't descend; ancestors also guards against infinite loops on malformed paths
            if (!isCollapsed && !ancestors.has(p)) {
                ancestors.add(p);
                emit(p, ancestors);
                ancestors.delete(p);
            }
        }
    };

    // Roots: parent path not in the result set (top-level documents, or parents filtered out)
    const roots = new Set<string>();
    for (const t of list) {
        const pp = parentPathOf(t.path);
        if (!paths.has(pp)) {
            roots.add(pp);
        }
    }
    // Sort roots by path (stable fallback when no ordering info is available)
    for (const r of [...roots].sort()) {
        emit(r, new Set());
    }
    return out;
}
