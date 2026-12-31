import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
    buildZip,
    collectPluginPackage,
    PACKAGE_LIMITS,
    PluginPackageError,
    readZip,
    validatePluginManifest,
    writePluginPackage,
} from "../../scripts/lib/pluginPackage.mjs";

const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

function makePng(width: number, height: number, size = 256): Buffer {
    const data = Buffer.alloc(Math.max(size, 24));
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(data);
    data.writeUInt32BE(width, 16);
    data.writeUInt32BE(height, 20);
    return data;
}

function makeFixture(overrides: { version?: string; icon?: Buffer; preview?: Buffer; readme?: string } = {}) {
    const root = mkdtempSync(join(tmpdir(), "quipulo-pack-"));
    tempDirs.push(root);
    const plugin = join(root, "apps/plugin");
    mkdirSync(join(plugin, "dist"), { recursive: true });
    mkdirSync(join(plugin, "i18n"), { recursive: true });
    mkdirSync(join(plugin, "screenshots"), { recursive: true });
    mkdirSync(join(plugin, "src"), { recursive: true });

    const manifest = {
        name: "siyuan-plugin-quipulo",
        url: "https://github.com/goodmangll/quipulo",
        version: overrides.version ?? "0.1.0",
        readme: { "default": "README.md", "zh-CN": "README.zh_CN.md" },
        icon: "icon.png",
        preview: "preview.png",
    };
    writeFileSync(join(plugin, "plugin.json"), JSON.stringify(manifest));
    writeFileSync(join(plugin, "README.md"), overrides.readme ?? "![Task list](screenshots/list.png)\n\n![External](https://example.com/x.png)\n");
    writeFileSync(join(plugin, "README.zh_CN.md"), "![任务列表](screenshots/task-editor.png)\n\n![再次引用](screenshots/list.png)\n");
    writeFileSync(join(plugin, "icon.png"), overrides.icon ?? makePng(160, 160));
    writeFileSync(join(plugin, "preview.png"), overrides.preview ?? makePng(1024, 768));
    writeFileSync(join(plugin, "dist/index.js"), "console.log(\"index\");\n");
    writeFileSync(join(plugin, "dist/kernel.js"), "// kernel\n");
    writeFileSync(join(plugin, "i18n/en_US.json"), "{\"hello\":\"Hello\"}");
    writeFileSync(join(plugin, "i18n/zh_CN.json"), "{\"hello\":\"你好\"}");
    writeFileSync(join(plugin, "screenshots/list.png"), readFileSync(join(plugin, "icon.png")));
    writeFileSync(join(plugin, "screenshots/task-editor.png"), readFileSync(join(plugin, "icon.png")));
    writeFileSync(join(root, "LICENSE"), "MIT\n");
    // These must never leak into the release zip.
    writeFileSync(join(plugin, "src/secret.ts"), "export const x = 1;\n");
    writeFileSync(join(plugin, "dist/index.js.map"), "sourcemap");
    return { root, plugin };
}

describe("plugin package contract", () => {
    it("collects only the release files in deterministic order", () => {
        const { root } = makeFixture();
        const { manifest, entries } = collectPluginPackage({ root, expectedVersion: "0.1.0" });
        expect(manifest.version).toBe("0.1.0");
        expect(entries.map(entry => entry.path)).toEqual([
            "LICENSE",
            "README.md",
            "README.zh_CN.md",
            "i18n/en_US.json",
            "i18n/zh_CN.json",
            "icon.png",
            "index.js",
            "kernel.js",
            "plugin.json",
            "preview.png",
            "screenshots/list.png",
            "screenshots/task-editor.png",
        ]);
        expect(entries.some(entry => entry.path.includes("secret") || entry.path.includes("map"))).toBe(false);
    });

    it("writes a self-verified root package.zip with SHA-256 and printable entries", () => {
        const { root } = makeFixture();
        const outFile = join(root, "package.zip");
        const summary = writePluginPackage({ root, outFile, expectedVersion: "0.1.0" });
        expect(summary.outFile).toBe(outFile);
        expect(summary.version).toBe("0.1.0");
        expect(summary.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(summary.bytes).toBe(readFileSync(outFile).length);
        expect(summary.entries.map(entry => entry.path)).toEqual(collectPluginPackage({ root }).entries.map(entry => entry.path));

        const zipEntries = readZip(readFileSync(outFile));
        expect(zipEntries.map(entry => entry.path)).toEqual(summary.entries.map(entry => entry.path));
        const pluginJson = zipEntries.find(entry => entry.path === "plugin.json");
        expect(pluginJson?.data.toString("utf8")).toContain("\"version\":\"0.1.0\"");
        const readme = zipEntries.find(entry => entry.path === "README.md");
        expect(readme?.data.toString("utf8")).toContain("screenshots/list.png");
    });

    it("is deterministic for identical inputs and round-trips Unicode entries", () => {
        const entries = [
            { path: "a.txt", data: Buffer.from("你好\n") },
            { path: "nested/b.txt", data: Buffer.from("hello\n") },
        ];
        const first = buildZip(entries);
        const second = buildZip(entries);
        expect(first.equals(second)).toBe(true);
        expect(first.readUInt16LE(8)).toBe(0);
        expect(first.readUInt16LE(12)).toBe(((2026 - 1980) << 9) | (1 << 5) | 1);
        expect(readZip(first)).toEqual(entries);
    });

    it("rejects unsafe zip paths and duplicate entries", () => {
        expect(() => buildZip([{ path: "../escape.txt", data: Buffer.from("x") }])).toThrow(/unsafe zip entry/);
        expect(() => buildZip([
            { path: "dup.txt", data: Buffer.from("a") },
            { path: "dup.txt", data: Buffer.from("b") },
        ])).toThrow(/duplicate zip entry/);
    });

    it("reports manifest version, identity, and expected-version mismatches together", () => {
        const { root, plugin } = makeFixture();
        const manifest = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8")) as Record<string, unknown>;
        expect(validatePluginManifest(manifest, { expectedVersion: "0.1.0" })).toEqual([]);
        expect(validatePluginManifest({ ...manifest, url: "https://example.com/repo" })).toContain("plugin.json: url must be \"https://github.com/goodmangll/quipulo\"");
        expect(() => collectPluginPackage({ root, expectedVersion: "0.2.0" })).toThrow(PluginPackageError);
        expect(() => collectPluginPackage({ root, expectedVersion: "v0.1.0" })).toThrow(/expected version must be a plain semantic version/);
    });

    it("validates image limits and dimensions", () => {
        const tooBig = makeFixture({ preview: makePng(1024, 768, PACKAGE_LIMITS.previewBytes + 1) });
        expect(() => collectPluginPackage({ root: tooBig.root })).toThrow(/preview\.png must be <= 524288 bytes/);

        const badIcon = makeFixture({ icon: makePng(100, 100) });
        expect(() => collectPluginPackage({ root: badIcon.root })).toThrow(/icon\.png must be 160×160/);

        const bigIcon = makeFixture({ icon: makePng(160, 160, PACKAGE_LIMITS.iconBytes + 1) });
        expect(() => collectPluginPackage({ root: bigIcon.root })).toThrow(/icon\.png must be <= 65536 bytes/);
    });

    it("reports missing build artifacts and missing README screenshots", () => {
        const { root, plugin } = makeFixture();
        rmSync(join(plugin, "dist/kernel.js"));
        rmSync(join(plugin, "screenshots/task-editor.png"));
        let caught: unknown;
        try {
            collectPluginPackage({ root });
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(PluginPackageError);
        const issues = (caught as PluginPackageError).issues;
        expect(issues.some(issue => issue.includes("apps/plugin/dist/kernel.js not found"))).toBe(true);
        expect(issues.some(issue => issue.includes("screenshots/task-editor.png not found"))).toBe(true);
    });

    it("rejects README images outside screenshots/ and symlinked assets", () => {
        const { root } = makeFixture({ readme: "![Out](../LICENSE)\n" });
        expect(() => collectPluginPackage({ root })).toThrow(/escapes the plugin package/);

        const symlinkFixture = makeFixture();
        rmSync(join(symlinkFixture.plugin, "README.md"));
        symlinkSync(join(symlinkFixture.plugin, "README.zh_CN.md"), join(symlinkFixture.plugin, "README.md"));
        expect(() => collectPluginPackage({ root: symlinkFixture.root })).toThrow(/must not be a symlink/);
    });

    it("removes any stale package.zip when validation fails", () => {
        const { root } = makeFixture({ version: "bad" });
        const outFile = join(root, "package.zip");
        writeFileSync(outFile, "stale artifact");
        expect(() => writePluginPackage({ root, outFile })).toThrow(PluginPackageError);
        expect(existsSync(outFile)).toBe(false);
    });
});
