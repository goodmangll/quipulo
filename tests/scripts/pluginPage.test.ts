import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(process.cwd());
const plugin = join(root, "apps/plugin");

interface PluginManifest {
    icon?: string;
    preview?: string;
    readme?: Record<string, string>;
    displayName?: Record<string, string>;
    description?: Record<string, string>;
    keywords?: string[];
}

function pngSize(path: string): { width: number; height: number } {
    const buf = readFileSync(path);
    expect(buf.subarray(1, 4).toString("ascii"), `${path} is PNG`).toBe("PNG");
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe("marketplace plugin page assets", () => {
    const manifest = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8")) as PluginManifest;

    it("declares localized displayName/description/readme metadata", () => {
        expect(manifest.displayName?.default).toBe("Quipulo");
        expect(manifest.displayName?.["zh-CN"]).toBe("结绳");
        expect(manifest.description?.default).toBeTruthy();
        expect(manifest.description?.["zh-CN"]).toBeTruthy();
        expect(manifest.readme?.default).toBe("README.md");
        expect(manifest.readme?.["zh-CN"]).toBe("README.zh_CN.md");
        expect(manifest.keywords?.length).toBeGreaterThanOrEqual(5);
    });

    it("ships an icon within bazaar limits (≤64 KiB, 160×160 recommended)", () => {
        expect(manifest.icon).toBe("icon.png");
        const path = join(plugin, "icon.png");
        expect(statSync(path).size).toBeLessThanOrEqual(64 * 1024);
        expect(pngSize(path)).toEqual({ width: 160, height: 160 });
    });

    it("ships a preview image within bazaar limits (≤512 KiB, 1024×768 recommended)", () => {
        expect(manifest.preview).toBe("preview.png");
        const path = join(plugin, "preview.png");
        expect(statSync(path).size).toBeLessThanOrEqual(512 * 1024);
        expect(pngSize(path)).toEqual({ width: 1024, height: 768 });
    });

    it("README relative images exist in the plugin package and are packaged for offline viewing", () => {
        for (const file of Object.values(manifest.readme ?? {})) {
            const text = readFileSync(join(plugin, file), "utf8");
            const images = [...text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map(m => m[1]);
            expect(images.length, file).toBeGreaterThan(0);
            for (const image of images) {
                expect(image, "README images must be package-relative").not.toMatch(/^(?:https?:)?\/\//);
                expect(existsSync(join(plugin, image)), `${file}: missing ${image}`).toBe(true);
            }
        }
        const link = readFileSync(join(root, "scripts/link.mjs"), "utf8");
        expect(link).toContain("preview.png");
        expect(link).toContain("screenshots");
        const sop = readFileSync(join(root, "docs/release-sop.md"), "utf8");
        expect(sop).toContain("screenshots/");
    });

    it("READMEs are user-facing and link to support/docs rather than shipping dev commands", () => {
        const en = readFileSync(join(plugin, "README.md"), "utf8");
        const zh = readFileSync(join(plugin, "README.zh_CN.md"), "utf8");
        for (const text of [en, zh]) {
            expect(text).toContain("https://github.com/goodmangll/quipulo/issues");
            expect(text).toContain("Agent");
            expect(text).not.toContain("pnpm install");
            expect(text).not.toContain("custom-quipulo-task");
        }
    });
});
