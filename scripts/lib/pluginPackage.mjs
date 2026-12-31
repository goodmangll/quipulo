import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";

/**
 * Plugin package contract from docs/release-sop.md §5.
 * Everything here is dependency-free so release packaging works in CI and locally.
 */

export const PACKAGE_LIMITS = Object.freeze({
    iconBytes: 64 * 1024,
    previewBytes: 512 * 1024,
    iconWidth: 160,
    iconHeight: 160,
    previewWidth: 1024,
    previewHeight: 768,
});

const SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const EXPECTED_NAME = "siyuan-plugin-quipulo";
const EXPECTED_URL = "https://github.com/goodmangll/quipulo";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const IMAGE_REF_RE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
const ENTRY_RE = /^(?:LICENSE|README\.md|README\.zh_CN\.md|icon\.png|preview\.png|plugin\.json|index\.js|kernel\.js|i18n\/[\w-]+\.json|screenshots\/[\w./-]+)$/;

const ZIP_LOCAL_FILE = 0x04034B50;
const ZIP_CENTRAL_FILE = 0x02014B50;
const ZIP_END_OF_CENTRAL = 0x06054B50;
const ZIP_DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1;
const ZIP_UTF8_FLAG = 0x0800;

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    }
    CRC_TABLE[n] = c >>> 0;
}

export class PluginPackageError extends Error {
    constructor(issues) {
        super(`Plugin package validation failed:\n${issues.map(issue => `- ${issue}`).join("\n")}`);
        this.name = "PluginPackageError";
        this.issues = issues;
    }
}

function crc32(data) {
    let c = 0xFFFFFFFF;
    for (const byte of data) {
        c = CRC_TABLE[(c ^ byte) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
}

function sha256(data) {
    return createHash("sha256").update(data).digest("hex");
}

function isRegularFile(absPath, label, issues) {
    if (!existsSync(absPath)) {
        issues.push(`${label} not found`);
        return null;
    }
    const stat = lstatSync(absPath);
    if (stat.isSymbolicLink()) {
        issues.push(`${label} must not be a symlink`);
        return null;
    }
    if (!stat.isFile()) {
        issues.push(`${label} must be a regular file`);
        return null;
    }
    return stat;
}

export function validatePluginManifest(manifest, options = {}) {
    const issues = [];
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
        return ["plugin.json must be a JSON object"];
    }
    if (manifest.name !== EXPECTED_NAME) {
        issues.push(`plugin.json: name must be "${EXPECTED_NAME}"`);
    }
    if (manifest.url !== EXPECTED_URL) {
        issues.push(`plugin.json: url must be "${EXPECTED_URL}"`);
    }
    const version = typeof manifest.version === "string" ? manifest.version : "";
    if (!SEMVER_RE.test(version)) {
        issues.push("plugin.json: version must be a plain semantic version (e.g. 0.1.0)");
    }
    if (options.expectedVersion !== undefined) {
        const expected = options.expectedVersion;
        if (typeof expected !== "string" || !SEMVER_RE.test(expected)) {
            issues.push(`expected version must be a plain semantic version, got "${String(expected)}"`);
        } else if (version !== expected) {
            issues.push(`plugin.json version ${version || "(missing)"} does not match expected version ${expected}`);
        }
    }
    if (manifest.readme?.default !== "README.md") {
        issues.push("plugin.json: readme.default must be \"README.md\"");
    }
    if (manifest.readme?.["zh-CN"] !== "README.zh_CN.md") {
        issues.push("plugin.json: readme[\"zh-CN\"] must be \"README.zh_CN.md\"");
    }
    if (manifest.icon !== "icon.png") {
        issues.push("plugin.json: icon must be \"icon.png\"");
    }
    if (manifest.preview !== "preview.png") {
        issues.push("plugin.json: preview must be \"preview.png\"");
    }
    return issues;
}

function validatePng(data, label, limits, expectedWidth, expectedHeight, issues) {
    if (data.length > limits) {
        issues.push(`${label} must be <= ${limits} bytes (got ${data.length})`);
    }
    if (data.length < 24 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) {
        issues.push(`${label} must be a valid PNG file`);
        return;
    }
    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    if (width !== expectedWidth || height !== expectedHeight) {
        issues.push(`${label} must be ${expectedWidth}×${expectedHeight} (got ${width}×${height})`);
    }
}

function extractImageRefs(markdown) {
    const refs = [];
    for (const match of markdown.matchAll(IMAGE_REF_RE)) {
        refs.push(match[1].replace(/^<|>$/g, ""));
    }
    return refs;
}

function collectScreenshots(pluginDir, readmes, issues) {
    const refs = new Set();
    for (const { label, markdown } of readmes) {
        for (const rawRef of extractImageRefs(markdown)) {
            if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(rawRef)) {
                continue;
            }
            if (rawRef.startsWith("#")) {
                continue;
            }
            let ref = rawRef.split(/[?#]/, 1)[0];
            try {
                ref = decodeURIComponent(ref);
            } catch {
                issues.push(`${label}: invalid image path "${rawRef}"`);
                continue;
            }
            if (ref.startsWith("/") || ref.includes("\\")) {
                issues.push(`${label}: image path must be package-relative: "${rawRef}"`);
                continue;
            }
            const normalized = posix.normalize(ref);
            if (normalized === "." || normalized.startsWith("../") || normalized === "..") {
                issues.push(`${label}: image path escapes the plugin package: "${rawRef}"`);
                continue;
            }
            if (!normalized.startsWith("screenshots/")) {
                issues.push(`${label}: README image must live under screenshots/: "${rawRef}"`);
                continue;
            }
            if (!/\.(?:png|jpe?g|webp|avif)$/i.test(normalized)) {
                issues.push(`${label}: unsupported screenshot format: "${rawRef}"`);
                continue;
            }
            refs.add(normalized);
        }
    }
    if (refs.size === 0) {
        issues.push("READMEs must reference at least one screenshot under screenshots/");
    }
    const entries = [];
    for (const ref of [...refs].sort()) {
        const abs = resolve(pluginDir, ref);
        if (!abs.startsWith(`${resolve(pluginDir)}/`)) {
            issues.push(`screenshot escapes plugin directory: ${ref}`);
            continue;
        }
        if (!isRegularFile(abs, ref, issues)) {
            continue;
        }
        entries.push({ path: ref, data: readFileSync(abs) });
    }
    return entries;
}

/**
 * Reads plugin runtime/build assets and validates them against the package contract.
 * Returns sorted entries; throws PluginPackageError listing every problem found.
 */
export function collectPluginPackage({ root, pluginDir = join(root, "apps/plugin"), expectedVersion }) {
    const manifestPath = join(pluginDir, "plugin.json");
    const issues = [];
    if (!isRegularFile(manifestPath, "apps/plugin/plugin.json", issues)) {
        throw new PluginPackageError(issues);
    }
    const manifestText = readFileSync(manifestPath, "utf8");
    let manifest;
    try {
        manifest = JSON.parse(manifestText);
    } catch (error) {
        throw new PluginPackageError([`plugin.json is not valid JSON: ${error.message}`]);
    }
    issues.push(...validatePluginManifest(manifest, { expectedVersion }));

    const entryMap = new Map();
    const addFile = (packagePath, absPath, label, options = {}) => {
        if (!isRegularFile(absPath, label, issues)) {
            return null;
        }
        const data = readFileSync(absPath);
        if (options.nonEmpty && data.length === 0) {
            issues.push(`${label} must not be empty`);
            return null;
        }
        if (entryMap.has(packagePath)) {
            issues.push(`duplicate package entry: ${packagePath}`);
            return null;
        }
        entryMap.set(packagePath, data);
        return data;
    };

    addFile("plugin.json", manifestPath, "apps/plugin/plugin.json");
    addFile("LICENSE", join(root, "LICENSE"), "LICENSE");

    const readmeEntries = [];
    for (const [packagePath, absPath, label] of [
        ["README.md", join(pluginDir, "README.md"), "apps/plugin/README.md"],
        ["README.zh_CN.md", join(pluginDir, "README.zh_CN.md"), "apps/plugin/README.zh_CN.md"],
    ]) {
        const data = addFile(packagePath, absPath, label);
        if (data) {
            readmeEntries.push({ label, markdown: data.toString("utf8") });
        }
    }

    const iconData = addFile("icon.png", join(pluginDir, "icon.png"), "apps/plugin/icon.png", { nonEmpty: true });
    if (iconData) {
        validatePng(iconData, "icon.png", PACKAGE_LIMITS.iconBytes, PACKAGE_LIMITS.iconWidth, PACKAGE_LIMITS.iconHeight, issues);
    }
    const previewData = addFile("preview.png", join(pluginDir, "preview.png"), "apps/plugin/preview.png", { nonEmpty: true });
    if (previewData) {
        validatePng(previewData, "preview.png", PACKAGE_LIMITS.previewBytes, PACKAGE_LIMITS.previewWidth, PACKAGE_LIMITS.previewHeight, issues);
    }

    addFile("index.js", join(pluginDir, "dist/index.js"), "apps/plugin/dist/index.js", { nonEmpty: true });
    addFile("kernel.js", join(pluginDir, "dist/kernel.js"), "apps/plugin/dist/kernel.js", { nonEmpty: true });

    const i18nDir = join(pluginDir, "i18n");
    const i18nFiles = new Set(["en_US.json", "zh_CN.json"]);
    if (existsSync(i18nDir) && lstatSync(i18nDir).isDirectory()) {
        for (const name of readdirSync(i18nDir)) {
            if (name.endsWith(".json") && !lstatSync(join(i18nDir, name)).isSymbolicLink()) {
                i18nFiles.add(name);
            }
        }
    } else {
        issues.push("apps/plugin/i18n directory not found");
    }
    for (const name of [...i18nFiles].sort()) {
        const data = addFile(`i18n/${name}`, join(i18nDir, name), `apps/plugin/i18n/${name}`, { nonEmpty: true });
        if (data) {
            try {
                JSON.parse(data.toString("utf8"));
            } catch (error) {
                issues.push(`apps/plugin/i18n/${name} is not valid JSON: ${error.message}`);
            }
        }
    }

    for (const entry of collectScreenshots(pluginDir, readmeEntries, issues)) {
        if (entryMap.has(entry.path)) {
            issues.push(`duplicate package entry: ${entry.path}`);
        } else {
            entryMap.set(entry.path, entry.data);
        }
    }

    for (const path of entryMap.keys()) {
        if (!ENTRY_RE.test(path) || path.includes("..") || path.includes("\\")) {
            issues.push(`unexpected package entry: ${path}`);
        }
    }

    if (issues.length > 0) {
        throw new PluginPackageError(issues);
    }
    const entries = [...entryMap.entries()]
        .map(([path, data]) => ({ path, data }))
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { manifest, entries };
}

export function buildZip(entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
        throw new Error("buildZip requires at least one entry");
    }
    if (entries.length > 0xFFFF) {
        throw new Error("buildZip supports at most 65535 entries");
    }
    const localParts = [];
    const centralParts = [];
    const seen = new Set();
    let offset = 0;
    for (const entry of entries) {
        if (!entry || typeof entry.path !== "string" || !entry.path) {
            throw new Error("buildZip entry path must be a non-empty string");
        }
        if (entry.path.startsWith("/") || entry.path.includes("\\") || entry.path.split("/").includes("..")) {
            throw new Error(`unsafe zip entry path: ${entry.path}`);
        }
        if (seen.has(entry.path)) {
            throw new Error(`duplicate zip entry: ${entry.path}`);
        }
        seen.add(entry.path);
        const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
        const name = Buffer.from(entry.path, "utf8");
        // Stored (method 0) + fixed DOS timestamp makes the artifact byte-identical across Node/zlib versions,
        // so the smoke-tested package SHA-256 can be checked against the tag-built artifact.
        const checksum = crc32(data);
        if (name.length > 0xFFFF || data.length > 0xFFFFFFFF) {
            throw new Error(`zip entry too large: ${entry.path}`);
        }
        const local = Buffer.alloc(30);
        local.writeUInt32LE(ZIP_LOCAL_FILE, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(ZIP_UTF8_FLAG, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(ZIP_DOS_DATE, 12);
        local.writeUInt32LE(checksum, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        localParts.push(local, name, data);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(ZIP_CENTRAL_FILE, 0);
        central.writeUInt16LE(0x031E, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(ZIP_UTF8_FLAG, 8);
        central.writeUInt16LE(0, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(ZIP_DOS_DATE, 14);
        central.writeUInt32LE(checksum, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
        central.writeUInt32LE(offset, 42);
        centralParts.push(central, name);

        offset += local.length + name.length + data.length;
        if (offset > 0xFFFFFFFF) {
            throw new Error("zip archive exceeds 4 GiB");
        }
    }
    const centralDirectory = Buffer.concat(centralParts);
    if (offset + centralDirectory.length > 0xFFFFFFFF) {
        throw new Error("zip archive exceeds 4 GiB");
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(ZIP_END_OF_CENTRAL, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralDirectory.length, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);
    return Buffer.concat([...localParts, centralDirectory, end]);
}

export function readZip(buffer) {
    let eocd = -1;
    for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 0xFFFF); i--) {
        if (buffer.readUInt32LE(i) === ZIP_END_OF_CENTRAL) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) {
        throw new Error("not a zip file: missing end of central directory");
    }
    const count = buffer.readUInt16LE(eocd + 10);
    const centralSize = buffer.readUInt32LE(eocd + 12);
    const centralOffset = buffer.readUInt32LE(eocd + 16);
    if (centralOffset + centralSize > buffer.length) {
        throw new Error("invalid zip central directory bounds");
    }
    const entries = [];
    let p = centralOffset;
    for (let i = 0; i < count; i++) {
        if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== ZIP_CENTRAL_FILE) {
            throw new Error("invalid zip central directory entry");
        }
        const method = buffer.readUInt16LE(p + 10);
        const expectedCrc = buffer.readUInt32LE(p + 16);
        const compressedSize = buffer.readUInt32LE(p + 20);
        const uncompressedSize = buffer.readUInt32LE(p + 24);
        const nameLen = buffer.readUInt16LE(p + 28);
        const extraLen = buffer.readUInt16LE(p + 30);
        const commentLen = buffer.readUInt16LE(p + 32);
        const localOffset = buffer.readUInt32LE(p + 42);
        const name = buffer.subarray(p + 46, p + 46 + nameLen).toString("utf8");
        if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== ZIP_LOCAL_FILE) {
            throw new Error(`invalid zip local header for ${name}`);
        }
        const localNameLen = buffer.readUInt16LE(localOffset + 26);
        const localExtraLen = buffer.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + localNameLen + localExtraLen;
        const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
        if (compressed.length !== compressedSize) {
            throw new Error(`truncated zip data for ${name}`);
        }
        const data = method === 8
            ? inflateRawSync(compressed)
            : method === 0
                ? Buffer.from(compressed)
                : (() => {
                        throw new Error(`unsupported zip method ${method} for ${name}`);
                    })();
        if (data.length !== uncompressedSize) {
            throw new Error(`zip size mismatch for ${name}`);
        }
        if (crc32(data) !== expectedCrc) {
            throw new Error(`zip CRC mismatch for ${name}`);
        }
        entries.push({ path: name, data });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

export function writePluginPackage({ root, pluginDir = join(root, "apps/plugin"), expectedVersion, outFile = join(root, "package.zip") }) {
    rmSync(outFile, { force: true });
    const { manifest, entries } = collectPluginPackage({ root, pluginDir, expectedVersion });
    const zip = buildZip(entries);
    const verified = readZip(zip);
    if (verified.length !== entries.length || verified.some((entry, index) => (
        entry.path !== entries[index].path || !entry.data.equals(entries[index].data)
    ))) {
        throw new Error("zip self-check failed: archive entries differ from inputs");
    }
    writeFileSync(outFile, zip);
    return {
        outFile,
        version: manifest.version,
        sha256: sha256(zip),
        bytes: zip.length,
        entries: entries.map(entry => ({
            path: entry.path,
            size: entry.data.length,
            sha256: sha256(entry.data),
        })),
    };
}
