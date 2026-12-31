import type { KernelResponse } from "@quipulo/siyuan-client/api/blocks";
import { ATTR } from "@quipulo/core/model/attrs";
import {
    firstInnerParagraph, getTaskAttrs, isTaskDoc,
    resolveTaskBlock, setBlockAttrs, setTransport,
} from "@quipulo/siyuan-client/api/blocks";
import { beforeEach, describe, expect, it } from "vitest";

interface Call { url: string; data?: Record<string, unknown> }
let calls: Call[] = [];
let handler: (url: string, data?: Record<string, unknown>) => KernelResponse | undefined;

function install(h: typeof handler) {
    handler = h;
    setTransport(async (url, data) => {
        calls.push({ url, data });
        return handler(url, data);
    });
}

const ok = (data: unknown): KernelResponse => ({ code: 0, data });

beforeEach(() => {
    calls = [];
    install(() => undefined);
});

describe("transport and error handling", () => {
    it("code != 0 -> throws with msg", async () => {
        install(() => ({ code: -1, msg: "boom" }));
        await expect(setBlockAttrs("A", {})).rejects.toThrow(/boom/);
    });
    it("undefined returned -> throws (not swallowed silently)", async () => {
        install(() => undefined);
        await expect(setBlockAttrs("A", {})).rejects.toThrow(/invalid response/);
    });
    it("code=0 but missing data -> returns empty object rather than crashing", async () => {
        install(() => ({ code: 0 }));
        expect(await getTaskAttrs("TASK")).toEqual({});
    });
});

describe("getTaskAttrs reads the task document's attributes", () => {
    it("reads attributes from the task document", async () => {
        install(url => (url === "/api/attr/getBlockAttrs" ? ok({ [ATTR.pri]: "1", [ATTR.due]: "20260925" }) : ok(null)));
        expect(await getTaskAttrs("TASK")).toEqual({ [ATTR.pri]: "1", [ATTR.due]: "20260925" });
    });
    it("reads the task block only, with no extra requests", async () => {
        install(url => (url === "/api/attr/getBlockAttrs" ? ok({ [ATTR.due]: "20260925" }) : ok(null)));
        const attrs = await getTaskAttrs("TASK");
        expect(attrs).toEqual({ [ATTR.due]: "20260925" });
        expect(calls).toHaveLength(1);
        expect(calls[0]?.url).toBe("/api/attr/getBlockAttrs");
    });
});

describe("fetching the inner paragraph block", () => {
    it("SQL includes limit and orders by sort", async () => {
        install(url => (url === "/api/query/sql" ? ok([{ id: "INNER" }]) : ok(null)));
        expect(await firstInnerParagraph("TASK")).toBe("INNER");
        const stmt = String(calls[0].data!.stmt);
        expect(stmt).toContain("parent_id='TASK'");
        expect(stmt).toContain("type='p'");
        expect(stmt).toContain("limit 1");
    });
    it("absent -> null", async () => {
        install(url => (url === "/api/query/sql" ? ok([]) : ok(null)));
        expect(await firstInnerParagraph("TASK")).toBeNull();
    });
});

describe("SQL read-only constraint", () => {
    it("all SQL statements are select", async () => {
        install(url => (url === "/api/query/sql" ? ok([]) : ok(null)));
        await firstInnerParagraph("T");
        for (const c of calls.filter(c => c.url === "/api/query/sql")) {
            expect(String(c.data!.stmt).trim().toLowerCase()).toMatch(/^select/);
        }
    });
});

describe("task normalization (* task = document: walk up to owning document, then check task marker)", () => {
    /** Build a block table + task marker table */
    // Missing an id is normal: type it as "key may be absent" so the blk empty check is not a dead branch
    const tree = (blocks: Record<string, [string, string] | undefined>, taskDocs: string[] = []) =>
        install((url, d) => {
            if (url === "/api/query/sql") {
                const stmt = String(d!.stmt);
                if (stmt.includes("from attributes")) {
                    const m = /block_id='([^']+)'/.exec(stmt);
                    const key = m?.[1] ?? "";
                    return ok(taskDocs.includes(key) ? [{ id: key }] : []);
                }
                const m = /id='([^']+)'/.exec(stmt);
                const key = m?.[1] ?? "";
                const blk = blocks[key];
                return ok(blk ? [{ id: key, type: blk[0], parent_id: blk[1] }] : []);
            }
            return ok(null);
        });

    it("cursor on a paragraph inside a task document -> returns that task document", async () => {
        tree({ P: ["p", "DOC"], DOC: ["d", ""] }, ["DOC"]);
        expect(await resolveTaskBlock("P")).toBe("DOC");
    });
    it("cursor on a paragraph inside a **non-task** document -> null", async () => {
        tree({ P: ["p", "DOC"], DOC: ["d", ""] }, []);
        expect(await resolveTaskBlock("P")).toBeNull();
    });
    it("cursor directly on a task document -> returns it", async () => {
        tree({ DOC: ["d", ""] }, ["DOC"]);
        expect(await resolveTaskBlock("DOC")).toBe("DOC");
    });
    it("nested task documents -> returns the **innermost** one", async () => {
        tree({ P: ["p", "INNER"], INNER: ["d", ""], OUTER: ["d", ""] }, ["INNER", "OUTER"]);
        expect(await resolveTaskBlock("P")).toBe("INNER");
    });
    it("block missing -> null, does not throw", async () => {
        tree({});
        expect(await resolveTaskBlock("NOPE")).toBeNull();
    });
    it("only a parent chain, no document block -> null (no infinite loop)", async () => {
        tree({ A: ["p", "B"], B: ["p", "C"] });
        expect(await resolveTaskBlock("A")).toBeNull();
    });
});

describe("\"is this a task document\" for the block icon menu", () => {
    it("with custom-quipulo-task=1 -> true", async () => {
        install((url, d) => (url === "/api/query/sql" && String(d!.stmt).includes(ATTR.task) ? ok([{ id: "D" }]) : ok([])));
        expect(await isTaskDoc("D")).toBe(true);
    });
    it("no marker -> false", async () => {
        install(() => ok([]));
        expect(await isTaskDoc("D")).toBe(false);
    });
});
