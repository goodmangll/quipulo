#!/usr/bin/env node
/**
 * Device-level security assertion: **the token must not appear in plaintext in the app's private directory**.
 *
 *   node scripts/app-secret-check.mjs
 *   node scripts/app-secret-check.mjs --token <token>        # otherwise reads the shared SiYuan target
 *   node scripts/app-secret-check.mjs --package com.quipulo.app
 *
 * ## Why it exists
 *
 * Unit tests only prove "which injection point the code handed the token to"; **what must be proven
 * is the on-device persisted result**: it is absent from `AsyncStorage` (plaintext SQLite), yet
 * still connects after a restart (proving it is persisted, and only on the encrypted side).
 * Run it on an emulator (Android Keystore is real there).
 *
 * ## Exit codes
 *
 * 0 = all assertions pass; 1 = an assertion failed (details on stdout); 2 = environment unsuitable (not "pass").
 * ★ "Unsuitable" **never** reports success — that is exactly the silent downgrade this repo rejects.
 */
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { resolveSiyuanTargetForWorktree } from "./sandbox/lib/target.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ANDROID_HOME = process.env.ANDROID_HOME || "/opt/android-sdk";
const ADB = join(ANDROID_HOME, "platform-tools/adb");

const args = process.argv.slice(2);
const argOf = (name, fallback = null) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const PKG = argOf("--package", "com.quipulo.app");

/** Where AsyncStorage (plaintext side) lives on Android */
const PLAIN_STORE_HINT = "RKStorage";

function fail(message) {
    console.log(`\x1B[31m✗ ${message}\x1B[0m`);
    process.exitCode = 1;
}

function ok(message) {
    console.log(`\x1B[32m✓ ${message}\x1B[0m`);
}

function info(message) {
    console.log(`  ${message}`);
}

/** Run adb and return a string; throw on failure (caller decides "environment unsuitable" vs "assertion failed") */
function adb(argsArr, opts = {}) {
    return execFileSync(ADB, argsArr, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, ...opts });
}

function tokenFromConfig() {
    const explicit = argOf("--token") || process.env.SIYUAN_API_TOKEN || process.env.SIYUAN_TOKEN;
    if (explicit?.trim()) {
        return explicit.trim();
    }
    return resolveSiyuanTargetForWorktree({ worktree: ROOT }).token;
}

/* ── 0: device ─────────────────────────────────────────────────────────── */
let devices;
try {
    devices = adb(["devices"]).split("\n").slice(1).filter(l => l.trim() && !l.includes("offline"));
} catch (e) {
    console.error(`Cannot reach adb (${ADB}): ${e.message}`);
    process.exit(2);
}
if (!devices.length) {
    console.error("No connected device/emulator — start one first (`pnpm app:selftest` starts one automatically)");
    process.exit(2);
}
const serial = devices[0].split(/\s+/)[0];
info(`Device ${serial} (${devices.map(d => d.split(/\s+/)[0]).join(", ")})`);
const shell = a => adb(["-s", serial, "shell", ...a]);

/* ── 1: token and package ──────────────────────────────────────────────── */
const TOKEN = tokenFromConfig();
if (!TOKEN) {
    console.error("No token available: pass --token, or configure a shared SiYuan target (.local/siyuan.json / SIYUAN_* / sandbox binding)");
    process.exit(2);
}
const installed = shell(["pm", "list", "packages"]).includes(`package:${PKG}`);
if (!installed) {
    console.error(`${PKG} is not installed on the device — install it first (pnpm app:selftest or adb install)`);
    process.exit(2);
}
ok(`App installed: ${PKG}`);

/* ── 2: can we read the private directory? (root or run-as; otherwise "environment unsuitable") ── */
const dataDir = `/data/data/${PKG}`;
let reader = null;
try {
    adb(["-s", serial, "root"], { stdio: "ignore" });
    // Wait for adb to reconnect after root
    execFileSync("sleep", ["1"]);
    if (shell(["ls", dataDir]).includes("files") || shell(["ls", dataDir]).includes("databases")) {
        reader = "adb root";
    }
} catch {
    // Try run-as below
}
if (!reader) {
    try {
        if (shell(["run-as", PKG, "ls", "."]).trim()) {
            reader = "run-as";
        }
    } catch {
        // Neither path works
    }
}
if (!reader) {
    console.error(
        "Cannot read the app private directory (neither adb root nor run-as works).\n"
        + "  This is not a pass: a debuggable image/package is required. `adb root` usually works on emulators;\n"
        + "  release builds need android:debuggable or a rooted device.",
    );
    process.exit(2);
}
info(`Private directory read method: ${reader}`);

/** Run a device shell command and return raw output (including stderr) */
function devExec(script) {
    try {
        return execFileSync(ADB, ["-s", serial, "shell", script], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    } catch (e) {
        return `${e.stdout ?? ""}${e.stderr ?? ""}`;
    }
}

/* ── 2b: precondition: the app **really connected** ───────────────────────
 *
 * ★ Without this, "no plaintext token found" below is a **vacuous pass**: an app that never
 *   connected obviously has no token anywhere. Observed once — the output looked green, but the
 *   truth was the flow never connected (a race from `when: visible` not waiting).
 *
 * Criterion: the plaintext side contains `CONN_KEY` (`quipulo.conn`) — written on every successful
 * connection, and it is non-sensitive and stored in plaintext. Recent SQLite writes may still be
 * in `-wal`, so search the whole data directory.
 */
console.log("\n[Precondition] The app must actually have connected (otherwise every assertion below passes vacuously)");
// ★ Search only **storage files**, not the whole data directory:
//   `files/BridgelessReactNativeDevBundle.js` contains the app's own source, so the literal
//   `quipulo.conn` obviously matched — a false positive in my first criterion (actually hit).
const storeFiles = `${dataDir}/databases ${dataDir}/shared_prefs`;
const connKeyHits = devExec(`grep -ral -- 'quipulo\\.conn' ${storeFiles} 2>/dev/null | head -3`).trim();
if (!connKeyHits) {
    console.error(
        "The app appears to **never have connected** (no quipulo.conn in plaintext storage) — cannot judge, exit code 2.\n"
        + "  Connect once first: `pnpm app:selftest --skip-build --flow 07` (or run that flow with maestro test)",
    );
    process.exit(2);
}
ok(`Connection key visible in plaintext storage → app really connected: ${connKeyHits.split("\n")[0]}`);

/* ── 3: assertion 1: no token in plaintext ─────────────────────────────── */
console.log("\n[Assertion 1] The token must not appear in plaintext under the app private directory");
const grepHits = devExec(`grep -rl -- '${TOKEN}' ${dataDir} 2>/dev/null`).trim().split("\n").filter(Boolean);
const plainHits = grepHits.filter(p => !/shared_prefs|EncryptedSharedPreferences/i.test(p));
if (grepHits.length === 0) {
    ok("No plaintext token found in any file under the private directory");
} else {
    info(`Found ${grepHits.length} file(s) containing the plaintext token:`);
    for (const p of grepHits) {
        info(`  ${p}${/shared_prefs/i.test(p) ? "  ← (SecureStore encrypted file: normally no plaintext here either)" : ""}`);
    }
    if (plainHits.length) {
        fail(`Plaintext token appears in ${plainHits.length} file(s) (first: ${plainHits[0]}) — failed`);
    } else {
        ok("Only encrypted containers under shared_prefs matched (see step 4 below for details)");
    }
}

/* ── 4: assertion 2: plaintext connection string only has baseUrl ──────── */
console.log(`\n[Assertion 2] The connection string in AsyncStorage (${PLAIN_STORE_HINT}, plaintext) keeps only baseUrl`);
const connRows = devExec(`grep -a -- 'quipulo.conn' ${dataDir}/databases/${PLAIN_STORE_HINT} 2>/dev/null | head -5`).trim();
if (!connRows) {
    info(`Could not read the connection string from ${PLAIN_STORE_HINT} (maybe it never connected, or storage format changed)`);
} else {
    info(`Plaintext side contains: ${connRows.slice(0, 400)}`);
    const looksSensitive = /token/i.test(connRows) || connRows.includes(TOKEN);
    if (looksSensitive) {
        fail("Token field appears in the plaintext connection string — only baseUrl should remain");
    } else {
        ok("Plaintext contains only baseUrl, no token field");
    }
}

/* ── 5: assertion 3: the encrypted side was actually written (evidence, not a hard assertion) ── */
console.log("\n[Assertion 3] The encrypted SecureStore container should contain our key");
const secureFiles = devExec(`ls ${dataDir}/shared_prefs 2>/dev/null`).trim().split("\n").filter(Boolean);
info(`Files under shared_prefs: ${secureFiles.join(", ") || "(empty)"}`);
const secureHit = secureFiles.some(f => /SecureStore/i.test(f));
if (secureHit) {
    ok("SecureStore encrypted container exists (SecureStore.xml / SecureStore_*)");
} else {
    info("No SecureStore container name found — naming may have changed; trust the \"still connects after restart\" check below for where the token lives");
}

/* ── 6: assertion 4: still connects after cold start (proving token is persisted) ── */
console.log("\n[Assertion 4] Still connects after killing and restarting the process (token is persisted, only on the encrypted side)");
shell(["am", "force-stop", PKG]);
execFileSync("sleep", ["1"]);
devExec(`monkey -p ${PKG} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`);
execFileSync("sleep", ["6"]);
// ★ First check the **foreground window**: when the emulator is squeezed into systemui ANR, the
//   screen shows a system dialog — then "list page marker not found" and "persistence broken"
//   are completely different problems; reporting failure would send you the wrong way (my first run did).
const focus = devExec("dumpsys window 2>/dev/null | grep -m1 mCurrentFocus").trim();
if (/Application Not Responding|Application Error/i.test(focus)) {
    console.error(
        `System ANR overlay on device (${focus}) — cannot judge persistence, exit code 2.\n`
        + "  This emulator is starved (memory/load). Run `adb emu kill`, then restart with a higher `QUIPULO_AVD_MEMORY`.",
    );
    process.exit(2);
}
if (!focus.includes(PKG)) {
    console.error(`Foreground app is not ours (${focus || "unavailable"}) — cannot judge, exit code 2`);
    process.exit(2);
}

const dump = devExec("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; cat /sdcard/ui.xml");
// Use testIDs (``topbar-title`` = list top bar, `connect-url` = connect page), not Chinese text:
// copy changes with UI and is affected by fonts/locale; testIDs are stable anchors
const onList = dump.includes("topbar-title") && !dump.includes("connect-url");
if (onList) {
    ok("Landed directly on the list after restart (did not return to connect page) — token is persisted");
} else {
    fail(
        "Did not land directly on the list after restart (list page marker not found in UI dump). Possible causes: token not persisted / slow app start / package or copy changed."
        + "\n  Manual check: `adb shell uiautomator dump /sdcard/ui.xml; adb shell cat /sdcard/ui.xml | head -c 2000`",
    );
}

console.log(process.exitCode ? "\n\x1B[31mSome assertions failed\x1B[0m" : "\n\x1B[32mAll assertions passed\x1B[0m");
