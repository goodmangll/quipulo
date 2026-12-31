import { setTransport } from "@quipulo/siyuan-client/api/blocks";
/**
 * Regression tests for settings **file I/O**.
 *
 * Covers a root cause hit on device: `/api/file/getFile` returns the **raw file content**,
 * not a `{code,msg,data}` envelope. Reading it with `callKernel` threw for missing `code`,
 * which the "fall back to defaults on read error" handling swallowed, showing up as
 * "settings were saved but disappear on next open".
 */
import { afterEach, describe, expect, it } from "vitest";
import { loadSettings, pluginFilePath, readPluginJson } from "../../src/api/settings";
import { DEFAULT_SETTINGS } from "../../src/settings";

afterEach(() => {
    setTransport(() => {
        throw new Error("transport not injected");
    });
});

describe("readPluginJson normalizes raw file content responses", () => {
    it("bare object content (actual local behavior)", async () => {
        setTransport(async () => ({ hello: "world" } as never));
        expect(await readPluginJson("x.json", null)).toEqual({ hello: "world" });
    });

    it("bare string content is parsed too", async () => {
        setTransport(async () => "{\"a\":1}" as never);
        expect(await readPluginJson("x.json", null)).toEqual({ a: 1 });
    });

    it("wrapped in {code,data} is accepted too", async () => {
        setTransport(async () => ({ code: 0, data: { b: 2 } }));
        expect(await readPluginJson("x.json", null)).toEqual({ b: 2 });
    });

    it("missing file (undefined) → fallback", async () => {
        setTransport(async () => undefined);
        expect(await readPluginJson("x.json", { d: 1 })).toEqual({ d: 1 });
    });

    it("bad JSON → fallback, no throw", async () => {
        setTransport(async () => "{ this is not json" as never);
        expect(await readPluginJson("x.json", { d: 1 })).toEqual({ d: 1 });
    });

    it("request uses the plugin's own storage path", async () => {
        let seen = "";
        setTransport(async (url, data) => {
            seen = `${url} ${String((data as { path?: string })?.path ?? "")}`;
            return {} as never;
        });
        await readPluginJson("calendars.json", null);
        expect(seen).toContain("/api/file/getFile");
        expect(seen).toContain(pluginFilePath("calendars.json"));
    });
});

describe("loadSettings actually reads the file", () => {
    it("saved settings are read next time (no longer falls back to defaults)", async () => {
        setTransport(async () => ({ webhook: "https://a.com/h", inApp: false, desktop: true } as never));
        expect(await loadSettings()).toEqual({
            webhook: "https://a.com/h", inApp: false, desktop: true, taskNotebookId: "", taskParentDocId: "", agentAllowWrites: false,
        });
    });

    it("falls back to defaults when no file exists", async () => {
        setTransport(async () => undefined);
        expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
    });
});
