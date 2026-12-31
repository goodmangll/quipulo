/**
 * Editor session: the task at the current caret, and opening/reusing the task views tab.
 *
 * This layer keeps just two on-device rules:
 * 1. **Normalize the current task from the caret to its owning task document** (the caret may sit in a body paragraph or child block).
 * 2. **Never open a second task tab**: SiYuan's dedup by tab type only scans the target group,
 *    so opening again in a split view creates a duplicate; look up and activate an existing tab with `findTab` first.
 */

import type { I18n } from "@quipulo/i18n";
import { zhI18n } from "@quipulo/i18n";

export interface SessionDeps {
    /** Plugin frontend name (builds the tab's data-type); lazy because it may not be ready at field init */
    pluginName: () => string;
    tabType: string;
    /** Block at the current caret (not normalized to a task) */
    rawCaret: () => string | null;
    /** Normalize any block to the task document it belongs to */
    resolveTask: (blockId: string) => Promise<string | null>;
    /** Toast */
    toast: (message: string, ms?: number) => void;
    /** Task views tab title (string or lazy current-language getter) */
    tabTitle: string | (() => string);
    /** Current locale (for error toasts; defaults to Chinese when omitted) */
    i18n?: I18n;
    tabIcon: string;
    /**
     * Find an already-open tab of the same type; returns null if none.
     */
    findTab: (id: string) => { activate: () => void } | null;
    /**
     * Open a full-screen tab.
     *
     * Injected rather than directly `import { openTab } from "siyuan"` — otherwise this module
     * can't load in tests (the `siyuan` package has no resolvable entry, observed on device).
     * It doesn't need to know SiYuan exists, only "open a tab for me".
     */
    openTab: (opts: { id: string; icon: string; title: string }) => void;
}

export interface EditorSession {
    /** Id of the task document at the caret; null if unavailable */
    currentBlockId: () => Promise<string | null>;
    /** Open the task views tab (activates an existing one) */
    openTab: () => void;
}

export function createSession(deps: SessionDeps): EditorSession {
    async function resolveCaret(): Promise<string | null> {
        const cur = deps.rawCaret();
        return cur ? deps.resolveTask(cur) : null;
    }

    return {
        currentBlockId: resolveCaret,

        openTab() {
            const id = deps.pluginName() + deps.tabType;
            try {
                const existing = deps.findTab(id);
                // Already open elsewhere (e.g. another group) → switch to it instead of opening another
                if (existing) {
                    existing.activate();
                    return;
                }
            } catch {
                /* If lookup fails, open a new one as before: don't let the lookup break the feature */
            }
            try {
                deps.openTab({
                    id,
                    icon: deps.tabIcon,
                    title: typeof deps.tabTitle === "function" ? deps.tabTitle() : deps.tabTitle,
                });
            } catch (e) {
                deps.toast((deps.i18n ?? zhI18n).t("session.tabOpenFailed", { detail: (e as Error).message }), 5000);
            }
        },
    };
}
