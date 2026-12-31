/**
 * Fix for "added but content missing" — shared pure logic.
 *
 * Root cause (measured): SiYuan SQL index takes 2.5–4s to become visible, while submit reads notes back **only once** →
 * user sees nothing. Countermeasure here is **optimistic display + bounded read-back convergence**.
 *
 * These cases cover the pure-function layer (`notes.ts`) with deterministic inputs and fake clocks
 * (e.g. "appears on round 3"); no component rendering is involved.
 */

import { hasText, optimisticAppend, PENDING_PREFIX, readBackUntil } from "@quipulo/ui/app/notes";
import { describe, expect, it, vi } from "vitest";

const body = (texts: string[]): { id: string; text: string }[] => texts.map((t, i) => ({ id: `b${i}`, text: t }));

describe("optimistic display: visible immediately after submit", () => {
    it("appends to end with a temporary id prefixed pending-", () => {
        const before = body(["First paragraph"]);
        const after = optimisticAppend(before, "Just-written note", `${PENDING_PREFIX}1`);
        expect(after.map(b => b.text)).toEqual(["First paragraph", "Just-written note"]);
        expect(after[1].id.startsWith(PENDING_PREFIX)).toBe(true);
    });

    it("does not mutate input (pure function) — component relies on setState changing references", () => {
        const before = body(["a"]);
        optimisticAppend(before, "b", `${PENDING_PREFIX}1`);
        expect(before).toHaveLength(1);
    });

    it("blank content does not create an empty note", () => {
        expect(optimisticAppend(body(["a"]), "   ", `${PENDING_PREFIX}1`)).toHaveLength(1);
    });
});

describe("remote text detection: hasText", () => {
    it("hasText uses substring match — a paragraph containing extra content still matches", () => {
        // ★ added via mutation testing: originally only trailing whitespace was tested, and implementation already called trim(),
        //   so changing `includes` to strict equality `===` still passed (test could not bite implementation).
        //   Real criterion: paragraph matches even with **other content inside** (kernel markdown round-trip adds things).
        expect(hasText(body(["prefix Just-written note suffix"]), "Just-written note")).toBe(true);
        expect(hasText(body(["Just-written note\n"]), "Just-written note")).toBe(true);
        expect(hasText(body(["other"]), "Just-written note")).toBe(false);
        expect(hasText(body(["a"]), "  ")).toBe(false);
    });
});

describe("bounded read-back: wait when kernel is slow, don't leave UI empty", () => {
    it("appears on third round → ok=true (exactly the shape of 2.5–4s index delay)", async () => {
        vi.useFakeTimers();
        let n = 0;
        const read = async (): Promise<string[]> => {
            n++;
            return n < 3 ? ["old"] : ["old", "new"];
        };
        const p = readBackUntil(read, v => v.includes("new"), { timeoutMs: 8000, intervalMs: 800 });
        await vi.advanceTimersByTimeAsync(5000);
        const r = await p;
        vi.useRealTimers();
        expect(r.ok).toBe(true);
        expect(r.attempts).toBe(3);
        expect(r.value).toEqual(["old", "new"]);
    });

    it("never appears → ok=false, but returns last value read (caller keeps optimistic item)", async () => {
        vi.useFakeTimers();
        const read = async (): Promise<string[]> => ["old"];
        const p = readBackUntil(read, v => v.includes("new"), { timeoutMs: 2400, intervalMs: 800 });
        await vi.advanceTimersByTimeAsync(4000);
        const r = await p;
        vi.useRealTimers();
        expect(r.ok).toBe(false);
        expect(r.value).toEqual(["old"]);
        expect(r.attempts).toBeGreaterThanOrEqual(2);
    });

    it("read failure does not count as failure: keep retrying across kernel restart/network blips", async () => {
        vi.useFakeTimers();
        let n = 0;
        const read = async (): Promise<string[]> => {
            n++;
            if (n === 1) {
                throw new Error("Kernel just restarted");
            }
            return ["new"];
        };
        const p = readBackUntil(read, v => v.includes("new"), { timeoutMs: 8000, intervalMs: 800 });
        await vi.advanceTimersByTimeAsync(3000);
        const r = await p;
        vi.useRealTimers();
        expect(r.ok).toBe(true);
        expect(r.attempts).toBe(2);
    });

    it("satisfied on first round → reads only once (no wasted waiting when already fine)", async () => {
        const read = vi.fn(async () => ["new"]);
        const r = await readBackUntil(read, v => v.includes("new"));
        expect(r.ok).toBe(true);
        expect(read).toHaveBeenCalledTimes(1);
    });
});
