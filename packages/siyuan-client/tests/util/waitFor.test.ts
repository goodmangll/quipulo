import { waitFor } from "@quipulo/siyuan-client/util/waitFor";
import { describe, expect, it, vi } from "vitest";

describe("WF bounded polling (SiYuan attribute writes are not immediately visible to SQL; wait for visibility)", () => {
    it("satisfied on first try -> returns immediately, no extra wait", async () => {
        const fn = vi.fn(async () => 1);
        expect(await waitFor(fn, v => v === 1, { timeoutMs: 500 })).toBe(1);
        expect(fn).toHaveBeenCalledTimes(1);
    });

    it("satisfied on 3rd try -> retries until satisfied", async () => {
        let n = 0;
        const fn = async () => { n += 1; return n; };
        expect(await waitFor(fn, v => v >= 3, { timeoutMs: 2000, intervalMs: 10 })).toBe(3);
        expect(n).toBe(3);
    });

    it("timeout -> returns last value, **does not throw** (the write already succeeded; callers must not blow up)", async () => {
        const fn = async () => "old";
        const got = await waitFor(fn, v => v === "new", { timeoutMs: 120, intervalMs: 20 });
        expect(got).toBe("old");
    });

    it("retries when fn throws (queries may fail transiently)", async () => {
        let n = 0;
        const fn = async () => { n += 1; if (n < 2) throw new Error("boom"); return "ok"; };
        expect(await waitFor(fn, v => v === "ok", { timeoutMs: 1000, intervalMs: 10 })).toBe("ok");
    });

    it("always throwing -> returns null, does not propagate the exception", async () => {
        const fn = async (): Promise<string> => { throw new Error("always fails"); };
        expect(await waitFor(fn, v => v === "x", { timeoutMs: 100, intervalMs: 10 })).toBeNull();
    });
});
