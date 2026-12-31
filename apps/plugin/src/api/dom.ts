/**
 * DOM glue: get the block at the current caret from the editor.
 *
 * DOM-dependent: happy-dom covers the unit cases (`tests/api/dom.test.ts`); still verify editor integration on a real device.
 * Pass the result to `resolveTaskBlock()` to resolve the owning task document.
 *
 * Resolution order:
 *   1. Live caret: window.getSelection() anchor → nearest [data-node-id]
 *   2. Fallback `.protyle-wysiwyg--select` — the class SiYuan adds when a block is selected
 *
 * ⚠️ Do not fall back to `data-node-id` on `.protyle-wysiwyg--attr`: that class appears on containers carrying
 *    a **document id**, masking the correct selection path.
 *    Device log: attrCount=2, attrId=<doc id>, selectionBlock=<correct paragraph block>.
 */
export interface ProtyleLike {
    wysiwyg?: { element?: HTMLElement };
}

export function cursorBlockIdFrom(root: ParentNode = document): string | null {
    const pick = (sel: string): string | null => {
        const el = root.querySelector<HTMLElement>(sel);
        return el?.dataset?.nodeId ?? null;
    };

    // **Live caret first.**
    //
    // This used to be reversed: `.protyle-wysiwyg--select` first, then fall back to the caret.
    // Reproduced a serious bug on device — `--select` is a **stale selection marker**:
    // after moving the caret from task A to a document title, `--select` still pointed at task A's
    // paragraph, so a task action wrote the date to **task A** (which the user wasn't even looking at).
    // Selection is "what the user selected"; the caret is "where the user is now" — task actions/menus want the caret.
    const sel = typeof window !== "undefined" ? window.getSelection() : null;
    const node = sel?.anchorNode ?? null;
    const el = node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null;
    const fromCaret = el?.closest?.("[data-node-id]") as HTMLElement | null;
    if (fromCaret?.dataset?.nodeId) {
        return fromCaret.dataset.nodeId;
    }

    // Only fall back to the selection marker when no caret is available (whole block selected, no insertion point)
    return pick(".protyle-wysiwyg--select");
}

/** Get the caret block from the active editor; fall back to the whole page when unavailable */
export function cursorBlockId(activeEditor?: ProtyleLike | null): string | null {
    const scope = activeEditor?.wysiwyg?.element;
    return cursorBlockIdFrom(scope ?? document);
}

/**
 * When the block-icon menu is clicked, read **synchronously** from the DOM what was clicked.
 *
 * ## Why this exists
 *
 * `click-blockicon` is a **synchronous** event, and `menu.addItem` must be called before the
 * callback returns. So this does only pure DOM work:
 *
 * - `blockId`: nearest `[data-node-id]`
 * - `docId`: owning document. SiYuan puts the document id as `data-node-id` on `.protyle`
 *   (measured; the document block itself isn't a `data-type="NodeDocument"` wysiwyg child)
 *
 * "Is this document a task" is decided by the caller with the synchronous task id index (see `plugin/taskIndex.ts`).
 */
export interface BlockHit {
    blockId: string | null;
    docId: string | null;
}

export function blockHitFromElement(el: Element | null | undefined): BlockHit {
    const empty: BlockHit = { blockId: null, docId: null };
    if (!el || typeof el.closest !== "function") {
        return empty;
    }
    const nodeId = (n: Element | null): string | null =>
        ((n as HTMLElement | null)?.dataset?.nodeId ?? null) || null;
    return {
        blockId: nodeId(el.closest("[data-node-id]")),
        docId: nodeId(el.closest(".protyle")),
    };
}
