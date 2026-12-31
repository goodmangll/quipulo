/**
 * A task's "body" — the content in the task document other than the title and subtasks.
 *
 * A task document has three parts: title + **body** + subtask checklist. Subtasks are child
 * documents, so the body tree (`root_id` = task document) never mixes them in.
 */

/**
 * Recognize lines like `- [ ] todo` — **used only by `splitTaskBlock`** (promoting
 * checklist/list-item blocks into task documents).
 *
 * ⚠️ It is **not** used to "exclude subtasks from the body": with task = document,
 *    subtasks are child documents (`root_id` is themselves) and are not in the parent task's
 *    tree at all — rely on position, not regex.
 */
const TASK_LINE_RE = /^\s*-\s+(?:\{:[^}]*\}\s*)?(?:\[ \]|\[x\])/i;

/** One row in the tree: `parentId` is the tree edge, `sort` orders siblings */
export interface ChildBlock {
    id: string;
    /** Parent block id; top-level blocks have the task document id as parentId */
    parentId?: string;
    type: string;
    subtype: string;
    text: string;
    sort?: number;
}

export interface BodyBlock {
    id: string;
    text: string;
}

/**
 * Pick body blocks — **walk the document tree instead of filtering by type**.
 *
 * ## The four rules
 *
 * 1. **Exclude only two things**: the document itself (not in this tree) and the **title
 *    paragraph** (`titleId`). The title paragraph is `p` + empty text, exactly the same
 *    shape as an empty paragraph typed by the user; only the id distinguishes them.
 * 2. **Expand `l` containers into their `i` children**: appending multiple todo lines at
 *    once = one container + multiple children; `classifyBlock` is a single-line regex and
 *    cannot recognize a multi-line container. Only after expansion does "one checkbox per
 *    line" hold.
 * 3. **Must walk the whole tree** (DFS + `sort`): with headings, following blocks hang
 *    **under the heading** (a table was observed landing in `h3`). Reading only direct
 *    children misses content.
 * 4. **Do not swallow content**: unrecognized types (table `t`, block quote `p`, embed
 *    blocks) go to the renderer as-is, which "treats unrecognized as paragraph" (the
 *    established `bodyTypes` principle).
 *
 *
 * @param tree   whole tree rooted at the task document (`where root_id=<doc>`, excludes the document itself)
 * @param rootId task document id — traversal start
 * @param titleId title paragraph id (`firstInnerParagraph()`) to exclude
 */
export function bodyBlocks(
    tree: ChildBlock[] | null | undefined,
    rootId: string,
    titleId?: string | null,
): BodyBlock[] {
    const kidsOf = new Map<string, ChildBlock[]>();
    for (const r of tree ?? []) {
        const k = r.parentId ?? "";
        const arr = kidsOf.get(k);
        arr ? arr.push(r) : kidsOf.set(k, [r]);
    }
    const out: BodyBlock[] = [];
    /**
     * @param parent parent block id at this level
     * @param skipParagraphs skip `p` children at this level.
     *
     * SiYuan's **list item `i` contains another `p`** holding its own text (verified on
     * real kernel). If traversal pushes that `p` too, every todo line appears twice to
     * users (UI evidence: an extra todo line under the original `☐` task line). So after entering a
     * list item, only look for **nested lists** and do not collect its carrier paragraph.
     */
    const walk = (parent: string, skipParagraphs = false): void => {
        const kids = (kidsOf.get(parent) ?? []).slice().sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
        for (const k of kids) {
            if (titleId && k.id === titleId) {
                continue;
            }
            if (skipParagraphs && k.type === "p") {
                continue;
            }
            // List containers do not take a line (their list items are the lines); keep everything else, including empty paragraphs
            if (k.type !== "l") {
                out.push({ id: k.id, text: k.text });
            }
            if (k.type === "l") {
                walk(k.id); // List container: expand into list items
            } else if (k.type === "h") {
                walk(k.id); // Section content under a heading (a table was observed landing here)
            } else if (k.type === "i") {
                walk(k.id, true); // List item: only for nested lists, skip the carrier paragraph
            }
        }
    };
    walk(rootId);
    return out;
}

/**
 * Clean "exported body" into markdown that can be fed straight back to `createDocWithMd`.
 *
 * SiYuan's `exportMdContent` adds two things:
 *   1. Leading YAML frontmatter (`---\ntitle: …\n---`)
 *   2. **The title h1** (`# Document title`) — added even when the source lacked one
 * Neither may be carried into the new document (observed on a real device: the new
 * document's body repeated the title four times).
 *
 * ⚠️ Equally important: markdown passed to `createDocWithMd` **must not include `# Title`**
 *    — the title comes from the path, and an h1 in the markdown **becomes the first body
 *    block verbatim**.
 */
export function cleanDocBody(md: string | null | undefined, title?: string): string {
    let s = stripFrontmatter(md ?? "");
    const t = (title ?? "").trim();
    const lines = s.split("\n");
    // Skip leading blank lines
    let i = 0;
    while (i < lines.length && lines[i].trim() === "") i++;
    const head = (lines[i] ?? "").trim();
    // Strip only when the h1 **exactly matches** the title — do not eat the user's own headings
    if (t && /^#\s+/.test(head) && head.replace(/^#\s+/, "").trim() === t) {
        lines.splice(0, i + 1);
        s = lines.join("\n").replace(/^\n+/, "");
    }
    return s;
}

/**
 * Strip YAML frontmatter from the exported body.
 *
 * SiYuan's `exportMdContent` prepends `---\ntitle: …\n---` to the body.
 * Recurring tasks copy the previous body, and **this must not be carried over**
 * (otherwise the new document gains meaningless metadata).
 *
 * If no matching closing delimiter is found, **return unchanged** — better to carry extra
 * than to eat the body.
 */
export function stripFrontmatter(md: string | null | undefined): string {
    const s = md ?? "";
    if (!s.startsWith("---")) {
        return s;
    }
    const end = s.indexOf("\n---", 3);
    if (end === -1) {
        return s;
    }
    return s.slice(end + 4).replace(/^\n+/, "");
}

/**
 * Split a `- [ ]` kramdown block into "title + body".
 *
 * Used for **promotion**: a quick-captured `- [ ]` becomes a real task document. Under
 * task = document, `- [ ]` blocks are not tasks; making a quick capture into a task
 * requires creating a document.
 *
 * Indentation in the body is restored: child blocks in block kramdown are indented by 2
 * spaces and must be dedented when moved into a document, or they turn into a
 * "blockquote-like" structure.
 */
export function splitTaskBlock(kramdown: string | null | undefined): { title: string; body: string } {
    const src = (kramdown ?? "").replace(/\r\n/g, "\n");
    if (!src.trim()) {
        return { title: "", body: "" };
    }
    const nl = src.indexOf("\n");
    const first = nl === -1 ? src : src.slice(0, nl);
    const rest = nl === -1 ? "" : src.slice(nl + 1);

    const m = TASK_LINE_RE.exec(first);
    const title = (m ? first.slice(m[0].length) : first).trim();

    // Child blocks are indented by 2 spaces (or deeper) -> dedent by the minimum indent
    const lines = rest.split("\n");
    let minIndent = Infinity;
    for (const l of lines) {
        if (!l.trim()) continue;
        minIndent = Math.min(minIndent, l.length - l.trimStart().length);
    }
    const dedented = Number.isFinite(minIndent) && minIndent > 0
        ? lines.map(l => (l.trim() ? l.slice(minIndent) : l)).join("\n")
        : rest;
    return { title, body: dedented.trim() };
}
