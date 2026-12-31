import { describe, expect, it } from "vitest";
import { notebookIconChar, notebookOptionLabel } from "../../src/views/notebookDisplay";

describe("notebook icon display", () => {
    it("hex code points to emoji; no icon returns empty", () => {
        expect(notebookIconChar("1f4e5")).toBe("📥");
        expect(notebookIconChar("1f4c8")).toBe("📈");
        expect(notebookIconChar("")).toBe("");
        expect(notebookIconChar(undefined)).toBe("");
        expect(notebookIconChar("not-an-icon")).toBe("");
    });
    it("display name includes icon; no icon uses name only", () => {
        expect(notebookOptionLabel({ name: "Inbox", icon: "1f4e5" })).toBe("📥 Inbox");
        expect(notebookOptionLabel({ name: "Inbox" })).toBe("Inbox");
    });
});
