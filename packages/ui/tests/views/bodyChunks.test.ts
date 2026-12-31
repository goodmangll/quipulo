import { describe, expect, it } from "vitest";
import { bodyChunks, isPlainTextBlock } from "../../src/views/bodyChunks";

function b(id: string, text: string): { id: string; text: string } {
    return { id, text };
}

const IMG = "![Img](assets/a-1.png)";

describe("bodyChunks: how body is split into one continuous text stream + rich content rows", () => {
    it("consecutive plain paragraphs → **one** editable block (memo feel: not one box per paragraph)", () => {
        const chunks = bodyChunks([b("p1", "First paragraph"), b("p2", "Second paragraph"), b("p3", "Third paragraph")]);
        expect(chunks).toHaveLength(1);
        expect(chunks[0]).toMatchObject({ kind: "text", text: "First paragraph\nSecond paragraph\nThird paragraph" });
    });

    it("image between paragraphs → text splits into two around image with correct anchors", () => {
        const chunks = bodyChunks([b("p1", "Above"), b("p2", IMG), b("p3", "Below")]);
        expect(chunks.map(c => c.kind)).toEqual(["text", "rich", "text"]);
        expect(chunks[0]).toMatchObject({ text: "Above", prevId: null });
        expect(chunks[2]).toMatchObject({ text: "Below", prevId: "p2" });
    });

    it("★ guard: blocks mixing text and images stay out of text blocks (otherwise submit wipes images)", () => {
        const mixed = `See this ${IMG}`;
        expect(isPlainTextBlock(mixed)).toBe(false);
        const chunks = bodyChunks([b("p1", "Preface"), b("p2", mixed), b("p3", "Afterword")]);
        expect(chunks.map(c => c.kind)).toEqual(["text", "rich", "text"]);
        // key: p2 must never appear in any text block's blocks
        const textBlockIds = chunks
            .filter(c => c.kind === "text")
            .flatMap(c => (c as { blocks: Array<{ id: string }> }).blocks.map(x => x.id));
        expect(textBlockIds).not.toContain("p2");
        expect(textBlockIds).toEqual(["p1", "p3"]);
    });

    it("empty body → give an empty box, otherwise user has nowhere to write", () => {
        expect(bodyChunks([])).toMatchObject([{ kind: "text", text: "", prevId: null, blocks: [] }]);
    });

    it("blank line is a valid paragraph (SiYuan already allows empty blocks)", () => {
        const chunks = bodyChunks([b("p1", "Top"), b("p2", ""), b("p3", "Bottom")]);
        expect(chunks).toHaveLength(1);
        expect((chunks[0] as { text: string }).text).toBe("Top\n\nBottom");
    });

    it("images only → no text block, but still an empty box so user can keep writing", () => {
        const chunks = bodyChunks([b("p1", IMG)]);
        expect(chunks.map(c => c.kind)).toEqual(["rich", "text"]);
        expect(chunks[1]).toMatchObject({ text: "", prevId: "p1" });
    });
});
