/**
 * **Applies the plan computed by `planBodySync` to real kernel calls**.
 *
 * ## Why a separate layer
 *
 * New paragraphs in the plan have no kernel id yet (rows the user just typed don't exist in SiYuan yet),
 * so the plan refers to them by local keys. Actually applying it must swap keys for kernel-returned ids,
 * otherwise anchors for later paragraphs point at nothing. A mistake here shows as "lost paragraphs" or "wrong order",
 * both hard to debug, so it must be testable on its own (see tests/app/bodyApply.test.ts).
 *
 * ## Anchor rules
 *
 * - `after` is a remote block → use its id directly
 * - `after` is a new local block → use the id returned by the kernel during that insert
 * - `after === null` → "the very front of this range": if a block precedes the range use it as anchor,
 *   and at the very front of the document use `insertBodyFirst` (which inserts **after** the title block)
 *
 * When the kernel returns no id, **throw** instead of silently continuing — silent continuation inserts later paragraphs in the wrong place.
 *
 * Returns "local key → kernel id", which the caller (editor) uses with `applyPlanToBlocks` to locally
 * derive the post-commit block structure, so it **does not** have to re-read the kernel immediately (SiYuan SQL has a 2.5–4s index delay,
 * and re-reading would roll back what the user just typed).
 */

import type { ViewHost } from "../views/host";
import type { BodyOp, BodyRef } from "./bodySync";

type BodyHost = Pick<
    ViewHost,
    "updateBody" | "removeBody" | "moveBody" | "insertBodyAfter" | "insertBodyFirst"
>;

export async function applyBodyPlan(
    host: BodyHost,
    taskId: string,
    chunk: { prevId: string | null },
    ops: BodyOp[],
): Promise<Map<string, string>> {
    const localIds = new Map<string, string>();

    const idOf = (ref: BodyRef): string => {
        if (ref.kind === "remote") return ref.id;
        const id = localIds.get(ref.key);
        if (!id) {
            throw new Error(`Anchor ${ref.key} has no kernel id yet — the previous insertion returned no id`);
        }
        return id;
    };

    for (const op of ops) {
        if (op.kind === "update") {
            await host.updateBody(op.id, op.text);
            continue;
        }
        if (op.kind === "remove") {
            await host.removeBody(op.id);
            continue;
        }

        const after = op.after === null ? chunk.prevId : idOf(op.after);

        if (op.kind === "move") {
            if (after === null) {
                throw new Error("Moving a block to the front requires insertBodyFirst — moveBlock cannot do it");
            }
            await host.moveBody(op.id, after);
            continue;
        }

        const newId = after === null
            ? await host.insertBodyFirst(taskId, op.text)
            : await host.insertBodyAfter(after, op.text);
        if (!newId) {
            throw new Error("Kernel returned no new block id; later paragraphs cannot be located");
        }
        localIds.set(op.key, newId);
    }
    // Return "local key → kernel id" so the caller can derive the new block structure
    return localIds;
}
