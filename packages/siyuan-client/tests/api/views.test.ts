import type { KernelResponse } from "@quipulo/siyuan-client/api/blocks";
import { ATTR } from "@quipulo/core/model/attrs";
import { setTransport } from "@quipulo/siyuan-client/api/blocks";
import { childTaskProgress, childTasksOf, createSubTask } from "@quipulo/siyuan-client/api/views";
import { afterEach, describe, expect, it } from "vitest";

interface Call { url: string; data?: Record<string, unknown> }
let calls: Call[] = [];

const ok = (data: unknown): KernelResponse => ({ code: 0, data });

afterEach(() => {
    setTransport(() => { throw new Error("transport reset"); });
});

function install(handler: (url: string, data?: Record<string, unknown>) => KernelResponse | undefined): void {
    calls = [];
    setTransport(async (url, data) => {
        calls.push({ url, data });
        const res = handler(url, data);
        if (!res) {
            throw new Error(`unexpected request ${url}`);
        }
        return res;
    });
}

describe("subtask hpath queries are SQL-escaped", () => {
    it("escapes quotes and LIKE wildcards, and filters only direct children", async () => {
        let query = 0;
        install((url) => {
            if (url !== "/api/query/sql") {
                return undefined;
            }
            query += 1;
            if (query === 1) {
                return ok([{ hpath: "/Bob's_plan" }]);
            }
            return ok([
                { id: "C1", hpath: "/Bob's_plan/Child", title: "Child" },
                { id: "C2", hpath: "/Bob's_plan/Child/Deep", title: "Deep" },
            ]);
        });
        expect(await childTasksOf("P1")).toEqual([{ id: "C1", title: "Child" }]);
        const stmt = String(calls[1]?.data?.stmt ?? "");
        expect(stmt).toContain("like '/Bob''s\\_plan/%' escape '\\'");
        expect(stmt).toContain("custom-quipulo-abandoned");
    });

    it("escapes percent wildcards in the parent path", async () => {
        let query = 0;
        install((url) => {
            if (url !== "/api/query/sql") return undefined;
            query += 1;
            return ok(query === 1 ? [{ hpath: "/100%_done" }] : []);
        });
        await childTasksOf("P1");
        expect(String(calls[1]?.data?.stmt ?? "")).toContain("like '/100\\%\\_done/%' escape '\\'");
    });

    it("childTaskProgress uses the same escaped prefix", async () => {
        let query = 0;
        install((url) => {
            if (url !== "/api/query/sql") {
                return undefined;
            }
            query += 1;
            return ok(query === 1 ? [{ hpath: "/A_B" }] : [{ hpath: "/A_B/child", done: "202610101200" }]);
        });
        expect(await childTaskProgress("P1")).toEqual({ done: 1, total: 1 });
        expect(String(calls[1]?.data?.stmt ?? "")).toContain("like '/A\\_B/%' escape '\\'");
    });
});

describe("createSubTask", () => {
    it("uses docInfoOf (not SQL) to find the parent notebook and waits for the child to index", async () => {
        let childSql = 0;
        install((url, data) => {
            if (url === "/api/block/getBlockInfo") {
                return ok({ box: "NB1", path: "/Parent", rootTitle: "Parent" });
            }
            if (url === "/api/filetree/createDocWithMd") {
                return ok("NEWID");
            }
            if (url === "/api/filetree/moveDocsByID") {
                return ok(null);
            }
            if (url === "/api/attr/setBlockAttrs") {
                return ok(null);
            }
            if (url === "/api/attr/getBlockAttrs") {
                return ok({ [ATTR.task]: "1" });
            }
            if (url === "/api/query/sql") {
                const stmt = String(data?.stmt ?? "");
                if (stmt.includes("select hpath from blocks where id='P1'")) {
                    return ok([{ hpath: "/Parent" }]);
                }
                childSql += 1;
                if (childSql === 1) {
                    return ok([]);
                }
                return ok([{ id: "NEWID", hpath: "/Parent/Sub", title: "Sub" }]);
            }
            throw new Error(`unexpected ${url} ${JSON.stringify(data)}`);
        });
        await expect(createSubTask("P1", "Sub", { [ATTR.task]: "1" })).resolves.toBe("NEWID");
        expect(calls.some(c => c.url === "/api/block/getBlockInfo")).toBe(true);
        expect(calls.some(c => c.url === "/api/query/sql" && String(c.data?.stmt).includes("select box"))).toBe(false);
        expect(childSql).toBeGreaterThanOrEqual(2);
    });
});
