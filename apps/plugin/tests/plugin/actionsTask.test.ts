import { ATTR } from "@quipulo/core/model/attrs";
import { setTransport } from "@quipulo/siyuan-client/api/blocks";
import { afterEach, describe, expect, it } from "vitest";
import { demoteDocumentFromTask, markDocumentAsTask } from "../../src/plugin/actions";

afterEach(() => {
    setTransport(() => { throw new Error("transport not set"); });
});

describe("markDocumentAsTask: promote in place", () => {
    it("writes only custom-quipulo-task=1 on the current document, no create/move/delete", async () => {
        const urls: string[] = [];
        const writes: Record<string, string>[] = [];
        setTransport(async (url, data) => {
            urls.push(url);
            if (url === "/api/attr/setBlockAttrs") {
                writes.push((data as { attrs?: Record<string, string> })?.attrs ?? {});
                return { code: 0, data: null };
            }
            if (url === "/api/attr/getBlockAttrs") {
                return { code: 0, data: { [ATTR.task]: "1" } };
            }
            throw new Error(`unexpected ${url}`);
        });
        const r = await markDocumentAsTask("DOC1");
        expect(r).toEqual({ ok: true, id: "DOC1" });
        expect(writes).toEqual([{ [ATTR.task]: "1" }]);
        expect(urls).not.toContain("/api/filetree/createDocWithMd");
        expect(urls).not.toContain("/api/filetree/moveDocsByID");
        expect(urls).not.toContain("/api/filetree/removeDocByID");
    });

    it("demoteDocumentFromTask: clears only the task marker, doesn't delete the document", async () => {
        const writes: Record<string, string>[] = [];
        setTransport(async (url, data) => {
            if (url === "/api/attr/setBlockAttrs") {
                writes.push((data as { attrs?: Record<string, string> })?.attrs ?? {});
                return { code: 0, data: null };
            }
            if (url === "/api/attr/getBlockAttrs") {
                return { code: 0, data: {} };
            }
            throw new Error(`unexpected ${url}`);
        });
        const r = await demoteDocumentFromTask("DOC1");
        expect(r).toEqual({ ok: true, id: "DOC1" });
        expect(writes).toEqual([{ [ATTR.task]: "" }]);
    });
});
