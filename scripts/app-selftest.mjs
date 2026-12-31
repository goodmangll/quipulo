#!/usr/bin/env node
/**
 * Quipulo App · end-to-end self-test (local)
 *
 * One command chains "build → start emulator → install → run flows" so **app developers can verify it themselves**.
 *
 *   node scripts/app-selftest.mjs                 # full flow
 *   node scripts/app-selftest.mjs --skip-build     # run directly (saves 5 minutes when JS unchanged)
 *   node scripts/app-selftest.mjs --flow 01        # run only one flow
 *
 * ## Why debug build + Metro, not release
 *
 * Release runs R8 (`minifyReleaseWithR8`) + `lintVital`, measured to hit
 * `OutOfMemoryError: Metaspace` on a 15G / 4-core machine (failed three times in a row). Debug skips
 * those two steps, has a much lower memory peak, and **JS changes need no native rebuild** — the only
 * practical form of "edit and test". The cost is needing a persistent Metro (this script starts/reuses it).
 *
 * ## Why the token is read from a file, not passed as an argument
 *
 * A token on the command line goes into shell history and the process list. Resolve it through the
 * shared SiYuan target resolver (`.local/siyuan.json`, sandbox binding, env, default token file).
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { resolveSiyuanTargetForWorktree } from "./sandbox/lib/target.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = resolveSiyuanTargetForWorktree({ worktree: ROOT });
const APP = join(ROOT, "apps/app");
const ANDROID_DIR = join(APP, "android");
const APK = join(ANDROID_DIR, "app/build/outputs/apk/debug/app-debug.apk");

const ANDROID_HOME = process.env.ANDROID_HOME || "/opt/android-sdk";
const ADB = join(ANDROID_HOME, "platform-tools/adb");
/** Maestro location: defaults to `~/.maestro/bin/maestro`; override with `MAESTRO_BIN` (used by CI) */
const MAESTRO = process.env.MAESTRO_BIN || join(homedir(), ".maestro/bin/maestro");

/**
 * ★ JDK must be 17, and the path must not be hardcoded.
 *
 * The default local JDK is 27, where AGP's `JdkImageTransform` fails (`jlink` errors); CI's
 * setup-java installs Temurin 17 with `JAVA_HOME_17_X64`. Search in order:
 * `JAVA_HOME_17` → `JAVA_HOME` → common local paths, and print the chosen one.
 */
function pickJavaHome() {
    const candidates = [
        process.env.JAVA_HOME_17,
        process.env.JAVA_HOME,
        "/usr/lib/jvm/java-17-openjdk",
    ].filter(Boolean);
    for (const c of candidates) {
        if (existsSync(join(c, "bin", "java"))) {
            return c;
        }
    }
    return "";
}

const JAVA_HOME = pickJavaHome();

const args = process.argv.slice(2);
const skipBuild = args.includes("--skip-build");
const onlyFlow = args.includes("--flow") ? args[args.indexOf("--flow") + 1] : null;
const AVD = process.env.QUIPULO_AVD || "quipulo";
/**
 * Kernel target comes from the shared resolver: env > sandbox binding > `.local/siyuan.json` > defaults.
 * Linked worktrees without a sandbox/target resolve to no target instead of silently hitting production.
 */
const SIYUAN_URL = TARGET.api ?? "";

/* ── utilities ───────────────────────────────────────────────────────── */

const log = m => console.log(`\n\x1B[1m▸ ${m}\x1B[0m`);
const ok = m => console.log(`  \x1B[32m✓\x1B[0m ${m}`);

function run(cmd, cmdArgs, opts = {}) {
    const r = spawnSync(cmd, cmdArgs, { stdio: "inherit", ...opts });
    return r.status === 0;
}

function capture(cmd, cmdArgs) {
    const r = spawnSync(cmd, cmdArgs, { encoding: "utf8" });
    return (r.stdout || "").trim();
}

function fail(msg, hint) {
    console.error(`\n\x1B[31m✗ ${msg}\x1B[0m`);
    if (hint) { console.error(`  ${hint}`); }
    process.exit(1);
}

/* ── 0. preflight checks ─────────────────────────────────────────────── */

log("Checking environment");
if (!existsSync(ADB)) { fail(`adb not found: ${ADB}`, "Set ANDROID_HOME to the Android SDK"); }
ok(`adb ${ADB}`);
if (!existsSync(MAESTRO)) {
    fail(`Maestro not found: ${MAESTRO}`, "Install: curl -Ls https://get.maestro.mobile.dev | bash (use a gh-proxy mirror if needed)");
}
ok(`maestro ${MAESTRO}`);
if (!JAVA_HOME || !existsSync(join(JAVA_HOME, "bin/java"))) {
    fail(
        "JDK 17 not found",
        "Checked: JAVA_HOME_17 / JAVA_HOME / /usr/lib/jvm/java-17-openjdk — none is a usable JDK.\n"
        + "    Local: `pacman -S jdk17-openjdk`; CI: actions/setup-java with 17.",
    );
}
ok(`JDK ${capture(join(JAVA_HOME, "bin/java"), ["-version"]).split("\n")[0] || "17"}`);
if (!TARGET.api || !TARGET.token) {
    fail(
        `Cannot resolve SiYuan target: ${TARGET.missingReason ?? TARGET.configError ?? "not configured"}`,
        "Run pnpm sandbox create in a linked worktree, set SIYUAN_API_URL + SIYUAN_API_TOKEN, or write .local/siyuan.json",
    );
}
const TOKEN = TARGET.token;

// Fail early: confirm Java is truly UTF-8 "with LANG=C.UTF-8".
// Otherwise Maestro reads Chinese in flows as `???`, and the error only says "some text not visible" —
// hiding the root cause (see the LANG comment in env below).
{
    const enc = spawnSync("bash", ["-c",
        `LANG=C.UTF-8 LC_ALL=C.UTF-8 ${join(JAVA_HOME, "bin/java")} -XshowSettings:properties -version 2>&1 | grep 'file.encoding'`,
    ], { encoding: "utf8" }).stdout || "";
    if (!/UTF-8/i.test(enc)) {
        fail(`Java file.encoding is not UTF-8: ${enc.trim()}`,
            "Maestro will read Chinese in flows as ???; ensure this JDK supports the C.UTF-8 locale");
    }
    ok(`Java encoding ${enc.trim().split("= ")[1]}`);
}

const env = {
    ...process.env,
    ANDROID_HOME,
    ANDROID_SDK_ROOT: ANDROID_HOME,
    JAVA_HOME,
    /**
     * ★ The locale must be UTF-8, or Maestro turns all Chinese in flow files into `???`.
     *
     * Maestro is a JVM program and reads flow files with the JVM default encoding; locally `LANG`
     * is empty and `LC_CTYPE=POSIX` → Java's `file.encoding` degrades to `ANSI_X3.4-1968` (ASCII):
     *   · `assertVisible: "today"` becomes `"???"` → assertions always fail
     *   · screenshot archiving reports `Malformed input or input contains unmappable characters`
     * The same flow sent inline via MCP works fine (JSON carries a UTF-8 declaration) —
     * so this trap only appears when "running files" and is easily misdiagnosed as "wrong selector".
     */
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    PATH: `${join(JAVA_HOME, "bin")}:${join(ANDROID_HOME, "platform-tools")}:${join(homedir(), ".maestro/bin")}:${process.env.PATH}`,
};

/* ── 1. emulator: start one if none is running ──────────────────────── */

log("Emulator");
let serial = capture(ADB, ["devices"]).split("\n").slice(1).map(l => l.split(/\s+/)).find(c => c[1] === "device")?.[0];

if (!serial) {
    console.log(`  No running emulator → starting AVD "${AVD}" (headless)`);
    const p = spawn(join(ANDROID_HOME, "emulator/emulator"), [
        "-avd", AVD, "-port", "5554", "-no-window", "-no-audio", "-no-boot-anim",
        // Memory/cores adjustable: on a 15G machine building at the same time, a 3G emulator gets
        // squeezed into systemui ANR (observed: an ANR overlay breaks all UI assertions while reporting "element not visible")
        "-gpu", "swiftshader_indirect", "-no-snapshot",
        "-memory", process.env.QUIPULO_AVD_MEMORY || "3072",
        "-cores", process.env.QUIPULO_AVD_CORES || "3",
    ], { detached: true, stdio: "ignore", env });
    p.unref();
    process.stdout.write("  Waiting for boot");
    const ddl = Date.now() + 5 * 60_000;
    while (Date.now() < ddl) {
        const d = capture(ADB, ["devices"]).split("\n").slice(1).map(l => l.split(/\s+/)).find(c => c[1] === "device");
        if (d && capture(ADB, ["shell", "getprop", "sys.boot_completed"]) === "1") { serial = d[0]; break; }
        await new Promise(r => setTimeout(r, 3000));
        process.stdout.write(".");
    }
    console.log("");
    if (!serial) { fail("Emulator did not boot within 5 minutes", "Check the emulator log; also make sure another emulator is not competing for memory"); }
}
ok(`${serial} ready (Android ${capture(ADB, ["shell", "getprop", "ro.build.version.release"])})`);

/**
 * Dismiss system dialogs covering the screen.
 *
 * ★ Why needed: 20–30 seconds after a headless emulator's **cold boot**, systemui often throws a
 *   `System UI isn't responding` ANR dialog. It covers the whole app, so the flow's first
 *   `assertVisible` fails — reporting "element not found" while the root cause is "a system dialog
 *   on screen", very easily misread as an app bug. Real devices do not do this; it is a symptom of
 *   cold-boot resource pressure on pure emulators.
 *
 * Only dismiss `Application Not Responding` / `isn't responding` dialogs; leave other windows
 * alone — otherwise normal user screens would be dismissed too.
 */
function clearSystemDialogs() {
    const focus = capture(ADB, ["-s", serial, "shell", "dumpsys", "window"])
        .split("\n")
        .find(l => l.includes("mCurrentFocus")) || "";
    if (!/Not Responding|isn't responding/i.test(focus)) { return true; }
    console.log(`  Dismissing system ANR dialog: ${focus.trim().slice(0, 90)}`);
    capture(ADB, ["-s", serial, "shell", "input", "keyevent", "KEYCODE_BACK"]);
    spawnSync("sleep", ["2"]);
    return false;
}

/* ── 2. build debug APK ─────────────────────────────────────────────── */

/**
 * Cap gradle's memory peak.
 *
 * ★ Why needed, and why it must happen **here**: `android/` is generated by `expo prebuild`
 *   (gitignored), so any edit to `gradle.properties` **is lost on the next prebuild** — writing to
 *   generated files is the same as not writing.
 *
 * Measured locally (15G RAM, possibly with other emulators / agent sessions running):
 *   · default `-Xmx2048m` + `org.gradle.parallel=true` → `Gradle build daemon disappeared` (OOM killer)
 *   · `MaxMetaspaceSize=384m` too small → `OutOfMemoryError: Metaspace`
 *   · current set (1.5G heap / 640m Metaspace / parallel off / kotlin in-process) passes
 *   · still only passes in **single process**; avoid running two emulators before building
 */
function tuneGradle() {
    const f = join(ANDROID_DIR, "gradle.properties");
    if (!existsSync(f)) { return; }
    let s = readFileSync(f, "utf8");
    const set = (key, val) => {
        const re = new RegExp(`^${key.replace(/\./g, "\\.")}=.*$`, "m");
        if (re.test(s)) { s = s.replace(re, `${key}=${val}`); } else { s += `${s.endsWith("\n") ? "" : "\n"}${key}=${val}\n`; }
    };
    set("org.gradle.jvmargs", "-Xmx1536m -XX:MaxMetaspaceSize=640m");
    set("org.gradle.parallel", "false");
    set("kotlin.compiler.execution.strategy", "in-process");
    set("org.gradle.workers.max", "2");
    writeFileSync(f, s);
    console.log("  Tuned Gradle memory settings to fit this machine");
}

if (skipBuild && existsSync(APK)) {
    log("Skipping build (--skip-build)");
} else {
    log("Building debug APK (Xmx capped at 1.5G: release R8 hits Metaspace OOM on this machine)");
    if (!existsSync(join(ANDROID_DIR, "gradlew"))) {
        console.log("  android/ does not exist → running expo prebuild");
        if (!run("npx", ["expo", "prebuild", "--platform", "android", "--no-install"], { cwd: APP, env })) {
            fail("expo prebuild failed");
        }
        tuneGradle();
    } else {
        tuneGradle();
    }
    if (!run("./gradlew", ["assembleDebug", "--no-daemon", "-PreactNativeArchitectures=x86_64"], { cwd: ANDROID_DIR, env })) {
        fail("gradle assembleDebug failed", "Check the build errors above; stop other emulators if memory is tight");
    }
}
if (!existsSync(APK)) { fail(`APK not found: ${APK}`); }
ok(`APK ${(readFileSync(APK).length / 1024 / 1024).toFixed(0)} MB`);

/* ── 3. Metro (debug builds fetch the JS bundle from it) ────────────── */

log("Metro");

/**
 * **Ownership** of the listener on 8081 (who runs it, in which directory).
 *
 * ★ Why check: `curl /status` only says "someone answers", not "**this worktree** answers".
 *   Observed: a zombie Metro started from a **deleted** worktree (`quipulo-e2e`, deleted after merge)
 *   stayed alive, so:
 *     · the script "reused" it;
 *     · it resolved expo config from a vanished cwd → 500 on every request;
 *     · the app showed a full red screen (dev server returned response error code: 500),
 *       dragging the emulator's systemui into ANR;
 *     · the flow reported "element not visible" — miles from the real cause.
 *   So check ownership first, then decide reuse / take over / refuse.
 */
function metroOwner() {
    const r = spawnSync("bash", ["-c", "ss -ltnpH 'sport = :8081' 2>/dev/null | grep -oE 'pid=[0-9]+' | head -1"], { encoding: "utf8", env });
    const pid = (r.stdout ?? "").trim().replace("pid=", "");
    if (!pid) {
        return null;
    }
    const cwd = spawnSync("bash", ["-c", `readlink /proc/${pid}/cwd 2>/dev/null`], { encoding: "utf8", env }).stdout?.trim() ?? "";
    const cmd = spawnSync("bash", ["-c", `tr '\\0' ' ' < /proc/${pid}/cmdline 2>/dev/null | cut -c1-100`], { encoding: "utf8", env }).stdout?.trim() ?? "";
    return { pid, cwd, cmd };
}

const metroUp = (() => {
    const r = spawnSync("bash", ["-c", "curl -sf -o /dev/null http://127.0.0.1:8081/status"], { env });
    return r.status === 0;
})();

let reuseMetro = metroUp;
if (metroUp) {
    const owner = metroOwner();
    const mine = owner?.cwd === APP;
    if (mine) {
        ok(`Already running on 8081; reusing it (cwd is this worktree: ${APP})`);
    } else if (owner?.cwd.includes("(deleted)")) {
        // Zombie: its project directory no longer exists and **nobody can get a usable bundle** — killing it is safe, not "touching someone else's process"
        console.log(`\x1B[33m  Zombie Metro on 8081 (pid ${owner.pid}): ${owner.cmd}\n     Its cwd has been deleted: ${owner.cwd}\n     → This process is useless to everyone (bundle always 500); taking over\x1B[0m`);
        spawnSync("bash", ["-c", `kill ${owner.pid} 2>/dev/null; sleep 2`], { env });
        reuseMetro = false;
    } else if (process.argv.includes("--take-over-metro")) {
        console.log(`\x1B[33m  Taking over 8081: killing pid ${owner?.pid} (cwd ${owner?.cwd})\x1B[0m`);
        spawnSync("bash", ["-c", `kill ${owner?.pid} 2>/dev/null; sleep 2`], { env });
        reuseMetro = false;
    } else {
        fail(
            "Metro on 8081 belongs to **another directory**; it cannot be reused",
            `Owned by: ${owner?.cwd || "(unknown)"}\n     pid ${owner?.pid}: ${owner?.cmd}\n`
            + "     Debug builds hardcode the dev server to port 8081, so only one can run at a time.\n"
            + "     Stop it in that worktree, or pass `--take-over-metro` to let this script kill it.",
        );
    }
}

if (!reuseMetro) {
    const p = spawn("npx", ["expo", "start", "--port", "8081"], {
        cwd: APP, detached: true, stdio: "ignore", env,
    });
    p.unref();
    process.stdout.write("  Starting");
    const ddl = Date.now() + 60_000;
    let up = false;
    while (Date.now() < ddl) {
        const r = spawnSync("bash", ["-c", "curl -sf -o /dev/null http://127.0.0.1:8081/status"], { env });
        if (r.status === 0) { up = true; break; }
        await new Promise(r2 => setTimeout(r2, 2000));
        process.stdout.write(".");
    }
    console.log("");
    if (!up) { fail("Metro did not start within 60 seconds", "Run npx expo start --port 8081 manually to see the error"); }
    ok("Started");
}

// 8081 for Metro; reverse-forward the SiYuan port using `SIYUAN_URL`'s **actual port** —
// hardcoding 6807 would always fail against a sandbox (6901 etc.), even though the script supports switching kernels.
// ★ adb reverse is wiped when the adb server restarts, so reset it every time.
run(ADB, ["-s", serial, "reverse", "tcp:8081", "tcp:8081"], { env });
const KERNEL_PORT = new URL(SIYUAN_URL).port || "6807";
run(ADB, ["-s", serial, "reverse", `tcp:${KERNEL_PORT}`, `tcp:${KERNEL_PORT}`], { env });
ok(`adb reverse 8081 / ${KERNEL_PORT}`);

/* ── 4. install ─────────────────────────────────────────────────────── */

log("Installing");
if (!run(ADB, ["-s", serial, "install", "-r", APK], { env })) { fail("adb install failed"); }
ok("Installed");

// Warm-up: launch the app once so Metro finishes bundling and the system gets past cold-boot load.
// Without this, a flow's launchApp hits "cold start + ANR dialog" directly,
// causing random first-assertion failures (observed multiple times).
log("Warming up app (first Metro bundle ~80s, outside the flows)");
const PKG = "com.quipulo.app";
capture(ADB, ["-s", serial, "shell", "monkey", "-p", PKG, "-c", "android.intent.category.LAUNCHER", "1"]);
let warm = false;
for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 3000));
    clearSystemDialogs();
    const focus = capture(ADB, ["-s", serial, "shell", "dumpsys", "window"])
        .split("\n")
        .find(l => l.includes("mCurrentFocus")) || "";
    if (focus.includes(PKG)) { warm = true; break; }
}
// Give a few more seconds: UI drawn ≠ first interactive frame settled
if (warm) { await new Promise(r => setTimeout(r, 5000)); clearSystemDialogs(); }
capture(ADB, ["-s", serial, "shell", "am", "force-stop", PKG]);
if (warm) { ok("Ran once; bundle is cached"); } else { console.log("  ⚠ Warm-up timed out; continuing (may be slower)"); }

/* ── 5. run flows ───────────────────────────────────────────────────── */

log("Running Maestro flows");
const allFlows = readdirSync(join(APP, ".maestro/flows"))
    .filter(f => f.endsWith(".yaml"))
    .sort();
let targets = allFlows;
if (onlyFlow) {
    targets = allFlows.filter(f => f.startsWith(onlyFlow));
    if (targets.length === 0) { fail(`No flows match --flow ${onlyFlow}`); }
}

/**
 * ★ One Maestro process per flow, not all flows in one invocation.
 *
 * Why: Maestro starts a driver (device server) on the device. On 2–3 core emulators, after two or
 * three consecutive flows it dies with `DEADLINE_EXCEEDED` / `DeviceServerDiedException` —
 * reported as "inputText failed" though the root cause is a dead driver, not a bad flow.
 * One process per flow = fresh driver each time, much more stable in practice; the cost is a few
 * seconds of startup overhead per group.
 */
const results = [];
for (const f of targets) {
    console.log(`\n\x1B[2m── ${f} ──\x1B[0m`);

    /**
     * ★ Retry a failure once, and **state in the output which attempt passed**.
     *
     * Why: Maestro's on-device driver (device server) dies **under high local load** — reporting
     * `DeviceServerDiedException` / `DEADLINE_EXCEEDED`, usually on `inputText` (which hangs two
     * minutes before timing out). That error has **nothing to do** with whether the flow is correct;
     * just retry.
     *
     * Why not retry silently: that would mask genuinely flaky tests as green. So when the second
     * attempt passes, the original "why the first attempt failed" is printed verbatim.
     */
    const attempt = () => run(MAESTRO,
        ["test", join(APP, ".maestro/flows", f), "--udid", serial,
            "-e", `SIYUAN_URL=${SIYUAN_URL}`, "-e", `SIYUAN_TOKEN=${TOKEN}`],
        { cwd: APP, env });

    let passed = attempt(1);
    let retried = false;
    if (!passed) {
        console.log("  \x1B[33m↻ First attempt failed; retrying once (device server dies under host load, unrelated to flow correctness)\x1B[0m");
        await new Promise(r => setTimeout(r, 8000));
        clearSystemDialogs();
        passed = attempt(2);
        retried = true;
    }
    results.push([f, passed, retried]);
    console.log(passed ? "  \x1B[32m✓ Passed\x1B[0m" : "  \x1B[31m✗ Failed\x1B[0m");
    // Let the emulator breathe so the previous driver / background GC settles before the next flow
    await new Promise(r => setTimeout(r, 5000));
    clearSystemDialogs();
}

console.log("\n\x1B[1mSummary\x1B[0m");
for (const [f, p, r] of results) {
    console.log(`  ${p ? "\x1B[32m✓\x1B[0m" : "\x1B[31m✗\x1B[0m"} ${f}${p && r ? " \x1B[33m(passed on retry)\x1B[0m" : ""}`);
}
const passed = results.every(([, p]) => p) && results.length > 0;

/* ── 6. clean up test data ──────────────────────────────────────────── */

/**
 * Delete task documents created by these flows.
 *
 * ★ Why needed, and why not just rely on "next run overwrites same-name docs":
 *   these flows write to the user's **real SiYuan workspace** (the point: verify real, not mock).
 *   Without cleanup, every self-test run drops a few "self-test created" docs into "today",
 *   ten runs a day = dozens of junk docs — and they really sync to the user's phone.
 *
 * Only delete when the title starts with the self-test title prefix; touch no other documents (user-created tasks with
 * same name are a separate matter). Failures are non-fatal (cleanup failure should not turn a green
 * run red), but must be **reported**.
 */
async function cleanup() {
    log("Cleaning up test data");
    try {
        const sql = async (stmt) => {
            const r = await fetch(`${SIYUAN_URL}/api/query/sql`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "Authorization": `Token ${TOKEN}` },
                body: JSON.stringify({ stmt }),
            });
            return (await r.json()).data ?? [];
        };
        const rows = await sql("select id from blocks where type='d' and (content like '自测%' or content like 'Self-test%')");
        if (rows.length === 0) { ok("Nothing left to clean"); return; }
        for (const { id } of rows) {
            await fetch(`${SIYUAN_URL}/api/filetree/removeDocByID`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "Authorization": `Token ${TOKEN}` },
                body: JSON.stringify({ id }),
            });
        }
        ok(`Deleted ${rows.length} document(s)`);
    } catch (e) {
        console.log(`  \x1B[33m⚠ Cleanup failed (does not affect the results above): ${e.message}\x1B[0m`);
    }
}
await cleanup();

console.log("");
if (passed) {
    console.log("\x1B[32m\x1B[1m✓ Self-test passed\x1B[0m");
} else {
    console.log("\x1B[31m\x1B[1m✗ Self-test failed\x1B[0m — artifacts are in ~/.maestro/tests/ (screenshots per step)");
    process.exit(1);
}
