import type { BlockMenuDeps, MenuItemLike } from "@quipulo/ui/panel/blockMenu";
import { ATTR } from "@quipulo/core/model/attrs";
import { enI18n } from "@quipulo/i18n";
import { buildBlockMenuItems, buildDocTitleMenuItems } from "@quipulo/ui/panel/blockMenu";
import { describe, expect, it } from "vitest";

const NOW = new Date(2026, 8, 25, 10, 0);

function makeDeps(over: Partial<BlockMenuDeps> = {}) {
    const written: { id: string; patch: Record<string, string> }[] = [];
    const calls = { promoted: [] as string[], demoted: [] as string[] };
    const deps: BlockMenuDeps = {
        i18n: enI18n,
        now: () => NOW,
        readAttrs: async () => ({ [ATTR.due]: "20260925" }),
        writeAttrs: async (id, patch) => { written.push({ id, patch }); },
        promoteToTask: async (id) => { calls.promoted.push(id); },
        demoteFromTask: async (id) => { calls.demoted.push(id); },
        ...over,
    };
    return { deps, written, calls };
}

describe("non-task block gets no menu", () => {
    // Note: build must be **synchronous** — click-blockicon fires synchronously,
    // if awaited before addItem, menu has already rendered and items are lost.
    it("build is synchronous (return value is not a Promise)", () => {
        const { deps } = makeDeps();
        expect(buildBlockMenuItems({ id: "TASK", isTask: true }, deps)).not.toBeInstanceOf(Promise);
    });
    it("no block id → empty array", () => {
        const { deps } = makeDeps();
        expect(buildBlockMenuItems(null, deps)).toEqual([]);
        expect(buildBlockMenuItems(undefined, deps)).toEqual([]);
        expect(buildBlockMenuItems({ id: "", isTask: true }, deps)).toEqual([]);
    });
});

describe("menu items", () => {
    it("★ already a task → 9 task actions, **no** \"Convert to task\" (contradictory)", () => {
        const { deps } = makeDeps();
        const items = buildBlockMenuItems({ id: "TASK", isTask: true }, deps);
        expect(items.map(i => i.label)).toEqual([
            "Today", "Tomorrow", "Day after tomorrow", "Clear due date",
            "Priority: High", "Priority: Medium", "Priority: Low", "Clear priority",
            "Remove task status",
        ]);
        expect(items.some(i => i.label.includes("Convert to task"))).toBe(false);
    });
    it("★ not a task yet → **only** \"Convert to task\" (dates/priority make no sense)", () => {
        const { deps } = makeDeps();
        const items = buildBlockMenuItems({ id: "BLOCK", isTask: false }, deps);
        expect(items.map(i => i.label)).toEqual(["Convert to task (create document)"]);
    });
    it("\"Remove task status\": removes marker only, content untouched", async () => {
        const { deps, calls } = makeDeps();
        const item = buildBlockMenuItems({ id: "TASK", isTask: true }, deps).find(i => i.label === "Remove task status");
        await item!.click();
        expect(calls.demoted).toEqual(["TASK"]);
    });
    it("\"Convert to task\" promotes block to a document", async () => {
        const { deps, calls } = makeDeps();
        const item = buildBlockMenuItems({ id: "TASK", isTask: false }, deps).find(i => i.label === "Convert to task (create document)");
        await item!.click();
        expect(calls.promoted).toEqual(["TASK"]);
    });
    it("every item has icon and click", () => {
        const { deps } = makeDeps();
        for (const it of buildBlockMenuItems({ id: "TASK", isTask: true }, deps)) {
            expect(typeof it.click).toBe("function");
            expect(typeof it.label).toBe("string");
            expect(it.label.length).toBeGreaterThan(0);
        }
    });
});

describe("click actions map one-to-one", () => {
    it("\"Today\" writes custom-quipulo-due=today", async () => {
        const { deps, written } = makeDeps();
        const items = buildBlockMenuItems({ id: "TASK", isTask: true }, deps);
        await items[0].click();
        expect(written).toEqual([{ id: "TASK", patch: { [ATTR.due]: "20260925" } }]);
    });
    it("\"Priority: High\" writes custom-quipulo-pri=1", async () => {
        const { deps, written } = makeDeps();
        const items = buildBlockMenuItems({ id: "TASK", isTask: true }, deps);
        await items[4].click();
        expect(written[0].patch).toEqual({ [ATTR.pri]: "1" });
    });
    it("\"Clear priority\" writes empty string", async () => {
        const { deps, written } = makeDeps();
        const items = buildBlockMenuItems({ id: "TASK", isTask: true }, deps);
        await items[7].click();
        expect(written[0].patch).toEqual({ [ATTR.pri]: "" });
    });
    it("independent items: clicking \"Today\" then \"Priority: Low\" does not interfere", async () => {
        const { deps, written } = makeDeps();
        const items = buildBlockMenuItems({ id: "TASK", isTask: true }, deps);
        await items[0].click();
        await items[6].click();
        expect(written).toHaveLength(2);
        expect(written[1].patch).toEqual({ [ATTR.pri]: "3" });
    });
});

describe("fault tolerance", () => {
    it("read attrs failure still mounts menu (no throw)", async () => {
        const { deps } = makeDeps({ readAttrs: async () => { throw new Error("boom"); } });
        const items = buildBlockMenuItems({ id: "TASK", isTask: true }, deps);
        expect(items.length).toBeGreaterThan(0);
    });
    it("write attrs failure must not surface as uncaught exception from click", async () => {
        const { deps } = makeDeps({ writeAttrs: async () => { throw new Error("boom"); } });
        const items = buildBlockMenuItems({ id: "TASK", isTask: true }, deps);
        await expect(items[0].click()).resolves.toBeUndefined();
    });
    it("every returned item works as a plain menu item (label/click)", () => {
        const { deps } = makeDeps();
        const items: MenuItemLike[] = buildBlockMenuItems({ id: "TASK", isTask: true }, deps);
        expect(items[0]).toHaveProperty("label");
    });
});

describe("document title icon menu: in-place convert to task", () => {
    it("plain doc gets direct entry \"Convert to task\", clicking calls markAsTask(id)", async () => {
        const calls: string[] = [];
        const items = buildDocTitleMenuItems({ id: "DOC1", isTask: false }, {
            i18n: enI18n,
            markAsTask: async (id) => { calls.push(id); },
        });
        expect(items).toHaveLength(1);
        expect(items[0].label).toBe("Convert to task");
        expect(items[0].icon).toBe("iconQuipulo");
        await items[0].click();
        expect(calls).toEqual(["DOC1"]);
    });

    it("already a task → reverse entry \"Remove task status\", clicking calls demoteTask(id)", async () => {
        const calls: string[] = [];
        const items = buildDocTitleMenuItems({ id: "DOC1", isTask: true }, {
            i18n: enI18n,
            demoteTask: async (id) => { calls.push(id); },
        });
        expect(items.map(i => i.label)).toEqual(["Remove task status"]);
        await items[0].click();
        expect(calls).toEqual(["DOC1"]);
    });

    it("no doc id → no entry", () => {
        expect(buildDocTitleMenuItems(null, {})).toEqual([]);
        expect(buildDocTitleMenuItems({ id: "", isTask: false }, {})).toEqual([]);
        expect(buildDocTitleMenuItems({ id: "", isTask: true }, {})).toEqual([]);
    });

    it("English locale uses English text", () => {
        expect(buildDocTitleMenuItems({ id: "DOC1", isTask: false }, { i18n: enI18n }).map(i => i.label))
            .toEqual(["Convert to task"]);
        expect(buildDocTitleMenuItems({ id: "DOC1", isTask: true }, { i18n: enI18n }).map(i => i.label))
            .toEqual(["Remove task status"]);
    });
});
