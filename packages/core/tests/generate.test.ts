import type { GenerateDeps } from "../src/generate";
import { createCoreI18n } from "@quipulo/i18n/core";
import { describe, expect, it } from "vitest";
import { composeBody, generateNextRepeat } from "../src/generate";
import { ATTR } from "../src/model/attrs";

const NOW = new Date(2026, 8, 25, 18, 0); // 2026-09-25 Friday

function makeDeps(attrs: Record<string, string>, over: Partial<GenerateDeps> = {}) {
    const created: { notebook: string; title: string; markdown: string }[] = [];
    const written: { id: string; patch: Record<string, string> }[] = [];
    const toasts: string[] = [];
    const errors: string[] = [];
    const deps: GenerateDeps = {
        now: () => NOW,
        readAttrs: async () => attrs,
        readTitle: async () => "Write report",
        exportBody: async () => "---\ntitle: Write report\n---\n\n# Write report\n\nBody content\n",
        notebookOf: async () => "NB1",
        createDoc: async (notebook, title, markdown) => {
            created.push({ notebook, title, markdown });
            return "NEW1";
        },
        writeAttrs: async (id, patch) => { written.push({ id, patch }); },
        i18n: createCoreI18n("en_US"),
        toast: m => toasts.push(m),
        onError: m => errors.push(m),
        ...over,
    };
    return { deps, created, written, toasts, errors };
}

const base = {
    [ATTR.task]: "1",
    [ATTR.due]: "20260925",
    [ATTR.repeat]: "FREQ=DAILY",
    [ATTR.remind]: "202609230900",
    [ATTR.list]: "work",
    [ATTR.pri]: "1",
};

describe("body composition (* task=document)", () => {
    it("**does not write # title** — the title comes from the path; writing it becomes the first body block", () => {
        expect(composeBody("Write report", "Body content")).toBe("Body content\n");
    });
    it("frontmatter and auto-added title in the exported body are stripped", () => {
        const raw = "---\ntitle: Write report\n---\n\n# Write report\n\nReal body\n";
        expect(composeBody("Write report", raw)).toBe("Real body\n");
    });
    it("no body -> empty string (does not force a title)", () => {
        expect(composeBody("Write report", "")).toBe("");
    });
});

describe("cases where nothing is generated", () => {
    it("no repeat -> nothing generated", async () => {
        const { deps, created } = makeDeps({ [ATTR.due]: "20260925" });
        expect(await generateNextRepeat("T", deps)).toBeNull();
        expect(created).toHaveLength(0);
    });
    it("COUNT exhausted -> nothing generated, shows a toast", async () => {
        const { deps, created, toasts } = makeDeps({ [ATTR.due]: "20260925", [ATTR.repeat]: "FREQ=DAILY;COUNT=0" });
        expect(await generateNextRepeat("T", deps)).toBeNull();
        expect(created).toHaveLength(0);
        expect(toasts[0]).toContain("Recurrence finished");
    });
    it("notebook not found -> nothing generated, reports an error (never silently drops elsewhere)", async () => {
        const { deps, created, toasts, errors } = makeDeps(base, { notebookOf: async () => null });
        expect(await generateNextRepeat("T", deps)).toBeNull();
        expect(created).toHaveLength(0);
        expect(toasts[0]).toContain("Cannot find the task");
        expect(errors).toEqual(["task notebook is unavailable"]);
    });
    it("document creation fails -> shows a toast, writes no attributes", async () => {
        const { deps, written, toasts, errors } = makeDeps(base, { createDoc: async () => null });
        expect(await generateNextRepeat("T", deps)).toBeNull();
        expect(written).toHaveLength(0);
        expect(toasts[0]).toContain("Failed to generate the recurring task");
        expect(errors).toEqual(["creating the next task document returned no id"]);
    });
    it("thrown error -> reported via onError and toast, returns null", async () => {
        const { deps, errors, toasts } = makeDeps(base, { createDoc: async () => { throw new Error("disk full"); } });
        expect(await generateNextRepeat("T", deps)).toBeNull();
        expect(errors).toEqual(["disk full"]);
        expect(toasts.some(t => t.includes("disk full"))).toBe(true);
    });
});

describe("normal generation", () => {
    it("creates a new document in the same notebook with the same title", async () => {
        const { deps, created } = makeDeps(base);
        await generateNextRepeat("T", deps);
        expect(created).toHaveLength(1);
        expect(created[0].notebook).toBe("NB1");
        expect(created[0].title).toBe("Write report");
        expect(created[0].markdown).toContain("Body content");
        // No # title may appear again
        expect(created[0].markdown).not.toContain("# Write report");
    });
    it("**frontmatter must not be carried over**", async () => {
        const { deps, created } = makeDeps(base);
        await generateNextRepeat("T", deps);
        expect(created[0].markdown).not.toContain("title: Write report");
        expect(created[0].markdown).not.toContain("---");
    });
    it("new document is marked as a task and recomputes due/remind/repeat/list/pri", async () => {
        const { deps, written } = makeDeps(base);
        await generateNextRepeat("T", deps);
        expect(written).toHaveLength(1);
        const p = written[0].patch;
        expect(p[ATTR.task]).toBe("1");
        expect(p[ATTR.due]).toBe("20260926");
        expect(p[ATTR.remind]).toBe("202609240900");
        expect(p[ATTR.repeat]).toBe("FREQ=DAILY");
        expect(p[ATTR.list]).toBe("work");
        expect(p[ATTR.pri]).toBe("1");
    });
    it("does not inherit done / abandoned / spent", async () => {
        const { deps, written } = makeDeps({
            ...base, [ATTR.done]: "202609251800", [ATTR.abandoned]: "1", [ATTR.spent]: "3",
        });
        await generateNextRepeat("T", deps);
        const p = written[0].patch;
        expect(p).not.toHaveProperty(ATTR.done);
        expect(p).not.toHaveProperty(ATTR.abandoned);
        expect(p).not.toHaveProperty(ATTR.spent);
    });
    it("writes no extra keys when list/pri are absent", async () => {
        const { deps, written } = makeDeps({ [ATTR.due]: "20260925", [ATTR.repeat]: "FREQ=DAILY" });
        await generateNextRepeat("T", deps);
        const p = written[0].patch;
        expect(p).not.toHaveProperty(ATTR.list);
        expect(p).not.toHaveProperty(ATTR.pri);
    });
});

describe("repeat metadata preservation", () => {
    it("keeps repeatFrom and native tags on the generated instance", async () => {
        const { deps, written } = makeDeps({
            ...base, [ATTR.repeatFrom]: "done", tags: "work,quarter",
        });
        await generateNextRepeat("T", deps);
        expect(written[0].patch[ATTR.repeatFrom]).toBe("done");
        expect(written[0].patch.tags).toBe("work,quarter");
    });
});

describe("repeatFrom=done", () => {
    it("recurs from completion date, not due date", async () => {
        const { deps, written } = makeDeps({
            [ATTR.due]: "20260901", [ATTR.repeat]: "FREQ=DAILY", [ATTR.repeatFrom]: "done",
        });
        await generateNextRepeat("T", deps);
        expect(written[0].patch[ATTR.due]).toBe("20260926");
    });
});
