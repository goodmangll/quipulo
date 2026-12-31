import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, normalizeSettings, parseSettings } from "../src/settings";

describe("settings parsing (bad data must not crash the plugin)", () => {
    it("empty content → defaults", () => {
        expect(parseSettings("")).toEqual(DEFAULT_SETTINGS);
        expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    });
    it("bad JSON → defaults, no throw", () => {
        expect(parseSettings("{ this is not json")).toEqual(DEFAULT_SETTINGS);
    });
    it("missing fields → filled with defaults", () => {
        expect(parseSettings("{\"webhook\":\"https://a.com/h\"}")).toEqual({
            webhook: "https://a.com/h", inApp: true, desktop: false, taskNotebookId: "", taskParentDocId: "", agentAllowWrites: false,
        });
    });
    it("wrong types → fall back to defaults (string not used as boolean)", () => {
        expect(normalizeSettings({ inApp: "yes", desktop: 1, webhook: 42 })).toEqual(DEFAULT_SETTINGS);
    });
    it("webhook is trimmed", () => {
        expect(normalizeSettings({ webhook: "  https://a.com/h  " }).webhook).toBe("https://a.com/h");
    });
    it("default task notebook id is trimmed; wrong type falls back to empty string", () => {
        expect(normalizeSettings({ taskNotebookId: "  nb-1  " }).taskNotebookId).toBe("nb-1");
        expect(normalizeSettings({ taskNotebookId: 123 }).taskNotebookId).toBe("");
        expect(normalizeSettings({ taskParentDocId: "  doc-1  " }).taskParentDocId).toBe("doc-1");
        expect(normalizeSettings({ taskParentDocId: 123 }).taskParentDocId).toBe("");
    });
    it("agentAllowWrites defaults off and accepts only a real boolean", () => {
        expect(DEFAULT_SETTINGS.agentAllowWrites).toBe(false);
        expect(normalizeSettings({}).agentAllowWrites).toBe(false);
        expect(normalizeSettings({ agentAllowWrites: true }).agentAllowWrites).toBe(true);
        expect(normalizeSettings({ agentAllowWrites: "true" }).agentAllowWrites).toBe(false);
        expect(normalizeSettings({ agentAllowWrites: 1 }).agentAllowWrites).toBe(false);
    });
});
