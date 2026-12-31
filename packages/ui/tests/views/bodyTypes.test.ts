import { describe, expect, it } from "vitest";
import { classifyBlock, toggleTodo } from "../../src/views/bodyTypes";

describe("classifyBlock: recognize block types in SiYuan body", () => {
    it("plain paragraph", () => {
        expect(classifyBlock("Buy milk")).toEqual({ kind: "paragraph", text: "Buy milk" });
    });

    it("heading: levels 1/2/3, types from measured kernel responses (h1/h2/h3)", () => {
        expect(classifyBlock("# Level one")).toEqual({ kind: "heading", level: 1, text: "Level one" });
        expect(classifyBlock("## Level two")).toEqual({ kind: "heading", level: 2, text: "Level two" });
        expect(classifyBlock("### Level three")).toEqual({ kind: "heading", level: 3, text: "Level three" });
    });

    it("heading: h4–h6 too (common in SiYuan; degrading to paragraph loses hierarchy)", () => {
        expect(classifyBlock("#### Level four")).toEqual({ kind: "heading", level: 4, text: "Level four" });
        expect(classifyBlock("##### Level five")).toEqual({ kind: "heading", level: 5, text: "Level five" });
        expect(classifyBlock("###### Level six")).toEqual({ kind: "heading", level: 6, text: "Level six" });
        // 7 #s is not a markdown heading — treat as paragraph, don't guess
        expect(classifyBlock("####### Level seven")).toEqual({ kind: "paragraph", text: "####### Level seven" });
    });

    it("block ref: **strip to anchor text**, don't throw id at user (kernel shape: `((id 'anchor text'))`)", () => {
        expect(classifyBlock("((20261020211809-1s1qqew \"L2 probe subtask\"))")).toEqual({
            kind: "ref", id: "20261020211809-1s1qqew", text: "L2 probe subtask",
        });
        // without anchor text descend to id tail, still don't dump whole raw ref
        expect(classifyBlock("((20261020211809-1s1qqew))")).toEqual({
            kind: "ref", id: "20261020211809-1s1qqew", text: "20261020211809-1s1qqew",
        });
    });

    it("table: unrecognized format stays **verbatim as paragraph** (never swallow content)", () => {
        const md = "|A|B|\n| ---| ---|\n|1|2|";
        expect(classifyBlock(md)).toEqual({ kind: "paragraph", text: md });
    });

    it("todo: **case-insensitive** — kernel returns `- [X]` (uppercase)", () => {
        expect(classifyBlock("- [ ] Todo")).toEqual({ kind: "todo", done: false, text: "Todo" });
        expect(classifyBlock("- [x] Todo")).toEqual({ kind: "todo", done: true, text: "Todo" });
        expect(classifyBlock("- [X] Todo")).toEqual({ kind: "todo", done: true, text: "Todo" });
    });

    it("unordered list: both `-` and `*` recognized", () => {
        expect(classifyBlock("- Bullet item")).toEqual({ kind: "bullet", text: "Bullet item" });
        expect(classifyBlock("* Bullet item")).toEqual({ kind: "bullet", text: "Bullet item" });
    });

    it("ordered list: **keeps original numbering** (no renumbering, no dropped numbers)", () => {
        expect(classifyBlock("1. First")).toEqual({ kind: "ordered", marker: "1.", text: "First" });
        expect(classifyBlock("7. Seventh")).toEqual({ kind: "ordered", marker: "7.", text: "Seventh" });
    });

    it("blockquote", () => {
        expect(classifyBlock("> A quoted line")).toEqual({ kind: "quote", text: "A quoted line" });
    });

    it("code block: recognizes fence and language, content **kept verbatim** (no markdown parsing inside)", () => {
        expect(classifyBlock("```js\nconst a = 1;\n```")).toEqual({
            kind: "code",
            lang: "js",
            code: "const a = 1;",
        });
        // # and - [ ] inside fence must not be treated as headings/todos
        expect(classifyBlock("```\n# Not a heading\n- [ ] Not a todo\n```")).toEqual({
            kind: "code",
            lang: "",
            code: "# Not a heading\n- [ ] Not a todo",
        });
    });

    it("checkbox toggle: changes only [ ]/[X], **not a single other character**", () => {
        expect(toggleTodo("- [ ] Buy milk")).toBe("- [X] Buy milk");
        expect(toggleTodo("- [X] Buy milk")).toBe("- [ ] Buy milk");
        expect(toggleTodo("- [x] Buy milk")).toBe("- [ ] Buy milk");
        // extra leading/trailing spaces, indentation, trailing rich text all preserved
        expect(toggleTodo("  - [ ]  **Bold** todo  ")).toBe("  - [X]  **Bold** todo  ");
    });

    it("non-todo line → toggle returns unchanged (no guessing, no edits)", () => {
        expect(toggleTodo("A plain paragraph")).toBe("A plain paragraph");
        expect(toggleTodo("- Bullet item")).toBe("- Bullet item");
    });

    it("empty block / whitespace only → paragraph, no throw", () => {
        expect(classifyBlock("")).toEqual({ kind: "paragraph", text: "" });
        expect(classifyBlock("   ")).toEqual({ kind: "paragraph", text: "   " });
    });

    it("unrecognized syntax → **verbatim as paragraph** (never swallow content)", () => {
        // Headings support h1–h6 (see heading tests above); use a truly unrecognized shape here (7 #s is not a heading).
        expect(classifyBlock("####### Level seven")).toEqual({ kind: "paragraph", text: "####### Level seven" });
        expect(classifyBlock("-[] no space")).toEqual({ kind: "paragraph", text: "-[] no space" });
        expect(classifyBlock("> Quote without space")).toEqual({ kind: "quote", text: "Quote without space" });
        expect(classifyBlock("```js fence without newline")).toEqual({ kind: "paragraph", text: "```js fence without newline" });
    });
});
