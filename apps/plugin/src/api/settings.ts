/**
 * Settings read/write — via `/api/file/*`, path under the plugin's own storage dir.
 * The kernel reads the same file with `siyuan.storage` (verified on device that both sides read and write).
 */

import type { QuipuloSettings } from "../settings";
import { rawCall } from "@quipulo/siyuan-client/api/blocks";
import { parseSettings, SETTINGS_FILE } from "../settings";

/** Plugin name, used to build the storage path */
export const PLUGIN_NAME = "siyuan-plugin-quipulo";

export type PluginFileErrorCode = "write-failed" | "save-failed";

/** File write error: code lets UI localize, original detail kept for diagnostics */
export class PluginFileError extends Error {
    readonly code: PluginFileErrorCode;
    readonly detail?: string;
    constructor(code: PluginFileErrorCode, message: string, detail?: string) {
        super(message);
        this.name = "PluginFileError";
        this.code = code;
        this.detail = detail;
    }
}

const path = `data/storage/petal/${PLUGIN_NAME}/${SETTINGS_FILE}`;

/** Path of a file under the plugin storage directory */
export function pluginFilePath(name: string): string {
    return `data/storage/petal/${PLUGIN_NAME}/${name}`;
}

/**
 * Normalize the `/api/file/getFile` response into an object.
 *
 * That API returns the **raw file content** (not a `{code,msg,data}` envelope) —
 * so use `rawCall`, and tolerate both shapes:
 *   · Bare content (actual local behavior)
 *   · Wrapped in `{code:0,data}` (defensive for other environments/proxies)
 */
function unwrapFileContent(raw: unknown): unknown {
    if (raw != null && typeof raw === "object" && typeof (raw as { code?: unknown }).code === "number") {
        return (raw as { data?: unknown }).data;
    }
    return raw;
}

/** Read a JSON file from plugin storage; missing/broken falls back to default (no throw) */
export async function readPluginJson<T>(name: string, fallback: T): Promise<T> {
    try {
        const raw = unwrapFileContent(await rawCall("/api/file/getFile", { path: pluginFilePath(name) }));
        if (raw === null || raw === undefined) {
            return fallback;
        }
        if (typeof raw === "object") {
            return raw as T;
        }
        const text = String(raw).trim();
        return text ? (JSON.parse(text) as T) : fallback;
    } catch {
        return fallback;
    }
}

/** Write a JSON file to plugin storage */
export async function writePluginJson(name: string, data: unknown): Promise<void> {
    const body = new FormData();
    body.append("path", pluginFilePath(name));
    body.append("file", new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), name);
    const res = await fetch("/api/file/putFile", { method: "POST", body });
    const j = (await res.json()) as { code?: number; msg?: string };
    if (j?.code !== 0) {
        // i18n-exempt: PluginFileError.message keeps Chinese fallback; UI localizes via code
        throw new PluginFileError("write-failed", j?.msg || "write failed", j?.msg);
    }
}

/** Read settings. Missing or broken file falls back to defaults without throwing. */
export async function loadSettings(): Promise<QuipuloSettings> {
    const raw = await readPluginJson<unknown>(SETTINGS_FILE, null);
    return parseSettings(raw === null ? null : JSON.stringify(raw));
}

/** Write settings */
export async function saveSettings(s: QuipuloSettings): Promise<void> {
    const body = new FormData();
    body.append("path", path);
    body.append("file", new Blob([JSON.stringify(s, null, 2)], { type: "application/json" }), SETTINGS_FILE);
    const res = await fetch("/api/file/putFile", { method: "POST", body });
    const j = (await res.json()) as { code?: number; msg?: string };
    if (j?.code !== 0) {
        // i18n-exempt: PluginFileError.message keeps Chinese fallback; UI localizes via code
        throw new PluginFileError("save-failed", j?.msg || "save failed", j?.msg);
    }
}
