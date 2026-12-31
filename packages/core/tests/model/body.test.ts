import type { ChildBlock } from "../../src/model/body";
import { describe, expect, it } from "vitest";
import { bodyBlocks, cleanDocBody, splitTaskBlock, stripFrontmatter } from "../../src/model/body";

/**
 * Body contract:
 *   1. No longer filter by type — exclude only "the document itself" and "the title
 *      paragraph (by id)";
 *   2. Expand `l` containers into their `i` children (appending multiple todo lines at
 *      once = one container + multiple children);
 *   3. Must **walk the whole tree** — with headings, later blocks hang under the heading
 *      (a table was observed landing in h3).
 */
describe("body blocks: no longer paragraphs only, but title paragraph excluded", () => {
    /** One tree row: parentId is the tree edge, sort orders siblings */
    const b = (id: string, parentId: string, type: string, text: string, sort = 10, subtype = ""): ChildBlock =>
        ({ id, parentId, type, subtype, text, sort });

    it("headings / quotes / code / tables / paragraphs all present (content must not vanish)", () => {
        const tree = [
            b("P1", "DOC", "p", "Regular paragraph"),
            b("H", "DOC", "h", "### Subheading", 20, "h3"),
            b("B", "DOC", "b", "> Quote", 10),
            b("C", "DOC", "c", "```js\nconst a = 1\n```", 10),
            b("T", "DOC", "t", "|A|B|", 10),
        ];
        const got = bodyBlocks(tree, "DOC", null);
        expect(got.map(x => x.id).sort()).toEqual(["B", "C", "H", "P1", "T"]);
    });

    it("* todos/lists: l container expands into i children (one per line for per-line render and check)", () => {
        const tree = [
            b("L", "DOC", "l", "- [ ] Todo A\n- [ ] Todo B", 10, "t"),
            b("I1", "L", "i", "- [ ] Todo A", 10, "t"),
            b("I2", "L", "i", "- [ ] Todo B", 20, "t"),
        ];
        const got = bodyBlocks(tree, "DOC", null);
        // The container itself does not appear; the two child lines do, ordered by sort
        expect(got.map(x => x.id)).toEqual(["I1", "I2"]);
        expect(got[0]?.text).toBe("- [ ] Todo A");
    });

    it("* blocks under a heading must follow it (DFS, not direct children only)", () => {
        const tree = [
            b("H", "DOC", "h", "### Subheading", 5, "h3"),
            b("T", "H", "t", "|A|B|", 10), // observed: an appended table hangs under the nearest h3
            b("P", "DOC", "p", "Before the subheading", 10),
        ];
        const got = bodyBlocks(tree, "DOC", null);
        expect(got.map(x => x.id)).toEqual(["H", "T", "P"]);
    });

    it("excludes the title paragraph (p + empty text, recognizable only by id)", () => {
        const tree = [b("TITLE", "DOC", "p", ""), b("P", "DOC", "p", "Body")];
        expect(bodyBlocks(tree, "DOC", "TITLE").map(x => x.id)).toEqual(["P"]);
    });

    it("* the carrier paragraph inside a list item must not appear twice (otherwise every todo line shows an extra line)", () => {
        // Real-kernel observation: list item `i` contains another `p` for its text.
        // If traversal pushes this p too, every todo line appears twice to users.
        const tree = [
            b("L", "DOC", "l", "- [ ] Probe todo", 20, "t"),
            b("I", "L", "i", "- [ ] Probe todo", 20, "t"),
            b("IP", "I", "p", "Probe todo", 10),
        ];
        const got = bodyBlocks(tree, "DOC", null);
        expect(got.map(x => x.id)).toEqual(["I"]);
        expect(got[0]?.text).toBe("- [ ] Probe todo");
    });

    it("nested lists still expand (fixing duplicates must not drop content)", () => {
        const tree = [
            b("L", "DOC", "l", "- A", 10, "u"),
            b("I", "L", "i", "- A", 10, "u"),
            b("IL", "I", "l", "- A child", 10, "u"),
            b("II", "IL", "i", "- A child", 10, "u"),
        ];
        expect(bodyBlocks(tree, "DOC", null).map(x => x.id)).toEqual(["I", "II"]);
    });

    it("* empty paragraphs are kept (user-typed blank lines; only id separates them from the title paragraph)", () => {
        const tree = [b("EMPTY", "DOC", "p", ""), b("P", "DOC", "p", "Has content")];
        expect(bodyBlocks(tree, "DOC", null).map(x => x.id)).toEqual(["EMPTY", "P"]);
    });

    it("image paragraphs kept (images are content; the App can render images)", () => {
        const tree = [b("IMG", "DOC", "p", "![](assets/x.png)"), b("P", "DOC", "p", "Body")];
        expect(bodyBlocks(tree, "DOC", null).map(x => x.id)).toEqual(["IMG", "P"]);
    });

    it("does not crash without a title paragraph id; empty input -> empty array", () => {
        expect(bodyBlocks([b("P", "DOC", "p", "Body")], "DOC", null).map(x => x.id)).toEqual(["P"]);
        expect(bodyBlocks([], "DOC", null)).toEqual([]);
        expect(bodyBlocks(null, "DOC", null)).toEqual([]);
    });
});

describe("strip frontmatter from exported body (recurring tasks copy the body; frontmatter must not carry over)", () => {
    it("standard frontmatter is stripped", () => {
        const md = "---\ntitle: A\ndate: 2026-01-01\n---\n\n# A\n\nBody\n";
        expect(stripFrontmatter(md)).toBe("# A\n\nBody\n");
    });
    it("no frontmatter -> unchanged", () => {
        expect(stripFrontmatter("# A\n\nBody\n")).toBe("# A\n\nBody\n");
    });
    it("only an opening --- with no closing -> returned unchanged, never eats content", () => {
        const md = "---\ntitle: A\nno closing\n";
        expect(stripFrontmatter(md)).toBe(md);
    });
    it("empty input -> empty string", () => {
        expect(stripFrontmatter("")).toBe("");
        expect(stripFrontmatter(null)).toBe("");
    });
    it("a --- divider in the body is not mistakenly stripped", () => {
        const md = "---\ntitle: A\n---\n\n# A\n\n---\n\nMore content below\n";
        expect(stripFrontmatter(md)).toBe("# A\n\n---\n\nMore content below\n");
    });
});

describe("cleanDocBody: remove the auto-added title h1 from exported body (real device: otherwise title repeats four times)", () => {
    it("both frontmatter and auto-added # title are removed", () => {
        const md = "---\ntitle: A\n---\n\n# A\n\nBody\n";
        expect(cleanDocBody(md, "A")).toBe("Body\n");
    });
    it("when the title does not match, **leave it alone** (do not eat the user's own heading)", () => {
        const md = "---\ntitle: A\n---\n\n# Another heading\n\nBody\n";
        expect(cleanDocBody(md, "A")).toBe("# Another heading\n\nBody\n");
    });
    it("no title given -> strip frontmatter only", () => {
        expect(cleanDocBody("---\ntitle: A\n---\n\n# A\n\nBody\n")).toBe("# A\n\nBody\n");
    });
    it("does not crash when there is no title line", () => {
        expect(cleanDocBody("---\ntitle: A\n---\n\nBody\n", "A")).toBe("Body\n");
    });
    it("empty input -> empty string", () => {
        expect(cleanDocBody("", "A")).toBe("");
        expect(cleanDocBody(null, "A")).toBe("");
    });
});

describe("promote a - [ ] block into a task document: block -> title + body", () => {
    it("single line: title only", () => {
        expect(splitTaskBlock("- [ ] Buy milk")).toEqual({ title: "Buy milk", body: "" });
    });
    it("with indented child blocks: children become the body", () => {
        const kr = "- [ ] Write report\n\n  Body text here\n\n  - [ ] Step one";
        const r = splitTaskBlock(kr);
        expect(r.title).toBe("Write report");
        expect(r.body).toContain("Body text here");
        expect(r.body).toContain("Step one");
        // The body must not include the task marker
        expect(r.body).not.toContain("- [ ] Write report");
    });
    it("already-completed blocks also work", () => {
        expect(splitTaskBlock("- [X] Buy milk").title).toBe("Buy milk");
    });
    it("line with ial", () => {
        expect(splitTaskBlock("- {: id=\"A\"}[ ] Buy milk").title).toBe("Buy milk");
    });
    it("not a task block -> title takes the first line", () => {
        expect(splitTaskBlock("Plain paragraph")).toEqual({ title: "Plain paragraph", body: "" });
    });
    it("empty input does not blow up", () => {
        expect(splitTaskBlock("")).toEqual({ title: "", body: "" });
        expect(splitTaskBlock(null)).toEqual({ title: "", body: "" });
    });
});
