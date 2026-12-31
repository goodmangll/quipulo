/**
 * Asset upload · **against a real kernel** (not mock).
 *
 * Why this case is required: asset path conventions (`assets/<name>-<timestamp>.<ext>`, response shape,
 * and whether failure uses `err` or `code`) **can only come from the real kernel**. Guessing wrong
 * writes a reference to a non-existent file into the body — showing as a broken image on the phone
 * with no error.
 *
 * Which kernel to hit is decided in one place by `tests/support/kernelTarget.ts` (shared resolver:
 * env → worktree sandbox binding → `.local/siyuan.json` → primary defaults).
 *
 * Also asserts that the raw markdown body (read via the API) contains the image reference.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bytesToBlob, imageMarkdown, setAssetUploader, uploadAsset } from "@quipulo/siyuan-client/api/assets";
import { appendBlockReturningId, callKernel, getTaskBody, runSql } from "@quipulo/siyuan-client/api/blocks";
import { installTransport } from "@quipulo/ui/app/session";
import { describe, expect, it } from "vitest";
import { describeKernelTarget, failIfKernelRequired, kernelTarget, REPO_ROOT } from "../support/kernelTarget";

const target = kernelTarget();
const API = target.api ?? "";
const TOKEN = target.token ?? "";
/** Small real image (the existing plugin icon, tens of KB) */
const IMAGE = join(REPO_ROOT, "apps/plugin/icon.png");

/** Same as `pnpm test:int`: real HTTP + multipart */
function installRealUploader(api: string, token: string): void {
    setAssetUploader(async (file) => {
        const bytes = await file.read();
        const form = new FormData();
        form.append("assetsDirPath", "/assets/");
        form.append("file[]", bytesToBlob(bytes, file.name), file.name);
        const res = await fetch(`${api}/api/asset/upload`, {
            method: "POST",
            headers: { Authorization: `Token ${token}` },
            body: form,
        });
        const json = await res.json() as { code?: number; msg?: string; data?: { err?: string; succMap?: Record<string, string> } };
        if (json.code !== 0) {
            throw new Error(`Upload failed: ${json.msg ?? JSON.stringify(json).slice(0, 200)}`);
        }
        const map = json.data?.succMap ?? {};
        const path = Object.values(map)[0];
        if (!path) {
            throw new Error(`Upload response has no asset path: ${JSON.stringify(json).slice(0, 300)}`);
        }
        return path;
    });
}

const PREFIX = "__quipulo_assets__";
const created: string[] = [];

/**
 * ★ Checking "is the kernel reachable" must happen at **module top level** (top-level await), not in `beforeAll`:
 *   `describe.skipIf()` is evaluated at **collection time**, while `beforeAll` runs **after** collection —
 *   put in the wrong place the whole group is always skipped while looking "all fine" (I got this wrong
 *   the first time; 4 cases silently skipped ✗). Existing integration tests use the same pattern.
 */
async function reachable(): Promise<boolean> {
    if (!TOKEN) {
        console.warn(`[assets:int] skipped: no token (${describeKernelTarget(target)})`);
        return false;
    }
    // Both must be injected: JSON transport (normal API) + asset uploader (multipart, different shape)
    installTransport({ baseUrl: API, token: TOKEN });
    installRealUploader(API, TOKEN);
    try {
        await callKernel("/api/system/version", {});
        return true;
    } catch (e) {
        console.warn(`[assets:int] skipped: kernel unreachable (${(e as Error).message})`);
        return false;
    }
}

const OK = await reachable();
failIfKernelRequired(OK, target);
if (OK) {
    console.log(`[assets:int] hitting real kernel: ${describeKernelTarget(target)}`);
}

describe.skipIf(!OK)("Asset upload · real kernel", () => {
    it("upload a real image → get an asset path writable into body", async () => {
        expect(existsSync(IMAGE), `Test image does not exist: ${IMAGE}`).toBe(true);
        const path = await uploadAsset({
            name: "quipulo-test-icon.png",
            read: async () => new Uint8Array(readFileSync(IMAGE)),
        });
        // Convention: relative path starting with assets/ (this assertion is the convention itself)
        expect(path).toMatch(/^assets\//);
        expect(path).toMatch(/\.png$/);
        console.log(`[assets:int] Asset path returned by kernel: ${path}`);
    });

    it("throws on failure instead of returning empty string (empty ref corrupts body silently)", async () => {
        setAssetUploader(async () => "");
        await expect(
            uploadAsset({ name: "x.png", read: async () => new Uint8Array([1, 2, 3]) }),
        ).rejects.toThrow(/empty path/);
        // ★ Reinstall real uploader: forgetting pollutes all later cases as "returns empty string" (observed)
        installRealUploader(API, TOKEN);
    });

    it("after writing image into body, block really exists (read as markdown text)", async () => {
        const nb = await callKernel<{ notebooks: { id: string }[] }>("/api/notebook/lsNotebooks", {});
        const notebook = nb.notebooks[0]?.id;
        expect(notebook, "No notebook in the kernel").toBeTruthy();

        const doc = await callKernel<string>("/api/filetree/createDocWithMd", {
            notebook,
            path: `/${PREFIX}-${Date.now()}`,
            markdown: "Asset integration test",
        });
        created.push(doc);
        await callKernel("/api/attr/setBlockAttrs", { id: doc, attrs: { "custom-quipulo-task": "1" } });

        const path = await uploadAsset({
            name: "quipulo-test-icon.png",
            read: async () => new Uint8Array(readFileSync(IMAGE)),
        });
        const blockId = await appendBlockReturningId(doc, imageMarkdown(path, "Test image"));
        if (blockId) {
            created.push(blockId);
        }

        // Kernel SQL index is async (repo hard constraint) → poll until visible
        const deadline = Date.now() + 20_000;
        let rows: { markdown: string }[] = [];
        while (Date.now() < deadline) {
            rows = await runSql<{ markdown: string }>(
                `select markdown from blocks where parent_id='${doc}' and type='p'`,
            );
            if (rows.some(r => r.markdown.includes(path))) {
                break;
            }
            await new Promise(r => setTimeout(r, 500));
        }
        expect(rows.some(r => r.markdown.includes(path)), "Image paragraph did not enter the body").toBe(true);
    });

    /**
     * Body API returns the image reference as raw markdown (`![alt](assets/…)`);
     * the App parses that markdown into an image segment.
     */
    it("body API keeps image reference as raw markdown", async () => {
        const nb = await callKernel<{ notebooks: { id: string }[] }>("/api/notebook/lsNotebooks", {});
        const doc = await callKernel<string>("/api/filetree/createDocWithMd", {
            notebook: nb.notebooks[0].id,
            path: `/${PREFIX}-gap-${Date.now()}`,
            markdown: "Gap record",
        });
        created.push(doc);
        await callKernel("/api/attr/setBlockAttrs", { id: doc, attrs: { "custom-quipulo-task": "1" } });
        const path = await uploadAsset({
            name: "quipulo-test-icon.png",
            read: async () => new Uint8Array(readFileSync(IMAGE)),
        });
        const blockId = await appendBlockReturningId(doc, imageMarkdown(path, "Test image"));
        if (blockId) {
            created.push(blockId);
        }
        await new Promise(r => setTimeout(r, 3000));

        const body = await getTaskBody(doc);
        const hit = body.find(b => b.text.includes(path));
        expect(hit, "Body read did not return this block (read semantics changed — update this case)").toBeTruthy();
        expect(hit!.text.trim().startsWith("!["), "body API should keep the image markdown reference").toBe(true);
    });
});
