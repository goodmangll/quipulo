/**
 * Translates "what the user typed in a continuous text flow" into "the minimal set of operations on SiYuan blocks".
 *
 * ## Why this layer
 *
 * Mobile body editing must be a **continuous text flow** (memo feel: write anywhere, Enter starts the next paragraph),
 * but SiYuan bodies are **blocks**. The two shapes differ, so a diff layer is needed in between — this file.
 *
 * This layer is pure: given "SiYuan's current blocks" and "the whole text the user just wrote", it computes the fewest steps to catch up.
 * It touches no network and no React, so it can be exhaustively tested (see tests/app/bodySync.test.ts).
 *
 * ## Three hard constraints
 *
 * 1. **Keep block ids stable where possible**: edit text → `update`; only genuinely new blocks get `insert`.
 *    Replacing via delete+recreate would drop other attributes on the block (custom attributes, references).
 * 2. **Reorder with `move`**: A B C → A C B should move one block, not delete one and insert another.
 * 3. **Operation order = update first, then insert/move, then remove**: so an insert anchor never points at a block about to be deleted
 *    (otherwise the kernel can't find the anchor first).
 *
 * ## Meaning of `after: null`
 *
 * "Insert at the very front of this range" — not "append at the end". When editing the whole body the range is the whole document,
 * so null = insert at the document start (implemented by the host with prependBlock). Using null rather than mocking an id
 * allows expressing positions like "before the first paragraph".
 */

export interface BodyBlock { id: string; text: string }

/** Anchor: either an existing block in SiYuan or a newly inserted block that has no id yet */
export type BodyRef = { kind: "remote"; id: string } | { kind: "local"; key: string };

export type BodyOp
    = | { kind: "update"; id: string; text: string }
        | { kind: "insertAfter"; after: BodyRef | null; key: string; text: string }
        | { kind: "move"; id: string; after: BodyRef | null }
        | { kind: "remove"; id: string };

/** A text → array of paragraphs (empty text = no paragraphs) */
function paragraphsOf(text: string): string[] {
    return text === "" ? [] : text.split("\n");
}

/** Longest-common-subsequence pairing: returns [remoteIndex, targetIndex][] */
function lcsPairs(remote: string[], target: string[]): Array<[number, number]> {
    const n = remote.length;
    const m = target.length;
    // dp[i][j] = LCS length of remote[0..i) and target[0..j)
    const dp: number[][] = Array.from({ length: n + 1 }, () => Array.from<number>({ length: m + 1 }).fill(0));
    for (let i = 1; i <= n; i++) {
        for (let j = 1; j <= m; j++) {
            dp[i][j] = remote[i - 1] === target[j - 1]
                ? dp[i - 1][j - 1] + 1
                : Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
    }
    const pairs: Array<[number, number]> = [];
    let i = n;
    let j = m;
    while (i > 0 && j > 0) {
        if (remote[i - 1] === target[j - 1]) {
            pairs.push([i - 1, j - 1]);
            i--;
            j--;
        } else if (dp[i - 1][j] >= dp[i][j - 1]) {
            // On ties prefer "skip the SiYuan side" → earlier blocks are kept,
            // so A B C → A C B becomes move C after A (moving the later one), which is more intuitive
            i--;
        } else {
            j--;
        }
    }
    return pairs.reverse();
}

export function planBodySync(remote: BodyBlock[], text: string): BodyOp[] {
    const target = paragraphsOf(text);
    const pairs = lcsPairs(remote.map(b => b.text), target);

    const matchedRemote = new Map<number, number>(); // remoteIndex → targetIndex
    const matchedTarget = new Set<number>();
    for (const [ri, ti] of pairs) {
        matchedRemote.set(ri, ti);
        matchedTarget.add(ti);
    }

    // Unmatched sides: first classify **identical text** as "move" (A B C → A C B is this case),
    // then pair remaining "old block / new text" at the **same relative position** as "edit" —
    // without this step, changing one character becomes "delete this block, create a new one in the same place",
    // and once the block id changes, all other attributes (custom attributes, references) are lost.
    const freeRemote = remote.map((_, i) => i).filter(i => !matchedRemote.has(i));
    const freeTarget = target.map((_, j) => j).filter(j => !matchedTarget.has(j));
    const movedTo = new Map<number, number>(); // targetIndex → remoteIndex
    const movedFrom = new Set<number>();
    for (const j of freeTarget) {
        if (target[j] === "") continue; // Empty paragraphs have no identity, so they don't count as moves
        const ri = freeRemote.find(i => !movedFrom.has(i) && remote[i].text === target[j]);
        if (ri !== undefined) {
            movedTo.set(j, ri);
            movedFrom.add(ri);
        }
    }

    // Cut out "unmatched ranges" between LCS pairs; within each range pair old blocks and new text 1:1 at matching positions as "edit"
    const editedTo = new Map<number, number>(); // targetIndex → remoteIndex
    {
        const cuts = [...pairs, [remote.length, target.length] as [number, number]];
        let prevRi = 0;
        let prevTi = 0;
        for (const [ri, ti] of cuts) {
            const rRun = freeRemote.filter(i => i >= prevRi && i < ri);
            const tRun = freeTarget.filter(j => j >= prevTi && j < ti);
            for (let k = 0; k < Math.min(rRun.length, tRun.length); k++) {
                if (movedFrom.has(rRun[k]) || movedTo.has(tRun[k])) continue;
                editedTo.set(tRun[k], rRun[k]);
            }
            prevRi = ri + 1;
            prevTi = ti + 1;
        }
    }

    interface Slot { ref: BodyRef; kind: "keep" | "move" | "new"; update?: string }
    const slots: Slot[] = [];
    let keySeq = 1;
    for (let j = 0; j < target.length; j++) {
        const ri = pairs.find(([, ti]) => ti === j)?.[0];
        if (ri !== undefined) {
            const slot: Slot = { ref: { kind: "remote", id: remote[ri].id }, kind: "keep" };
            if (remote[ri].text !== target[j]) slot.update = target[j];
            slots.push(slot);
            continue;
        }
        const mv = movedTo.get(j);
        if (mv !== undefined) {
            slots.push({ ref: { kind: "remote", id: remote[mv].id }, kind: "move" });
            continue;
        }
        const ed = editedTo.get(j);
        if (ed !== undefined) {
            slots.push({
                ref: { kind: "remote", id: remote[ed].id },
                kind: "keep",
                update: target[j],
            });
            continue;
        }
        slots.push({ ref: { kind: "local", key: `k${keySeq++}` }, kind: "new" });
    }

    const ops: BodyOp[] = [];

    // 1) Update text first
    for (const slot of slots) {
        if (slot.update !== undefined && slot.ref.kind === "remote") {
            ops.push({ kind: "update", id: slot.ref.id, text: slot.update });
        }
    }

    // 2) Then insert/move left-to-right in final order (the anchor is always already in place from the previous step)
    let prev: BodyRef | null = null;
    for (const slot of slots) {
        if (slot.kind === "move" && slot.ref.kind === "remote") {
            ops.push({ kind: "move", id: slot.ref.id, after: prev });
        } else if (slot.kind === "new" && slot.ref.kind === "local") {
            ops.push({ kind: "insertAfter", after: prev, key: slot.ref.key, text: target[slots.indexOf(slot)] });
        }
        prev = slot.ref;
    }

    // 3) Remove last (this anchor is no longer referenced by anything)
    for (const i of freeRemote) {
        if (!movedFrom.has(i) && ![...editedTo.values()].includes(i)) {
            ops.push({ kind: "remove", id: remote[i].id });
        }
    }

    return ops;
}

/**
 * After the plan executes, derive the "new block structure" locally.
 *
 * ## Why not re-read the kernel
 *
 * New blocks in SiYuan SQL have a 2.5–4s index delay. Re-reading right after submit would likely return **old content**,
 * rolling back what the user just wrote — far worse than being a bit slow. So derive locally from the plan.
 *
 * ## Why derivation must be accurate
 *
 * If it's wrong, the next submit thinks "those new paragraphs don't exist yet" and **inserts them again** (duplicates).
 * So there's an invariant test: blocks derived this way + the same text must produce an empty plan.
 */
export function applyPlanToBlocks(
    blocks: BodyBlock[],
    ops: BodyOp[],
    idOfLocal: (key: string) => string,
): BodyBlock[] {
    let out = blocks.map(b => ({ ...b }));

    for (const op of ops) {
        if (op.kind === "update") {
            out = out.map(b => (b.id === op.id ? { ...b, text: op.text } : b));
            continue;
        }
        if (op.kind === "remove") {
            out = out.filter(b => b.id !== op.id);
            continue;
        }
        if (op.kind === "move") {
            const moved = out.find(b => b.id === op.id);
            if (moved === undefined) continue;
            out = out.filter(b => b.id !== op.id);
            const at = op.after === null ? 0 : indexAfter(out, op.after, idOfLocal) + 1;
            out.splice(at, 0, moved);
            continue;
        }
        // insertAfter
        const fresh: BodyBlock = { id: idOfLocal(op.key), text: op.text };
        const at = op.after === null ? 0 : indexAfter(out, op.after, idOfLocal) + 1;
        out.splice(at, 0, fresh);
    }
    return out;
}

function indexAfter(
    blocks: BodyBlock[],
    ref: BodyRef,
    idOfLocal: (key: string) => string,
): number {
    const id = ref.kind === "remote" ? ref.id : idOfLocal(ref.key);
    return blocks.findIndex(b => b.id === id);
}
