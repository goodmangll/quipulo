/**
 * Plugin settings — stored in one file readable by **both front end and kernel**.
 *
 * Path: `data/storage/petal/<plugin name>/settings.json`
 *   - Kernel side: `siyuan.storage` (the only file I/O available in goja)
 *   - Front-end side: `/api/file/getFile` / `putFile` (verified on device to read/write the same path)
 *
 * Why sharing matters: **the kernel cannot show notifications** (goja has no DOM),
 * and **the front end only runs while the UI is open**. So each side covers a slice:
 *   Front end = in-SiYuan toasts + desktop notifications   Kernel = webhook (works even when the UI is closed)
 * And "whether to send, where to send" must read the same config.
 */

export interface QuipuloSettings {
    /** Generic webhook URL; empty = don't send */
    webhook?: string;
    /** Show an in-SiYuan toast */
    inApp?: boolean;
    /** Desktop notifications (asks for browser permission on first use) */
    desktop?: boolean;
    /** Notebook id for new tasks by default; empty/absent = not explicitly set (prefer the default task notebook name) */
    taskNotebookId?: string;
    /** Optional parent document id inside the default notebook; empty = notebook root. */
    taskParentDocId?: string;
    /** Allow registering Agent/MCP write capabilities (default false = read-only). */
    agentAllowWrites?: boolean;
}

export const SETTINGS_FILE = "settings.json";

export const DEFAULT_SETTINGS: QuipuloSettings = {
    webhook: "",
    inApp: true,
    desktop: false,
    taskNotebookId: "",
    taskParentDocId: "",
    agentAllowWrites: false,
};

/** Merge into complete settings (missing or invalid values become defaults) */
export function normalizeSettings(raw: unknown): QuipuloSettings {
    const o = (raw != null && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const s = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
    const str = (v: unknown, d: string): string => (typeof v === "string" ? v.trim() : d);
    return {
        webhook: str(o.webhook, DEFAULT_SETTINGS.webhook ?? ""),
        inApp: s(o.inApp, DEFAULT_SETTINGS.inApp ?? true),
        desktop: s(o.desktop, DEFAULT_SETTINGS.desktop ?? false),
        taskNotebookId: str(o.taskNotebookId, DEFAULT_SETTINGS.taskNotebookId ?? ""),
        taskParentDocId: str(o.taskParentDocId, DEFAULT_SETTINGS.taskParentDocId ?? ""),
        agentAllowWrites: s(o.agentAllowWrites, DEFAULT_SETTINGS.agentAllowWrites ?? false),
    };
}

/** Parse settings file content; bad JSON falls back to defaults without throwing */
export function parseSettings(text: string | null | undefined): QuipuloSettings {
    if (!text || !text.trim()) {
        return { ...DEFAULT_SETTINGS };
    }
    try {
        return normalizeSettings(JSON.parse(text));
    } catch {
        return { ...DEFAULT_SETTINGS };
    }
}
