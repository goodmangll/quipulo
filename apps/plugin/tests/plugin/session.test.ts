import type { SessionDeps } from "../../src/plugin/session";
import { enI18n } from "@quipulo/i18n";
import { describe, expect, it, vi } from "vitest";
import { createSession } from "../../src/plugin/session";

function deps(over: Partial<SessionDeps> = {}): SessionDeps {
    return {
        openTab: vi.fn(),
        pluginName: () => "siyuan-plugin-quipulo",
        findTab: () => null,
        tabType: "quipuloTab",
        tabTitle: "Tasks",
        tabIcon: "iconQuipulo",
        rawCaret: () => "block-A",
        resolveTask: async (id: string) => id,
        toast: vi.fn(),
        ...over,
    };
}

describe("EditorSession · current task", () => {
    it("follows the caret (normalizes block to task document)", async () => {
        const d = deps({ rawCaret: () => "para-1", resolveTask: async () => "doc-1" });
        const s = createSession(d);
        expect(await s.currentBlockId()).toBe("doc-1");
    });

    it("no caret → null, no throw (missing caret shouldn't crash the caller)", async () => {
        const d = deps({ rawCaret: () => null });
        const s = createSession(d);
        expect(await s.currentBlockId()).toBeNull();
    });
});

describe("EditorSession · never open a second task tab", () => {
    it("task tab already open elsewhere → switch to it, don't open another", () => {
        const activate = vi.fn();
        const d = deps({ findTab: () => ({ activate }) });
        const s = createSession(d);
        s.openTab();
        expect(activate).toHaveBeenCalledTimes(1);
        expect(d.openTab).not.toHaveBeenCalled();
    });

    it("none existing → open a new one as before", () => {
        const d = deps({ findTab: () => null });
        const s = createSession(d);
        s.openTab();
        expect(d.openTab).toHaveBeenCalledTimes(1);
        const calls = (d.openTab as unknown as ReturnType<typeof vi.fn>).mock.calls;
        expect((calls[0][0] as { id: string }).id).toBe("siyuan-plugin-quipuloquipuloTab");
    });

    it("lookup itself throws (host DOM changed) → fall back to opening new, don't break the feature", () => {
        const d = deps({ findTab: () => { throw new Error("boom"); } });
        const s = createSession(d);
        s.openTab();
        expect(d.openTab).toHaveBeenCalledTimes(1);
    });
});

describe("EditorSession · i18n", () => {
    it("tabTitle supports lazy getter; English error toast localized", () => {
        const d = deps({
            tabTitle: () => "Tasks",
            i18n: enI18n,
            openTab: vi.fn(() => { throw new Error("boom"); }),
        });
        const s = createSession(d);
        s.openTab();
        const calls = (d.openTab as unknown as ReturnType<typeof vi.fn>).mock.calls;
        expect((calls[0][0] as { title: string }).title).toBe("Tasks");
        expect(d.toast).toHaveBeenCalledWith("Quipulo: Failed to open the Tasks tab — boom", 5000);
    });
});
