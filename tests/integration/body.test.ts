import { firstInnerParagraph, getTaskBody, removeDocByID, setBlockAttrs, setTransport } from "@quipulo/siyuan-client/api/blocks";
/**
 * Integration test: body reading against a **real SiYuan kernel** (run in verify.yml integration job).
 *
 *   pnpm test:int
 *
 * Why this group exists: read-side bugs are all "the kernel shape is not what I assumed" —
 * unit tests for `bodyBlocks` only validate **assumed** input, not what the real kernel emits.
 *
 * This group pins the body contract:
 *   1. all block types are readable, not only `type='p'` (headings/quotes/todos/lists/code/tables);
 *   2. the title block is `p` + empty text, **excluded only by id**, not by "empty text";
 *   3. `l` containers expand into `i` children (one todo per line);
 *   4. with subheadings, later blocks attach under them — must traverse the whole tree.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { describeKernelTarget, failIfKernelRequired, kernelTarget } from "../support/kernelTarget";

const target = kernelTarget();
const API = target.api ?? "";
const TOKEN = target.token ?? "";
const PATH = "/__quipulo_it_body__";

let NB = "";
let reachable = false;
if (!TOKEN) {
    console.warn(`[integration] skipped: no token (${describeKernelTarget(target)})`);
} else {
    try {
        const probe = await fetch(`${API}/api/system/version`, { headers: { Authorization: `Token ${TOKEN}` } });
        const body = (await probe.json()) as { code?: number; data?: string };
        if (probe.ok && body.code === 0) {
            NB = await pickNotebook();
            reachable = !!NB;
        }
    } catch (e) {
        console.warn(`[integration] skipped: cannot reach ${API} — ${(e as Error).message}`);
    }
}

failIfKernelRequired(reachable, target);

async function kernel(url: string, data?: Record<string, unknown>) {
    const r = await fetch(API + url, {
        method: "POST",
        headers: { "Authorization": `Token ${TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(data ?? {}),
    });
    return r.json() as Promise<{ code: number; msg?: string; data: unknown }>;
}

async function sql<T = Record<string, unknown>>(stmt: string): Promise<T[]> {
    const r = await kernel("/api/query/sql", { stmt });
    return (r.data ?? []) as T[];
}

async function pickNotebook(): Promise<string> {
    const body = await kernel("/api/notebook/lsNotebooks") as { data?: { notebooks?: { id: string; closed?: boolean }[] } };
    return (body.data?.notebooks ?? []).find(n => !n.closed)?.id ?? "";
}

/** Append a markdown block to the end of a doc */
async function append(parentId: string, md: string): Promise<void> {
    const r = await kernel("/api/block/appendBlock", { parentID: parentId, dataType: "markdown", data: md });
    if (r.code !== 0) {
        throw new Error(`appendBlock failed: ${r.msg}`);
    }
}

/** Index has ~2.5s visibility lag; wait until "this batch of blocks is queryable" before asserting, avoiding false reds */
async function waitForBody(docId: string, atLeast: number): Promise<void> {
    for (let i = 0; i < 30; i++) {
        const rows = await sql(`select id from blocks where root_id='${docId}' and type!='d'`);
        if (rows.length >= atLeast) {
            return;
        }
        await new Promise(r => setTimeout(r, 500));
    }
}

let docId: string | null = null;

beforeAll(async () => {
    if (!reachable) {
        return;
    }
    setTransport(kernel);
    for (const d of await sql<{ id: string }>(`select id from blocks where type='d' and hpath='${PATH}'`)) {
        await removeDocByID(d.id);
    }
    const created = await kernel("/api/filetree/createDocWithMd", { notebook: NB, path: PATH, markdown: "" });
    docId = (created.data as string) ?? null;
    if (!docId) {
        console.warn("[integration] Failed to create temporary document");
        return;
    }
    await setBlockAttrs(docId, { "custom-quipulo-task": "1" });

    // Build body in the "real probe shape": multi-line todos are one append (= one l container + two i children)
    await append(docId, "First normal paragraph");
    await append(docId, "- [ ] Todo A\n- [ ] Todo B");
    await append(docId, "> A quoted paragraph");
    await append(docId, "```js\nconst a = 1;\n```");
    await append(docId, "### Subheading");
    await append(docId, "|A|B|\n| ---| ---|\n|1|2|");
    // Empty paragraph: appendBlock does not persist it (code=0 but creates no block); only insertBlock works
    await kernel("/api/block/insertBlock", { parentID: docId, dataType: "markdown", data: "" });

    await waitForBody(docId, 7);
}, 90000);

afterAll(async () => {
    if (docId) {
        await removeDocByID(docId);
        console.log("[integration] Temporary body document deleted");
    }
});

describe.skipIf(!reachable)("B2-INT body reading (real kernel)", () => {
    it("★ headings/quotes/todos/lists/code/tables all readable — no longer paragraphs only", async () => {
        const blocks = await getTaskBody(docId!);
        const texts = blocks.map(b => b.text);
        expect(texts).toContain("First normal paragraph");
        expect(texts).toContain("> A quoted paragraph");
        expect(texts).toContain("```js\nconst a = 1;\n```");
        expect(texts.some(t => t.startsWith("### Subheading"))).toBe(true);
        expect(texts.some(t => t.includes("|A|B|"))).toBe(true);
    });

    it("★ multi-line todos expand into two lines (l container split into i children, one checkbox each)", async () => {
        const blocks = await getTaskBody(docId!);
        const texts = blocks.map(b => b.text);
        expect(texts).toContain("- [ ] Todo A");
        expect(texts).toContain("- [ ] Todo B");
        // The container itself (multi-line markdown) must not appear as one line
        expect(texts).not.toContain("- [ ] Todo A\n- [ ] Todo B");
    });

    it("★ title block excluded, and it really is \"p + empty text\" (id-only exclusion)", async () => {
        // ★ Must re-fetch here: in `beforeAll` the doc was just created and SQL index lagged,
        //   so `firstInnerParagraph()` returned null (observed, reported as "title block not found").
        const titleNow = await firstInnerParagraph(docId!);
        expect(titleNow).toBeTruthy();
        const blocks = await getTaskBody(docId!);
        expect(blocks.some(b => b.id === titleNow)).toBe(false);
        const row = await sql<{ type: string; markdown: string }>(
            `select type, markdown from blocks where id='${titleNow}'`,
        );
        expect(row[0]?.type).toBe("p");
        expect((row[0]?.markdown ?? "").trim()).toBe("");
    });

    it("★ blocks under a subheading follow it (traverse whole tree, not direct children only)", async () => {
        const blocks = await getTaskBody(docId!);
        const texts = blocks.map(b => b.text);
        const h = texts.findIndex(t => t.startsWith("### Subheading"));
        const table = texts.findIndex(t => t.includes("|A|B|"));
        expect(h).toBeGreaterThanOrEqual(0);
        expect(table).toBeGreaterThan(h);
        // Conversely: the table's parent is the subheading, not the doc (why "direct children only" misses it)
        const parent = await sql<{ parent_id: string }>(
            `select parent_id from blocks where root_id='${docId}' and type='t'`,
        );
        const headerId = await sql<{ id: string }>(
            `select id from blocks where parent_id='${docId}' and type='h' limit 1`,
        );
        expect(parent[0]?.parent_id).toBe(headerId[0]?.id);
    });

    it("★ carrier paragraph inside list items is not duplicated (in real kernel an `i` contains a `p`)", async () => {
        const blocks = await getTaskBody(docId!);
        const texts = blocks.map(b => b.text);
        // Each todo line appears once; the plain-text carrier block must not render as body again
        expect(texts.filter(t => t.includes("Todo A"))).toHaveLength(1);
        expect(texts.filter(t => t.includes("Todo B"))).toHaveLength(1);
        // Also pin the shape: the one left must be markdown with `- [ ] ` prefix, not bare text
        expect(texts.find(t => t.includes("Todo A"))?.startsWith("- [ ] ")).toBe(true);
    });

    it("★ empty paragraph preserved (user-entered blank line)", async () => {
        const blocks = await getTaskBody(docId!);
        const titleNow = await firstInnerParagraph(docId!);
        expect(blocks.some(b => b.text.trim() === "" && b.id !== titleNow)).toBe(true);
    });
});
