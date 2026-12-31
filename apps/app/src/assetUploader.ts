/**
 * App-side asset upload — sends local files from camera / library / file picker into the SiYuan workspace.
 *
 * ## ★ Only Blob works; not RN's legacy `{ uri, name, type }` (hit on device)
 *
 * My first version used the "community RN way" with a form object, and on a real phone it reported:
 *
 *     upload failed: Unsupported FormDataPart implementation
 *
 * Source: `expo/src/winter/fetch/convertFormData.ts` — Expo's fetch **explicitly rejects** that shape,
 * its own test is named `should throw an error if the react-native FormData passing an uri`.
 * It accepts the **three-argument Blob** form `append(name, blob, filename)`.
 *
 * In other words: the path integration tests take against the **real kernel** (read bytes → `bytesToBlob` → 3-arg append)
 * is the only correct shape — and the App had picked the other one. This lesson is in the comment so it isn't
 * "optimized" back later.
 *
 * ## Shares conventions with integration tests
 *
 * Endpoint, field names (`assetsDirPath` / `file[]`), and response shape (`data.succMap`) are all verified
 * against the **real kernel** in `tests/integration/assets.test.ts`. The request is written once: `postAsset` is the
 * only send point.
 *
 * Note: Expo's fetch **converts the whole form to a Uint8Array** before sending (`convertFormDataAsync`),
 * so there's no real "streaming upload" here — 25MB goes through JS once, an inherent cost of that runtime.
 */

import type { AssetFile } from "@quipulo/siyuan-client/api/assets";
import { bytesToBlob, setAssetUploader } from "@quipulo/siyuan-client/api/assets";
import { File } from "expo-file-system";

export interface Conn {
    /** Like `http://192.168.5.5:6807` (trailing slash optional) */
    baseUrl: string;
    token: string;
}

/** **The only send point**: both pick paths converge here so the request isn't written twice */
async function postAsset(conn: Conn, name: string, part: Blob): Promise<string> {
    const form = new FormData();
    form.append("assetsDirPath", "/assets/");
    form.append("file[]", part, name);

    const res = await fetch(`${conn.baseUrl.replace(/\/+$/, "")}/api/asset/upload`, {
        method: "POST",
        headers: { Authorization: `Token ${conn.token}` },
        body: form,
    });
    const json = await res.json() as {
        code?: number;
        msg?: string;
        data?: { err?: string; succMap?: Record<string, string> };
    };
    if (json.code !== 0) {
        throw new Error(`Upload failed: ${json.msg || json.data?.err || `HTTP ${res.status}`}`);
    }
    const path = Object.values(json.data?.succMap ?? {})[0];
    if (!path) {
        // Must throw on failure: returning an empty string lets the caller write an empty ref into the body (broken image with no error on phone)
        throw new Error("Kernel did not return an asset path (succMap is empty)");
    }
    return path;
}

/**
 * Install the upload implementation. **Call once on successful connection** (same timing as `installTransport`) —
 * after that `siyuan-client`'s `uploadAsset()` works.
 */
export function installAssetUploader(conn: Conn): void {
    setAssetUploader(async (file: AssetFile) => {
        const uri = (file as AssetFile & { uri?: string }).uri;
        return postAssetWithLadder(conn, file.name, uri, file.read);
    });
}

/**
 * Send a local file to the upload endpoint — **stepwise fallback**, with on-device logs deciding which step works.
 *
 * Two nails already hit on device (Expo 57 / RN 0.86):
 *
 * 1. Passing `{ uri, name, type }` form object → `Unsupported FormDataPart implementation`
 *    (`expo/src/winter/fetch/convertFormData.ts` only accepts `instanceof Blob`;
 *    its own test is named "should throw an error if the react-native FormData passing an uri")
 * 2. Reading bytes then `new Blob([bytes])` → `Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported`
 *    (RN's Blob doesn't support binary construction. Integration tests pass in Node but fail on phone —
 *    a live example of "green tests don't mean it works on device")
 *
 * So try from most to least likely, logging each step: uploads must be diagnosable,
 * otherwise the next failure is another guess against code.
 */
async function postAssetWithLadder(
    conn: Conn,
    name: string,
    uri: string | undefined,
    read: () => Promise<Uint8Array>,
): Promise<string> {
    const errors: string[] = [];

    if (uri) {
        // Path 1: expo-file-system's File declares `implements Blob`, submit it as a form part directly
        try {
            const path = await postAsset(conn, name, new File(uri));
            console.warn(`[upload] path 1 succeeded (File implements Blob) → ${path}`);
            return path;
        } catch (e) {
            errors.push(`File→Blob：${(e as Error).message}`);
        }

        // Path 2: let the runtime produce a real Blob
        try {
            const res = await fetch(uri);
            const blob = await res.blob();
            const path = await postAsset(conn, name, blob);
            console.warn(`[upload] path 2 succeeded (fetch(uri).blob) → ${path}`);
            return path;
        } catch (e) {
            errors.push(`fetch(uri).blob：${(e as Error).message}`);
        }
    }

    // Path 3: callers that only have bytes (plugin host / integration tests). Fails on RN, kept so it doesn't break them
    try {
        const bytes = await read();
        const path = await postAsset(conn, name, bytesToBlob(bytes, name));
        console.warn(`[upload] path 3 succeeded (bytes → Blob) → ${path}`);
        return path;
    } catch (e) {
        errors.push(`bytes → Blob: ${(e as Error).message}`);
    }

    // If all three fail, throw with **each level's real reason**, not just "upload failed"
    throw new Error(errors.join(" ｜ "));
}
