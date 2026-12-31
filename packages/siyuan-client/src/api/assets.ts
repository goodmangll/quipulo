/**
 * Asset (image / attachment) upload — put files into the SiYuan workspace and get back a
 * path that can be written into the body.
 *
 * ## Why an **injection point** instead of a direct implementation
 *
 * Same reason as `transport` in `blocks.ts`: upload is **multipart**, while the existing
 * transport is JSON-only (`(url, data) => Promise<KernelResponse>`).
 * Forcing it in would require touching every caller; more importantly, **the three hosts
 * upload differently in the first place**:
 *
 * | Host | Upload implementation |
 * |---|---|
 * | Mobile App | `fetch` + `FormData` -> kernel `/api/asset/upload` (over LAN) |
 * | SiYuan plugin | same endpoint, but via the host's `fetchPost`/SDK (in-process, with kernel token) |
 * | Integration tests | real HTTP (to verify what the "path convention" actually looks like) |
 *
 * So this module only defines the **contract**: hosts provide `AssetUploader`, and this
 * module handles "when to upload and where the resulting path goes".
 *
 * ## Path convention (**pinned by integration tests on a real kernel**, not guessed)
 *
 * The kernel returns a relative path like `assets/<name>-<timestamp>.<ext>`; reference it
 * directly in the body: image `![](assets/…)`, file `[name](assets/…)`.
 * See `tests/integration/assets.test.ts` for the exact shape — it runs against a **real
 * kernel**, not a mock.
 */

/** File to upload (bytes read lazily: each host platform reads files differently) */
export interface AssetFile {
    /** Display file name (determines the stored name and extension) */
    name: string;
    /** Read all bytes (host implementation: RN uses expo-file-system, plugin uses kernel API, tests use node:fs) */
    read: () => Promise<Uint8Array>;
    /**
     * Local file URI (mobile only).
     *
     * On phones there is an easier and lower-memory route — hand the file to the runtime
     * directly without reading it into the JS heap first.
     * But that route hit two pitfalls on a real device (see comments in
     * `apps/app/src/assetUploader.ts`), so hosts try **progressive fallbacks**, with `uri`
     * only the first-priority hint.
     */
    uri?: string;
}

/**
 * Capability provided by the host: upload a file into the SiYuan workspace and return an
 * asset path **usable directly in the body**.
 * Failures must throw (do not return an empty string — that makes callers treat "failure"
 * as "empty path" and keep writing broken bodies).
 */
export type AssetUploader = (file: AssetFile) => Promise<string>;

let uploader: AssetUploader = () => {
    throw new Error("quipulo: assetUploader not injected (the host must call setAssetUploader)");
};

export function setAssetUploader(fn: AssetUploader): void {
    uploader = fn;
}

/** Upload one asset and return a path usable in the body (e.g. `assets/xxx-1699999999.png`) */
export async function uploadAsset(file: AssetFile): Promise<string> {
    const path = (await uploader(file)) ?? "";
    if (!path.trim()) {
        throw new Error("quipulo: asset upload returned an empty path — refusing to write an empty reference into the body");
    }
    return path.trim();
}

/** Image markdown (alt uses the file name for accessibility and search) */
export function imageMarkdown(path: string, alt = ""): string {
    return `![${alt}](${path})`;
}

/** Attachment markdown (tap to download in SiYuan) */
export function fileMarkdown(path: string, label = ""): string {
    const text = label.trim() || path.split("/").pop() || "附件";
    return `[${text}](${path})`;
}

/**
 * Bytes -> `Blob` (**every host uses this one place**; do not rewrite it elsewhere).
 *
 * Why it lives here: TS is picky about `new Blob([u8])` — `Uint8Array<ArrayBufferLike>`
 * is not assignable to `BlobPart` (`ArrayBufferView<ArrayBuffer>`), and the
 * `SharedArrayBuffer` branch must be excluded at the type level. Here we "allocate a new
 * ArrayBuffer and copy in" to get a definite `ArrayBuffer`, with no `as` — so the three
 * hosts (App / plugin / integration tests) do not each write their own (two of them would
 * likely get it wrong).
 */
export function bytesToBlob(bytes: Uint8Array, name = ""): Blob {
    const buf = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buf).set(bytes);
    return new Blob([buf], { type: mimeOf(name) });
}

/** Guess by extension only (enough: SiYuan stores assets by extension, independent of content-type) */
export function mimeOf(name: string): string {
    const ext = name.toLowerCase().split(".").pop() ?? "";
    const map: Record<string, string> = {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        gif: "image/gif",
        webp: "image/webp",
        heic: "image/heic",
        pdf: "application/pdf",
        txt: "text/plain",
        md: "text/markdown",
    };
    return map[ext] ?? "application/octet-stream";
}
