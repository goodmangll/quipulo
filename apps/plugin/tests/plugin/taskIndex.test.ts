import { describe, expect, it, vi } from "vitest";
import { createTaskIndex } from "../../src/plugin/taskIndex";

describe("TaskIndex · synchronous check for the block-icon menu", () => {
    it("can query synchronously after refresh", async () => {
        const idx = createTaskIndex({ load: async () => ["a", "b"] });
        await idx.refresh();
        expect(idx.has("a")).toBe(true);
        expect(idx.has("b")).toBe(true);
        expect(idx.has("c")).toBe(false);
    });

    it("null / undefined / empty string are always false (no throw)", async () => {
        const idx = createTaskIndex({ load: async () => [] });
        await idx.refresh();
        expect(idx.has(null)).toBe(false);
        expect(idx.has(undefined)).toBe(false);
        expect(idx.has("")).toBe(false);
    });

    it("refresh replaces everything, doesn't accumulate (otherwise demoted ones linger)", async () => {
        let list = ["a", "b"];
        const idx = createTaskIndex({ load: async () => list });
        await idx.refresh();
        list = ["b"];
        await idx.refresh();
        expect(idx.has("a")).toBe(false);
        expect(idx.has("b")).toBe(true);
    });

    it("remember / forget update in place (after changing a marker, saves a query)", async () => {
        const idx = createTaskIndex({ load: async () => [] });
        await idx.refresh();
        idx.remember("x");
        expect(idx.has("x")).toBe(true);
        idx.forget("x");
        expect(idx.has("x")).toBe(false);
    });

    it("load failure doesn't throw or clear existing content (menu should be stale rather than gone)", async () => {
        let fail = false;
        const onError = vi.fn();
        const idx = createTaskIndex({
            load: async () => {
                if (fail) {
                    throw new Error("network exploded");
                }
                return ["a"];
            },
            onError,
        });
        await idx.refresh();
        fail = true;
        await idx.refresh();
        expect(idx.has("a")).toBe(true);
        expect(onError).toHaveBeenCalledTimes(1);
    });
});
