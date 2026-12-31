import type { GenerateDeps } from "@quipulo/core/generate";
import { ATTR } from "@quipulo/core/model/attrs";
import { zhI18n } from "@quipulo/i18n";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setTransport } from "../src/api/blocks";
import { buildGenerateDeps, renameTaskList, toggleTaskDone } from "../src/taskOps";

afterEach(() => {
    setTransport(() => { throw new Error("transport not set"); });
});

function stubKernel(attrs: Record<string, string>): void {
    let current = { ...attrs };
    setTransport(async (url, data) => {
        if (url === "/api/attr/getBlockAttrs") {
            return { code: 0, data: current };
        }
        if (url === "/api/attr/setBlockAttrs") {
            const patch = (data as { attrs?: Record<string, string> })?.attrs ?? {};
            current = { ...current, ...patch };
            return { code: 0, data: null };
        }
        if (url === "/api/query/sql") {
            return { code: 0, data: [] };
        }
        throw new Error(`unexpected ${url}`);
    });
}

function generateDeps(toast: (m: string) => void, createdId: string | null): GenerateDeps {
    return {
        now: () => new Date(2026, 9, 10, 12, 0),
        i18n: zhI18n,
        toast,
        readAttrs: async () => ({ [ATTR.task]: "1", [ATTR.due]: "20261010", [ATTR.repeat]: "FREQ=DAILY" }),
        readTitle: async () => "Recurring task",
        exportBody: async () => "",
        notebookOf: async () => "NB1",
        createDoc: async () => createdId,
        writeAttrs: async () => {},
    };
}

describe("toggleTaskDone · recurring task result", () => {
    it("returns the generated next task id so the host can surface it immediately", async () => {
        stubKernel({ [ATTR.task]: "1", [ATTR.due]: "20261010", [ATTR.repeat]: "FREQ=DAILY" });
        const toast = vi.fn();
        const r = await toggleTaskDone("T1", {
            now: () => new Date(2026, 9, 10, 12, 0),
            generateDeps: generateDeps(toast, "NEXT1"),
        });
        expect(r).toEqual({ ok: true, id: "NEXT1" });
        expect(toast).not.toHaveBeenCalled();
    });

    it("generation failure keeps completion successful and reports the failure via toast", async () => {
        stubKernel({ [ATTR.task]: "1", [ATTR.due]: "20261010", [ATTR.repeat]: "FREQ=DAILY" });
        const toast = vi.fn();
        const r = await toggleTaskDone("T1", {
            generateDeps: generateDeps(toast, null),
        });
        expect(r).toEqual({ ok: true });
        expect(toast).toHaveBeenCalledTimes(1);
        expect(String(toast.mock.calls[0]?.[0])).toContain("重复");
    });
});

describe("buildGenerateDeps · injectable failure toast", () => {
    it("passes the provided toast into GenerateDeps", () => {
        const toast = vi.fn();
        const deps = buildGenerateDeps(() => new Date(2026, 9, 10), zhI18n, toast);
        expect(deps.toast).toBe(toast);
        expect(deps.i18n).toBe(zhI18n);
    });
});

describe("renameTaskList · whole-list rewrite", () => {
    it("queries the old name with SQL escaping and rewrites every matching block", async () => {
        let sql = "";
        const writes: { id: string; attrs: Record<string, string> }[] = [];
        setTransport(async (url, data) => {
            if (url === "/api/query/sql") {
                sql = String((data as { stmt?: string })?.stmt ?? "");
                return { code: 0, data: [{ id: "A" }, { id: "B" }] };
            }
            if (url === "/api/attr/setBlockAttrs") {
                const args = data as { id: string; attrs: Record<string, string> };
                writes.push(args);
                return { code: 0, data: null };
            }
            throw new Error(`unexpected ${url}`);
        });

        await expect(renameTaskList("Work's", "Life's")).resolves.toBe(2);
        expect(sql).toContain(`name='${ATTR.list}'`);
        expect(sql).toContain("value='Work''s'");
        expect(writes.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
            { id: "A", attrs: { [ATTR.list]: "Life's" } },
            { id: "B", attrs: { [ATTR.list]: "Life's" } },
        ]);
    });

    it("no-op for the same name and rejects an empty target without touching the kernel", async () => {
        setTransport(() => { throw new Error("should not call kernel"); });
        await expect(renameTaskList("Work", " Work ")).resolves.toBe(0);
        await expect(renameTaskList("Work", "   ")).rejects.toThrow(/empty/i);
        await expect(renameTaskList("", "Work")).rejects.toThrow(/empty/i);
    });

    it("reports tasks whose rollback also failed instead of claiming a clean failure", async () => {
        setTransport(async (url, data) => {
            if (url === "/api/query/sql") {
                return { code: 0, data: [{ id: "A" }, { id: "B" }, { id: "C" }] };
            }
            if (url === "/api/attr/setBlockAttrs") {
                const args = data as { id: string; attrs: Record<string, string> };
                const next = args.attrs[ATTR.list];
                if (args.id === "B" && next === "New") {
                    return { code: 1, msg: "boom" };
                }
                if (args.id === "A" && next === "Old") {
                    return { code: 1, msg: "rollback boom" };
                }
                return { code: 0, data: null };
            }
            throw new Error(`unexpected ${url}`);
        });

        await expect(renameTaskList("Old", "New")).rejects.toThrow(/remain as "New".*A/);
    });

    it("rolls back already-renamed tasks when any write fails", async () => {
        const state = new Map([["A", "Old"], ["B", "Old"], ["C", "Old"]]);
        setTransport(async (url, data) => {
            if (url === "/api/query/sql") {
                return { code: 0, data: [{ id: "A" }, { id: "B" }, { id: "C" }] };
            }
            if (url === "/api/attr/setBlockAttrs") {
                const args = data as { id: string; attrs: Record<string, string> };
                const next = args.attrs[ATTR.list];
                if (args.id === "B" && next === "New") {
                    return { code: 1, msg: "boom" };
                }
                state.set(args.id, next);
                return { code: 0, data: null };
            }
            throw new Error(`unexpected ${url}`);
        });

        await expect(renameTaskList("Old", "New")).rejects.toThrow(/boom/);
        expect([...state.values()]).toEqual(["Old", "Old", "Old"]);
    });
});
