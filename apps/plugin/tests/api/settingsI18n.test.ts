// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { PluginFileError, saveSettings, writePluginJson } from "../../src/api/settings";
import { DEFAULT_SETTINGS } from "../../src/settings";

afterEach(() => { vi.unstubAllGlobals(); });

function mockPut(code: number, msg?: string): void {
    vi.stubGlobal("fetch", vi.fn(async () => ({
        json: async () => ({ code, msg }),
    })));
}

describe("structured file write errors", () => {
    it("writePluginJson failure throws PluginFileError(code=write-failed) and keeps detail", async () => {
        mockPut(-1, "disk full");
        const err = await writePluginJson("x.json", { a: 1 }).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(PluginFileError);
        expect(err).toMatchObject({ code: "write-failed", detail: "disk full" });
    });

    it("saveSettings failure throws PluginFileError(code=save-failed)", async () => {
        mockPut(-1, "io error");
        const err = await saveSettings({ ...DEFAULT_SETTINGS }).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(PluginFileError);
        expect(err).toMatchObject({ code: "save-failed", detail: "io error" });
    });

    it("success does not throw", async () => {
        mockPut(0);
        await expect(saveSettings({ ...DEFAULT_SETTINGS })).resolves.toBeUndefined();
    });
});
