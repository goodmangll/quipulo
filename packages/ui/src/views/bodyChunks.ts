/**
 * Splits "SiYuan body blocks" into "what the editor displays".
 *
 * ## Why not split by paragraph
 *
 * The mobile body must be a **continuous text flow** (memo feel): writing ten paragraphs shouldn't create ten boxes,
 * let alone a row of buttons per line. So: **consecutive plain-text paragraphs merge into one multiline input**,
 * and only images/attachments break the text flow.
 *
 * ## Why image-containing blocks must be excluded from text chunks (a data-loss guard)
 *
 * A SiYuan paragraph block can contain both text and images, e.g. `See this ![x](assets/a.png)`.
 * If such a block were pulled into a text chunk, the editor would show `See this` (image becomes its own line),
 * and on submit would diff `["See this"]` against SiYuan's `["See this ![x](assets/a.png)"]` —
 * resulting in an update that **silently deletes the image**.
 *
 * So chunking extracts such blocks separately as "rich content lines", whose ids never enter `planBodySync`'s input.
 * Better less editability than silent data loss.
 */

import type { BodySegment } from "./bodySegments";
import { parseBodySegments } from "./bodySegments";

export interface BodyBlock { id: string; text: string }

/** A run of editable consecutive text (may cover several SiYuan paragraph blocks) */
export interface TextChunk {
    kind: "text";
    /** SiYuan blocks covered by this text, in the same order as the lines of `text` (new lines have no block yet) */
    blocks: BodyBlock[];
    /** Full text shown in the editor (`\n` separates paragraphs) */
    text: string;
    /** Id of the block before this text: `null` = at the very front of the body (used as anchor when inserting a new line at the start) */
    prevId: string | null;
}

/** Blocks containing images/attachments: excluded from text editing, rendered as-is */
export interface RichChunk {
    kind: "rich";
    block: BodyBlock;
    segments: BodySegment[];
}

export type BodyChunk = TextChunk | RichChunk;

/** Whether a block is text only (empty blocks count) — blocks with images/attachments don't */
export function isPlainTextBlock(text: string): boolean {
    return parseBodySegments(text).every(s => s.kind === "text");
}

export function bodyChunks(blocks: BodyBlock[]): BodyChunk[] {
    const chunks: BodyChunk[] = [];
    let run: BodyBlock[] = [];
    let prevId: string | null = null;

    const flushRun = (): void => {
        if (run.length === 0) return;
        chunks.push({
            kind: "text",
            blocks: run,
            text: run.map(b => b.text.trim()).join("\n"),
            prevId,
        });
        prevId = run[run.length - 1].id;
        run = [];
    };

    for (const block of blocks) {
        if (isPlainTextBlock(block.text)) {
            run.push(block);
            continue;
        }
        flushRun();
        chunks.push({ kind: "rich", block, segments: parseBodySegments(block.text) });
        prevId = block.id;
    }
    flushRun();

    // If there's nothing writable at the end, users have nowhere to continue typing (e.g. body ends with an image) —
    // so always keep a text box at the end.
    const last = chunks[chunks.length - 1];
    if (last === undefined || last.kind !== "text") {
        const prev = last === undefined ? null : last.block.id;
        chunks.push({ kind: "text", blocks: [], text: "", prevId: prev });
    }
    return chunks;
}
