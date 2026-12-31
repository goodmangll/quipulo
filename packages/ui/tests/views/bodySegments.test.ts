/**
 * Body segment parsing — fix for "images render as literal markdown on mobile".
 *
 * Pure parsing utility with fixed input/output boundaries; BS-* cases cover edge shapes
 * (overlapping matches, ordering, non-media links, unknown kept verbatim).
 */

import { assetUrl, parseBodySegments } from "@quipulo/ui/views/bodySegments";
import { describe, expect, it } from "vitest";

describe("images: no longer literal text", () => {
    it("`![alt](assets/x.png)` → image segment (with alt and path)", () => {
        expect(parseBodySegments("![Img](assets/x.png)")).toEqual([
            { kind: "image", path: "assets/x.png", alt: "Img" },
        ]);
    });

    it("empty alt falls back to filename (accessibility and load failure both need a name)", () => {
        expect(parseBodySegments("![](assets/x.png)")).toEqual([
            { kind: "image", path: "assets/x.png", alt: "x.png" },
        ]);
    });

    it("external image URLs count as media (render policy is caller's choice, parser doesn't block)", () => {
        expect(parseBodySegments("![](https://a.b/c.png)")[0]).toMatchObject({ kind: "image" });
    });
});

describe("file links: clickable", () => {
    it("`[name](assets/b.pdf)` → file segment", () => {
        expect(parseBodySegments("[Expense report](assets/b.pdf)")).toEqual([
            { kind: "file", path: "assets/b.pdf", label: "Expense report" },
        ]);
    });

    it("non-asset links stay **verbatim text** (never swallow what user wrote)", () => {
        expect(parseBodySegments("[Example](https://example.com)")[0]).toMatchObject({ kind: "file" });
        expect(parseBodySegments("[Anchor](#section)")).toEqual([{ kind: "text", text: "[Anchor](#section)" }]);
    });
});

describe("order and overlap: output must match what's written in SiYuan", () => {
    it("text / image / text / attachment ordered by appearance", () => {
        const segs = parseBodySegments("First image ![A](assets/a.png) then attachment [B](assets/b.pdf) done");
        expect(segs.map(s => s.kind)).toEqual(["text", "image", "text", "file", "text"]);
        expect(segs[1]).toMatchObject({ path: "assets/a.png" });
        expect(segs[3]).toMatchObject({ path: "assets/b.pdf" });
    });

    it("★ attachment **before** image must not be reordered (scanning all images before links would fail here)", () => {
        // ★ added via mutation testing: original input was 'image first, attachment second',
        //   and an unsorted implementation (images group then links group) happened to produce same order →
        //   case couldn't bite implementation (measured: removing .sort() still all green ✗).
        //   reversed input (attachment first) truly distinguishes the two implementations.
        const segs = parseBodySegments("[B](assets/b.pdf) ![A](assets/a.png)");
        expect(segs.map(s => (s.kind === "text" ? s.text : s.path))).toEqual(["assets/b.pdf", "assets/a.png"]);
    });

    it("`[alt]` inside image syntax is not counted again as a link (otherwise double-rendered)", () => {
        const segs = parseBodySegments("![A](assets/a.png)");
        expect(segs).toHaveLength(1);
    });
});

describe("edge cases", () => {
    it("empty / whitespace-only input → empty array (no empty segments)", () => {
        expect(parseBodySegments("")).toEqual([]);
        expect(parseBodySegments("   ")).toEqual([]);
    });

    it("plain text kept verbatim (does not trim away user's meaningful spaces)", () => {
        expect(parseBodySegments("A plain paragraph")).toEqual([{ kind: "text", text: "A plain paragraph" }]);
    });

    it("asset URLs: tolerate base trailing slash and path leading slash", () => {
        expect(assetUrl("http://10.0.0.2:6806/", "assets/a.png")).toBe("http://10.0.0.2:6806/assets/a.png");
        expect(assetUrl("http://10.0.0.2:6806", "/assets/a.png")).toBe("http://10.0.0.2:6806/assets/a.png");
    });
});
