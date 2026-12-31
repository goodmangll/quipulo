/**
 * **Block type recognition** for SiYuan body content.
 *
 * The kernel returns distinct block types for different markdown:
 *
 * | Markdown | Kernel type |
 * |---|---|
 * | `# Heading` | `h` (subtype `h1`) |
 * | `> Quote` | `b` |
 * | `- [ ] Todo` | `i` (subtype `t`) |
 * | `- Bullet item` | `l` / `i` |
 * | `1. Ordered item` | `i` / `l` (subtype `o`) |
 * | Code block | `c` |
 * | Plain paragraph | `p` |
 *
 * `bodyBlocks` walks the whole document tree; this layer classifies each block's markdown into
 * type + text (headings, quotes, todos, lists, code blocks and block references). Inline images and
 * attachments inside a paragraph are parsed by `bodySegments`. It touches no network and no React,
 * so it can be exhaustively tested.
 *
 * ## One hard rule: if unrecognized, **treat as a paragraph as-is**
 *
 * Same principle as `bodySegments` — the render layer must never swallow what the user wrote.
 * Better plain rendering than disappearing content.
 */

export type BlockType
    = | { kind: "paragraph"; text: string }
        /** SiYuan supports headings through h6; the render layer maps levels to font sizes */
        | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
        | { kind: "todo"; done: boolean; text: string }
        | { kind: "bullet"; text: string }
        | { kind: "ordered"; marker: string; text: string }
        | { kind: "quote"; text: string }
        | { kind: "code"; lang: string; code: string }
        /**
         * Block reference: in the kernel it's a `p` block + markdown `((id "anchor text"))` (verified).
         * Without stripping it, users see a long block id — an internal detail, not content.
         */
        | { kind: "ref"; id: string; text: string };

/** Fenced code block: requires **paired fences with newlines**; ` ```js no newline ` is treated as a paragraph */
const CODE_RE = /^```([^\n`]*)\n([\s\S]*)\n```$/;
const HEADING_RE = /^(#{1,6}) (.*)$/;
/** Todo: **uppercase `X` is what the kernel actually returns**, recognize both */
const TODO_RE = /^[-*] \[([ x])\] (.*)$/i;
const BULLET_RE = /^[-*] (.*)$/;
const ORDERED_RE = /^(\d+)\. (.*)$/;
const QUOTE_RE = /^> ?(.*)$/;
/** Block reference: `((id "anchor text"))`; anchor text is optional */
const REF_RE = /^\(\(([\w-]+)(?: "(.*)")?\)\)$/;

export function classifyBlock(markdown: string): BlockType {
    const code = CODE_RE.exec(markdown);
    if (code) {
        return { kind: "code", lang: code[1].trim(), code: code[2] };
    }

    const heading = HEADING_RE.exec(markdown);
    if (heading) {
        return { kind: "heading", level: heading[1].length as 1 | 2 | 3 | 4 | 5 | 6, text: heading[2] };
    }

    const ref = REF_RE.exec(markdown.trim());
    if (ref) {
        return { kind: "ref", id: ref[1], text: ref[2] || ref[1] };
    }

    const todo = TODO_RE.exec(markdown);
    if (todo) {
        return { kind: "todo", done: todo[1].toLowerCase() === "x", text: todo[2] };
    }

    const bullet = BULLET_RE.exec(markdown);
    if (bullet) {
        return { kind: "bullet", text: bullet[1] };
    }

    const ordered = ORDERED_RE.exec(markdown);
    if (ordered) {
        // Keep the original number: `7.` in SiYuan is `7.`; renumbering would alter what the user wrote
        return { kind: "ordered", marker: `${ordered[1]}.`, text: ordered[2] };
    }

    const quote = QUOTE_RE.exec(markdown);
    if (quote) {
        return { kind: "quote", text: quote[1] };
    }

    return { kind: "paragraph", text: markdown };
}

/** Pattern for toggling todo state: **only touches the three characters `[ ]`/`[X]` */
const TOGGLE_RE = /^(\s*[-*] )\[([ x])\]([\s\S]*)$/i;

/**
 * Checkbox toggle: only flips `[ ]` ↔ `[X]`; every other character stays unchanged (indentation, surrounding spaces, inline format).
 *
 * Non-todo lines are returned as-is — no guessing, no editing. A wrong click then costs at most no reaction, never lost content.
 */
export function toggleTodo(markdown: string): string {
    const m = TOGGLE_RE.exec(markdown);
    if (!m) {
        return markdown;
    }
    const box = m[2] === " " ? "[X]" : "[ ]";
    return `${m[1]}${box}${m[3]}`;
}
