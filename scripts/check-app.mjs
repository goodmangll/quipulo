#!/usr/bin/env node
/**
 * App-side gates — G1 bundle freshness · G2 duplicate semantics · (optional) G3 release manifest.
 *
 * Usage:
 *   node scripts/check-app.mjs                       # G1 + G2 (G1 runs only when a build artifact exists)
 *   node scripts/check-app.mjs --apk <path.apk>      # also run G3 (needs aapt2)
 *   pnpm check:app
 *
 * Exit code: 1 if there are issues.
 *
 * The rules themselves live in `scripts/lib/appGuards.mjs` (pure logic, unit-tested); this script only
 * "reads real files → feeds rules → prints → sets exit code".
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
    applyKnownDebt, checkApkManifest, checkAppLayout, checkBundleFresh, checkNoDuplicateSemantics, JS_SOURCE_ROOTS,
} from "./lib/appGuards.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set(["node_modules", "dist", ".local", ".git", "android", "ios", ".expo"]);

/** The built JS bundle may live in these locations (moved between Expo / RN versions) */
const BUNDLE_CANDIDATES = [
    "apps/app/android/app/build/generated/assets/react/release/index.android.bundle",
    "apps/app/android/app/build/intermediates/assets/release/mergeReleaseAssets/index.android.bundle",
];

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
        } else if (/\.(?:ts|tsx|mjs|js)$/.test(name)) {
            out.push(p);
        }
    }
    return out;
}

/** @param {string} title @param {{ ok: boolean, issues: { file: string, line?: number, message: string }[] }} r @param {string} [skipNote] */
function report(title, r, skipNote) {
    if (skipNote) {
        console.log(`  ○ ${title}: skipped — ${skipNote}`);
        return;
    }
    if (r.ok) {
        console.log(`  ✓ ${title}`);
        return;
    }
    console.log(`  ✗ ${title}`);
    for (const i of r.issues) {
        console.log(`      ${i.file}${i.line ? `:${i.line}` : ""}  ${i.message}`);
    }
}

let failed = false;

/* ── G1b: layout check (must run first, or later checks may spin on nothing) ── */
{
    const r = checkAppLayout(rel => existsSync(join(root, rel)));
    report("G1b layout self-check", r);
    if (!r.ok) {
        failed = true;
    }
}

/* ── G1: JS bundle freshness ────────────────────────────────────────────────── */
{
    const bundle = BUNDLE_CANDIDATES.map(p => join(root, p)).find(existsSync);
    const sources = JS_SOURCE_ROOTS.flatMap(rel =>
        walk(join(root, rel)).map(p => ({ path: relative(root, p), mtimeMs: statSync(p).mtimeMs })),
    );
    if (!bundle) {
        report("G1 JS bundle freshness", { ok: true, issues: [] }, "not built yet (no index.android.bundle found)");
    } else {
        const st = statSync(bundle);
        const r = checkBundleFresh({ bundleMtimeMs: st.mtimeMs, bundleSize: st.size, sources });
        report("G1 JS bundle freshness", r);
        if (!r.ok) {
            failed = true;
        }
    }
}

/* ── G2: duplicate semantics ─────────────────────────────────────────────────── */
{
    const files = ["apps", "packages", "scripts"]
        .flatMap(d => walk(join(root, d)))
        .filter(p => /\.[cm]?[jt]sx?$/.test(p))
        .map(p => ({ path: relative(root, p), text: readFileSync(p, "utf8") }));
    // Compute everything with zero tolerance, then subtract registered duplicate-semantics debt
    // (and watch the count, which can only tighten)
    const raw = checkNoDuplicateSemantics(files);
    const r = applyKnownDebt(raw);
    report(`G2 duplicate semantics (${files.length} files scanned · ${raw.issues.length} registered debt)`, r);
    if (!r.ok) {
        failed = true;
    }
}

/* ── G3: release manifest (runs only with --apk) ───────────────────────────── */
{
    const idx = process.argv.indexOf("--apk");
    const apk = idx >= 0 ? resolve(process.argv[idx + 1] ?? "") : null;
    if (!apk) {
        report("G3 release manifest", { ok: true, issues: [] }, "--apk not provided");
    } else if (!existsSync(apk)) {
        report("G3 release manifest", { ok: false, issues: [{ file: apk, message: "APK not found" }] });
        failed = true;
    } else {
        const aapt = findAapt2();
        if (!aapt) {
            report("G3 release manifest", { ok: false, issues: [{ file: "aapt2", message: "aapt2 not found (set ANDROID_HOME or install build-tools)" }] });
            failed = true;
        } else {
            const badging = execFileSync(aapt, ["dump", "badging", apk], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
            // ★ Read expected values **fresh** from `apps/app/app.json`, never hardcode: this once
            //   hardcoded an old package name; after drifting from app.json, the gate reported a wrong
            //   package name even for a **fully correct APK**. Package/display name are external contract;
            //   a hardcoded copy will always drift from app.json.
            const appJson = JSON.parse(readFileSync(join(root, "apps/app/app.json"), "utf8"));
            const expo = appJson.expo ?? {};
            const expectedId = expo.android?.package;
            const expectedLabel = expo.name;
            if (!expectedId || !expectedLabel) {
                report("G3 release manifest", {
                    ok: false,
                    issues: [{ file: "apps/app/app.json", message: "Missing expo.android.package / expo.name — G3 derives its expectations from them" }],
                });
                failed = true;
            } else {
                const r = checkApkManifest(badging, {
                    applicationId: expectedId,
                    label: expectedLabel,
                    abi: "arm64-v8a",
                });
                report(`G3 release manifest (expected ${expectedId} / ${expectedLabel})`, r);
                if (!r.ok) {
                    failed = true;
                }
            }
        }
    }
}

function findAapt2() {
    const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
    if (!sdk) {
        return null;
    }
    const dir = join(sdk, "build-tools");
    if (!existsSync(dir)) {
        return null;
    }
    const versions = readdirSync(dir).sort().reverse();
    for (const v of versions) {
        const p = join(dir, v, "aapt2");
        if (existsSync(p)) {
            return p;
        }
    }
    return null;
}

process.exit(failed ? 1 : 0);
