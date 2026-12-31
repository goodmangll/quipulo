#!/usr/bin/env node
/**
 * Repo-level gates — one-way dependencies · package dependency policies · kernel.js has zero DOM · alias consistency.
 *
 * Usage: `node scripts/check-deps.mjs` (or `pnpm check:deps`)
 * Exit code: 1 if there are issues.
 *
 * The rules themselves live in `scripts/lib/checkDeps.mjs` (pure logic, unit-tested); this script only
 * "reads real files → feeds rules → prints → sets exit code".
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { PACKAGE_SRC } from "../vite.aliases.mjs";
import {
    checkAliasConsistency,
    checkKernelArtifact, checkPackagePolicies, checkSourceDeps, PACKAGE_FORBIDDEN,
} from "./lib/checkDeps.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Directories to skip */
const SKIP = new Set(["node_modules", "dist", ".local", ".git"]);

function walk(dir) {
    const out = [];
    if (!existsSync(dir)) {
        return out;
    }
    for (const name of readdirSync(dir)) {
        if (SKIP.has(name)) {
            continue;
        }
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
            out.push(...walk(p));
        } else if (/\.(?:ts|tsx|mjs)$/.test(name)) {
            out.push(p);
        }
    }
    return out;
}

const rel = p => relative(root, p).split("\\").join("/");

/** Read a file (with its text; rules need path + text) */
const read = p => ({ path: rel(p), text: readFileSync(p, "utf-8") });

// ── Scan scope ───────────────────────────────────────────────────────────────
// Dependency direction: source of all packages
const packageFiles = Object.values(PACKAGE_SRC).flatMap(dir => walk(join(root, dir))).map(read);

const issues = [];
issues.push(...checkSourceDeps(packageFiles));
// New packages must declare their policy in PACKAGE_FORBIDDEN, or they silently go unmanaged
issues.push(...checkPackagePolicies({ packageSrc: PACKAGE_SRC, policies: PACKAGE_FORBIDDEN }));

// ── Single source of aliases: vite.aliases.mjs and tsconfig paths must match ──
// paths are declared in tsconfig.base.json (projects extend it), so read base here.
// Use TS's own parser rather than JSON.parse — tsconfig allows comments (JSONC).
const basePath = join(root, "tsconfig.base.json");
const readResult = ts.readConfigFile(basePath, f => readFileSync(f, "utf-8"));
if (readResult.error) {
    issues.push({ path: "tsconfig.base.json", message: "Unable to read (not valid JSONC)" });
} else {
    issues.push(...checkAliasConsistency({
        packageSrc: PACKAGE_SRC,
        tsPaths: readResult.config.compilerOptions?.paths,
    }));
}

// ── kernel.js artifact has zero DOM (only checked if built; build then check) ──
const kernelDist = join(root, "apps/plugin/dist/kernel.js");
if (existsSync(kernelDist)) {
    issues.push(...checkKernelArtifact(readFileSync(kernelDist, "utf-8")));
}

// ── Report ───────────────────────────────────────────────────────────────────
if (issues.length === 0) {
    console.log(`✓ All gates passed (dependency direction: ${packageFiles.length} package source files)`);
    process.exit(0);
}
console.error(`✗ ${issues.length} gate violation(s):\n`);
for (const it of issues) {
    console.error(`  ${it.path}\n      ${it.message}`);
}
console.error("");
process.exit(1);
