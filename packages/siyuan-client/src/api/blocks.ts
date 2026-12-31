/**
 * Kernel API layer.
 *
 * **Does not import "siyuan" directly** — injecting a transport lets this layer run
 * outside SiYuan:
 *   - Unit tests: inject a fake transport to verify "which APIs are called, with right args"
 *   - Integration: inject an HTTP real transport and run against a real kernel
 *   - Production: plugin.ts injects SiYuan's fetchPost
 */

import type { BodyBlock } from "@quipulo/core/model/body";
import { ATTR } from "@quipulo/core/model/attrs";
import { bodyBlocks } from "@quipulo/core/model/body";

export interface KernelResponse {
    code: number;
    msg?: string;
    data?: unknown;
}

export type Transport = (url: string, data?: Record<string, unknown>) => Promise<KernelResponse | undefined>;

/** Calling without a transport throws — avoids silent failure outside SiYuan */
let transport: Transport = () => {
    throw new Error("quipulo: transport not injected");
};

export function setTransport(t: Transport): void {
    transport = t;
}

/**
 * Unified kernel call (goes through the injected transport). Validates code and throws —
 * **failures are never swallowed silently**.
 * Exported because endpoints like "list notebooks" do not belong to blocks but should use
 * the same error handling.
 */
export async function callKernel<T>(url: string, data?: Record<string, unknown>): Promise<T> {
    return call<T>(url, data);
}

async function call<T>(url: string, data?: Record<string, unknown>): Promise<T> {
    const res = await transport(url, data);
    if (!res || typeof res.code !== "number") {
        throw new Error(`quipulo: ${url} returned an invalid response`);
    }
    if (res.code !== 0) {
        throw new Error(`quipulo: ${url} failed code=${res.code} ${res.msg ?? ""}`);
    }
    return res.data as T;
}

/**
 * Raw call **without envelope validation**.
 *
 * For endpoints like `/api/file/getFile` that **return raw file content, not a
 * `{code,msg,data}` envelope**. Going through `callKernel` throws for missing `code` —
 * hit on a real device: settings and subscription files could not be read back, masked by
 * "fall back to default on read failure" as "saved but gone next time".
 */
export async function rawCall(url: string, data?: Record<string, unknown>): Promise<unknown> {
    return transport(url, data);
}

// ── Attributes ───────────────────────────────────────────────────────────────

/** Read all attributes of a block (including custom-*) */
export async function getBlockAttrs(id: string): Promise<Record<string, string>> {
    const d = await call<Record<string, string>>("/api/attr/getBlockAttrs", { id });
    return d ?? {};
}

/** Write attributes. Empty string value deletes the attribute (SiYuan semantics). */
export async function setBlockAttrs(id: string, attrs: Record<string, string>): Promise<void> {
    await call<null>("/api/attr/setBlockAttrs", { id, attrs });
}

// ── kramdown ─────────────────────────────────────────────────────────────────

export async function getBlockKramdown(id: string): Promise<string> {
    const d = await call<{ kramdown: string }>("/api/block/getBlockKramdown", { id });
    return d?.kramdown ?? "";
}

export async function updateBlockMarkdown(id: string, markdown: string): Promise<void> {
    await call<unknown>("/api/block/updateBlock", { id, dataType: "markdown", data: markdown });
}

// ── Block hierarchy (for task resolution and subtask detection) ──────────────

export interface BlockRow {
    id: string;
    type: string;
    parent_id: string;
    root_id: string;
}

const SQL = "/api/query/sql";

/** Run SQL directly. Exported because the view layer uses it for bulk reads. */
export async function runSql<T = Record<string, unknown>>(stmt: string): Promise<T[]> {
    return (await call<T[]>(SQL, { stmt })) ?? [];
}

async function sql<T = BlockRow>(stmt: string): Promise<T[]> {
    return (await call<T[]>(SQL, { stmt })) ?? [];
}

/** First inner paragraph block id; null when absent. For a task document this is the auto-created title paragraph, which the body reader excludes */
export async function firstInnerParagraph(taskBlockId: string): Promise<string | null> {
    const rows = await sql(
        `select id from blocks where parent_id='${taskBlockId}' and type='p' order by sort*1 limit 1`,
    );
    return rows.length ? rows[0].id : null;
}

/** Read all task attributes from the task document. */
export async function getTaskAttrs(taskBlockId: string): Promise<Record<string, string>> {
    return getBlockAttrs(taskBlockId);
}

// ── Documents ────────────────────────────────────────────────────────────────

export async function createDocWithMd(notebook: string, path: string, markdown: string): Promise<string | null> {
    return call<string | null>("/api/filetree/createDocWithMd", { notebook, path, markdown });
}

export async function removeDocByID(id: string): Promise<void> {
    await call<null>("/api/filetree/removeDocByID", { id });
}

/**
 * Normalize: turn "the block the cursor is in" into "the task document it belongs to".
 *
 * Task = document. So the semantics here: **walk up to the owning document, then check
 *   whether that document is a task** (carries `custom-quipulo-task="1"`). Not a task
 *   document -> return null.
 *
 * Why walk up: the cursor almost never sits on the document block itself, but on a
 * paragraph/heading inside it. If only the starting block were recognized, a task action
 * triggered while writing body text in a task document would do nothing.
 *
 * `maxUp` is a defensive upper bound; the document tree never exceeds it, and abnormal data
 * will not cause an infinite loop.
 */
export async function resolveTaskBlock(id: string, maxUp = 16): Promise<string | null> {
    interface Row { id: string; type: string; parent_id: string }
    let rows = await sql<Row>(`select id, type, parent_id from blocks where id='${id}' limit 1`);
    if (!rows.length) {
        return null;
    }
    let cur = rows[0];

    for (let i = 0; i < maxUp; i++) {
        if (cur.type === "d") {
            // Found the owning document — is it a task?
            return (await isTaskDoc(cur.id)) ? cur.id : null;
        }
        if (!cur.parent_id) {
            return null;
        }
        rows = await sql<Row>(`select id, type, parent_id from blocks where id='${cur.parent_id}' limit 1`);
        if (!rows.length) {
            return null;
        }
        cur = rows[0];
    }
    return null;
}

/** Whether this document is a "task document" (carries custom-quipulo-task="1") */
export async function isTaskDoc(id: string): Promise<boolean> {
    const rows = await sql(
        `select id from attributes where block_id='${id}' and name='${ATTR.task}' and value='1' limit 1`,
    );
    return rows.length > 0;
}

export async function appendBlock(parentID: string, markdown: string): Promise<void> {
    await call<unknown>("/api/block/appendBlock", { parentID, dataType: "markdown", data: markdown });
}

/**
 * Insert a new block **after** a block and return its id (null when unavailable).
 * Used by "recurring task generation": place the next `- [ ]` right after the just-completed one.
 */
export async function insertBlockAfter(previousID: string, markdown: string): Promise<string | null> {
    const d = await call<unknown>("/api/block/insertBlock", {
        previousID, dataType: "markdown", data: markdown,
    });
    // SiYuan's return shape is unstable: may be an id string directly or an operation array
    if (typeof d === "string" && d) {
        return d;
    }
    const arr = Array.isArray(d) ? d : [];
    for (const op of arr) {
        const id = (op as { id?: string; doOperations?: { id?: string }[] })?.id
            ?? (op as { doOperations?: { id?: string }[] })?.doOperations?.[0]?.id;
        if (id) {
            return id;
        }
    }
    return null;
}

/**
 * Move a block **after** `previousID`; an empty `previousID` means **move to front**.
 *
 * Verified (real kernel): `/api/block/moveBlock` exists (probing with invalid args returns
 * `Field [id] is required`, not 404). So "move up/down" can be a **real reorder**, without
 * the fake approach of "rewrite two blocks" that loses block ids.
 */
export async function moveBlock(id: string, previousID: string): Promise<void> {
    await call<unknown>("/api/block/moveBlock", { id, previousID });
}

/** Delete a block (goes to SiYuan trash, recoverable) */
export async function deleteBlock(id: string): Promise<void> {
    await call<unknown>("/api/block/deleteBlock", { id });
}

/**
 * Append a block and return **the new block's id** (null when unavailable).
 *
 * Note: when appending a list item via markdown, the returned id is the outer **list
 * container** (`l/t`).
 */
export async function appendBlockReturningId(parentID: string, markdown: string): Promise<string | null> {
    const d = await call<unknown>("/api/block/appendBlock", { parentID, dataType: "markdown", data: markdown });
    const arr = Array.isArray(d) ? d : [];
    for (const op of arr) {
        const id = (op as { id?: string })?.id;
        if (id) {
            return id;
        }
    }
    return null;
}

/** Task body blocks (whole document tree, excluding the title paragraph; subtasks are child documents and never appear here) */
export async function getTaskBody(taskBlockId: string): Promise<BodyBlock[]> {
    const titleId = await firstInnerParagraph(taskBlockId);
    /**
     * Read the **whole tree**, not only direct children (`parent_id=task`).
     *
     * Kernel behavior: as soon as a task
     * document has a heading, blocks appended later hang **under that heading** (a table
     * was observed landing in `h3`). Reading only direct children treats that content as
     * nonexistent.
     *
     * `root_id=task document` also guarantees **subtasks are not mixed in** — subtasks are
     * child documents with their own `root_id`. So there is **no** "regex-exclude checklist
     * lines" logic here, and none is needed.
     */
    const rows = await runSql<{ id: string; parent_id: string; type: string; subtype: string; text: string; sort: string }>(
        `select id, parent_id, type, subtype, sort, markdown as text from blocks
         where root_id='${taskBlockId}' and type!='d' order by sort`,
    );
    return bodyBlocks(
        rows.map(r => ({
            id: r.id,
            parentId: r.parent_id,
            type: r.type,
            subtype: r.subtype,
            text: r.text,
            sort: Number(r.sort) || 0,
        })),
        taskBlockId,
        titleId,
    );
}

/** Append a paragraph to the task body (lands **before** the subtask list — appendBlock behavior verified) */
export async function appendTaskBody(taskBlockId: string, text: string): Promise<void> {
    await appendBlock(taskBlockId, (text ?? "").trim());
}

/**
 * Insert a paragraph at the **very front** of the body (= after the title paragraph).
 *
 * Cannot use `/api/block/prependBlock` directly: it inserts **above the title**, putting
 * the body before the task title. So grab the title paragraph id first, then insert after it.
 *
 * Returns the new block id — for consecutive inserts, the next block anchors on the previous.
 */
export async function prependTaskBody(taskBlockId: string, text: string): Promise<string | null> {
    const titleId = await firstInnerParagraph(taskBlockId);
    if (!titleId) {
        throw new Error("This task has no title block; cannot locate the body start");
    }
    return insertBlockAfter(titleId, text);
}

/** Update a body paragraph */
export async function updateTaskBody(blockId: string, text: string): Promise<void> {
    await updateBlockMarkdown(blockId, (text ?? "").trim() || " ");
}

/** Delete a body paragraph */
export async function deleteTaskBody(blockId: string): Promise<void> {
    await deleteBlock(blockId);
}

/**
 * Get the "task title": the **document title** (`blocks.content`).
 */
export async function getTaskTitle(id: string): Promise<string> {
    const rows = await runSql<{ content: string | null }>(
        `select content from blocks where id='${id}' limit 1`,
    );
    return (rows[0]?.content ?? "").trim();
}
