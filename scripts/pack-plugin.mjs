#!/usr/bin/env node
/**
 * Build a validated release package.zip from the plugin build and runtime assets.
 * Usage: `pnpm pack:plugin` or `node scripts/pack-plugin.mjs [--expected-version 0.1.0] [--out package.zip]`.
 */
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { PluginPackageError, writePluginPackage } from "./lib/pluginPackage.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

function fail(message) {
    console.error(message);
    process.exit(1);
}

const args = process.argv.slice(2);
let expectedVersion;
let outFile;
let skipBuild = false;

for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
        continue;
    }
    if (arg === "--expected-version") {
        if (i + 1 >= args.length) {
            fail("--expected-version requires a value");
        }
        expectedVersion = args[++i];
    } else if (arg === "--out") {
        if (i + 1 >= args.length) {
            fail("--out requires a value");
        }
        outFile = resolve(args[++i]);
    } else if (arg === "--skip-build") {
        skipBuild = true;
    } else {
        fail(`Unknown option: ${arg}`);
    }
}

const targetOut = outFile ?? join(root, "package.zip");
rmSync(targetOut, { force: true });

if (!skipBuild) {
    const result = spawnSync("pnpm", ["--filter", "@quipulo/plugin", "build"], {
        cwd: root,
        stdio: "inherit",
    });
    if (result.error) {
        fail(`Failed to start plugin build: ${result.error.message}`);
    }
    if (result.status !== 0) {
        process.exit(result.status ?? 1);
    }
}

try {
    const result = writePluginPackage({ root, expectedVersion, outFile: targetOut });
    console.log(`Packed siyuan-plugin-quipulo@${result.version} → ${result.outFile}`);
    console.log(`  entries: ${result.entries.length}, bytes: ${result.bytes}, sha256: ${result.sha256}`);
    for (const entry of result.entries) {
        console.log(`  - ${entry.path} (${entry.size} bytes)`);
    }
} catch (error) {
    if (error instanceof PluginPackageError) {
        console.error(error.message);
        process.exit(1);
    }
    throw error;
}
