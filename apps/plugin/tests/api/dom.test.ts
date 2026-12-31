// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { blockHitFromElement, cursorBlockIdFrom } from "../../src/api/dom";

/**
 * This is DOM glue that used to be tested manually on device — which is how the bug below slipped through.
 * Reproduced on device: the caret was on the document title, but `.protyle-wysiwyg--select` still held
 * **the previous task's paragraph block**, so a task action wrote the date to that old task.
 */
function buildDom(): HTMLElement {
    const root = document.createElement("div");
    root.className = "protyle-wysiwyg";
    // A: stale "selected" block; the caret is not inside it
    const a = document.createElement("div");
    a.dataset.nodeId = "BLOCK_SELECTED";
    a.className = "protyle-wysiwyg--select";
    a.textContent = "Old task";
    // B: the block where the caret actually is
    const b = document.createElement("div");
    b.dataset.nodeId = "BLOCK_CARET";
    const span = document.createElement("span");
    span.textContent = "Caret is here";
    b.appendChild(span);
    root.append(a, b);
    document.body.appendChild(root);
    return b;
}

function putCaretIn(el: Element): void {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(true);
    const s = window.getSelection()!;
    s.removeAllRanges();
    s.addRange(r);
}

beforeEach(() => {
    document.body.innerHTML = "";
    window.getSelection()?.removeAllRanges();
});

describe("caret wins over stale selection marker", () => {
    it("with a live caret, return the caret block — not the stale --select block", () => {
        const b = buildDom();
        putCaretIn(b);
        expect(cursorBlockIdFrom(document)).toBe("BLOCK_CARET");
    });

    it("same when the caret points elsewhere (the device bug: wrote to the old task)", () => {
        const b = buildDom();
        putCaretIn(b);
        // Even if --select is still there and earlier in the DOM, it must not mislead us
        expect(cursorBlockIdFrom(document)).not.toBe("BLOCK_SELECTED");
    });
});

describe("fall back to selection marker only when there is no caret", () => {
    it("no selection → use --select (the block-icon menu path relies on it)", () => {
        buildDom();
        window.getSelection()?.removeAllRanges();
        expect(cursorBlockIdFrom(document)).toBe("BLOCK_SELECTED");
    });

    it("nothing at all → null, no throw", () => {
        expect(cursorBlockIdFrom(document)).toBeNull();
    });
});

describe("walk up to nearest data-node-id", () => {
    it("finds owning block even when the caret is in a grandchild node", () => {
        const b = buildDom();
        const deep = document.createElement("em");
        b.firstElementChild!.appendChild(deep);
        putCaretIn(deep);
        expect(cursorBlockIdFrom(document)).toBe("BLOCK_CARET");
    });
});

describe("block-icon menu: synchronously determine what was clicked from the clicked element", () => {
    function build(): { inTaskDoc: HTMLElement; plain: HTMLElement } {
        const protyle = document.createElement("div");
        protyle.className = "protyle";
        protyle.dataset.nodeId = "DOC_1";
        const wys = document.createElement("div");
        wys.className = "protyle-wysiwyg";
        const p = document.createElement("div");
        p.dataset.nodeId = "PARA_1";
        p.dataset.type = "NodeParagraph";
        wys.appendChild(p);
        protyle.appendChild(wys);
        document.body.appendChild(protyle);

        const plainDoc = document.createElement("div");
        plainDoc.className = "protyle";
        plainDoc.dataset.nodeId = "DOC_2";
        const wys2 = document.createElement("div");
        wys2.className = "protyle-wysiwyg";
        const p2 = document.createElement("div");
        p2.dataset.nodeId = "PARA_2";
        wys2.appendChild(p2);
        plainDoc.appendChild(wys2);
        document.body.appendChild(plainDoc);

        return { inTaskDoc: p, plain: p2 };
    }

    it("plain paragraph: gives block id and **owning document id** (the latter detects tasks)", () => {
        const { inTaskDoc } = build();
        const hit = blockHitFromElement(inTaskDoc);
        expect(hit.blockId).toBe("PARA_1");
        expect(hit.docId).toBe("DOC_1");
    });

    it("paragraph in another document: docId is its own document, doesn't leak from the previous one", () => {
        const { plain } = build();
        expect(blockHitFromElement(plain).docId).toBe("DOC_2");
    });

    it("null / not in editor → all empty, no throw", () => {
        expect(blockHitFromElement(null)).toEqual({ blockId: null, docId: null });
        const orphan = document.createElement("div");
        expect(blockHitFromElement(orphan).docId).toBeNull();
    });
});
