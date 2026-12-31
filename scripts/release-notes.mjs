#!/usr/bin/env node
/**
 * Validate release tag/version/changelog/record and write the GitHub Release notes file.
 * Usage:
 *   node scripts/release-notes.mjs --check --tag v0.1.0 [--package-sha256 <sha256>]
 *   node scripts/release-notes.mjs --tag v0.1.0 --commit <sha> --run-url <url> --package-sha256 <sha256> --out release-notes.md
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
    extractChangelogSection,
    renderReleaseNotes,
    validateReleaseRecord,
    validateTag,
} from "./lib/releaseCheck.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

function fail(message) {
    console.error(message);
    process.exit(1);
}

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--check") {
            args.check = true;
            continue;
        }
        if (!arg.startsWith("--")) {
            fail(`Unexpected argument: ${arg}`);
        }
        const eq = arg.indexOf("=");
        const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
        let value;
        if (eq !== -1) {
            value = arg.slice(eq + 1);
        } else {
            if (i + 1 >= argv.length) {
                fail(`--${key} requires a value`);
            }
            value = argv[++i];
        }
        args[key] = value;
    }
    return args;
}

const args = parseArgs(process.argv.slice(2));
const required = args.check ? ["tag"] : ["tag", "commit", "run-url", "package-sha256"];
for (const key of required) {
    if (!args[key]) {
        fail(`Missing required option --${key}`);
    }
}

const manifest = JSON.parse(readFileSync(join(root, "apps/plugin/plugin.json"), "utf8"));
const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
const issues = [...validateTag(args.tag, manifest.version)];

const version = /^v\d+\.\d+\.\d+$/.test(args.tag) ? args.tag.slice(1) : "";
const changelogResult = version
    ? extractChangelogSection(changelog, version)
    : { section: null, issues: [] };
issues.push(...changelogResult.issues);

const recordPath = args.record ? resolve(args.record) : join(root, "docs/release-records", `${args.tag}.md`);
let record = "";
let recordSha = null;
if (existsSync(recordPath)) {
    record = readFileSync(recordPath, "utf8");
    const recordResult = validateReleaseRecord(record, args.tag);
    issues.push(...recordResult.issues);
    recordSha = recordResult.packageSha256;
} else {
    issues.push(`release record not found: ${recordPath}`);
}

const cliSha = args["package-sha256"];
if (cliSha !== undefined) {
    if (!/^[0-9a-f]{64}$/i.test(cliSha)) {
        issues.push("--package-sha256 must be 64 hexadecimal characters");
    } else if (recordSha && cliSha.toLowerCase() !== recordSha) {
        issues.push(`release record Package SHA-256 ${recordSha} does not match package.zip SHA-256 ${cliSha.toLowerCase()}`);
    }
}

if (issues.length > 0) {
    console.error(`Release validation failed:\n${issues.map(issue => `- ${issue}`).join("\n")}`);
    process.exit(1);
}

if (args.check) {
    console.log(`Release metadata valid for ${args.tag}${recordSha ? ` (package.zip SHA-256 ${recordSha})` : ""}`);
    process.exit(0);
}

try {
    const notes = renderReleaseNotes({
        tag: args.tag,
        commit: args.commit,
        runUrl: args["run-url"],
        packageSha256: args["package-sha256"],
        section: changelogResult.section,
        record,
    });
    const outFile = resolve(args.out ?? "release-notes.md");
    writeFileSync(outFile, `${notes.trimEnd()}\n`);
    console.log(`Wrote release notes for ${args.tag} → ${outFile}`);
} catch (error) {
    fail(error instanceof Error ? error.message : String(error));
}
