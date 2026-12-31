/**
 * Three machine checks on the app side (pure logic, unit-tested; CLI in `scripts/check-app.mjs`).
 *
 * Why these deserve dedicated gates — **compilers, lint, unit tests, and E2E all miss them**:
 *
 *   G1 JS bundle freshness: build succeeds, bundle is new, E2E is green (E2E runs that same bundle,
 *                  so the same trap fools E2E too), yet the bundle contains old JS.
 *   G2 duplicate semantics: hand-copied implementations drift silently (repeat presets missing anchor;
 *                  "move date keeping time" dropping the dateless transition).
 *   G3 release manifest: name / icon / package / ABI — compiles and runs fine; only unpacking the APK shows it.
 */

/**
 * Where the app's JS comes from.
 *
 * ⚠️ Paths must match the repo's **current** layout. A wrong root path means the directory does not
 * exist → walk scans 0 files → **the check always passes**. So `checkAppLayout()` verifies every root
 * exists and errors if not.
 */
export const JS_SOURCE_ROOTS = [
    "apps/app/src",
    "packages/core/src",
    "packages/siyuan-client/src",
    "packages/ui/src",
];

/** Below this size the bundle likely failed to build (normally ~1.4MB) */
const MIN_BUNDLE_BYTES = 200 * 1024;

/** The only place allowed to hand-write RRULE literals */
const REPEAT_HOME = "packages/core/src/model/repeat.ts";
/** The only place allowed to slice time-of-day itself */
const DATE_HOME = "packages/core/src/model/date.ts";

/**
 * @typedef {{ file: string, line?: number, message: string }} Issue
 */

/** @param {string} p */
function isTest(p) {
    return /(?:^|\/)tests?\//.test(p) || /\.test\.[cm]?[jt]sx?$/.test(p);
}

/** Strip comments before matching — otherwise prose mentioning FREQ= causes false hits */
function stripComments(text) {
    return text
        .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, " "))
        .replace(/(^|[^:])\/\/[^\n]*/g, (m, p1) => p1 + " ".repeat(m.length - p1.length));
}

/** Line number: count newlines before offset in the stripped text */
function lineAt(text, index) {
    return text.slice(0, index).split("\n").length;
}

/**
 * G1b: every declared source root must really exist.
 *
 * A check that "always passes" is worse than no check — it creates false safety.
 * This blocks exactly that: shell renamed while the check scans old paths and stays silent on 0 files.
 *
 * @param {(relPath: string) => boolean} exists
 * @param {string[]} [roots]
 * @returns pass/fail + per-issue details (what managed path the shell dir is missing/has extra)
 */
export function checkAppLayout(exists, roots = JS_SOURCE_ROOTS) {
    if (!roots.length) {
        return { ok: false, issues: [{ file: "scripts/lib/appGuards.mjs", message: "No JS source roots declared — this checks nothing" }] };
    }
    const missing = roots.filter(r => !exists(r));
    if (!missing.length) {
        return { ok: true, issues: [] };
    }
    return {
        ok: false,
        issues: missing.map(r => ({
            file: r,
            message: `Declared JS source root does not exist — it was not updated after renaming the shell or moving directories;`
                + ` the check would scan 0 files and pass vacuously (green while checking nothing).`
                + `\n      Update JS_SOURCE_ROOTS in scripts/lib/appGuards.mjs`,
        })),
    };
}

/**
 * G1: the JS bundle must be newer than its sources.
 *
 * @param {{ bundleMtimeMs: number | null, bundleSize?: number,
 *           sources: { path: string, mtimeMs: number }[] }} input
 * @returns pass/fail + per-issue details (which shared-package sources are newer, and by how many ms)
 */
export function checkBundleFresh(input) {
    const { bundleMtimeMs, bundleSize, sources } = input;
    if (bundleMtimeMs === null || bundleMtimeMs === undefined) {
        return {
            ok: false,
            issues: [{ file: "index.android.bundle", message: "Built JS bundle not found (build artifact is not in the expected location)" }],
        };
    }
    if (bundleSize !== undefined && bundleSize < MIN_BUNDLE_BYTES) {
        return {
            ok: false,
            issues: [{ file: "index.android.bundle", message: `JS bundle is too small (${bundleSize} bytes) — empty shell or broken build; does not pass` }],
        };
    }
    const newest = sources.reduce(
        (a, s) => (a === null || s.mtimeMs > a.mtimeMs ? s : a),
        /** @type {{ path: string, mtimeMs: number } | null} */ (null),
    );
    if (!newest || newest.mtimeMs <= bundleMtimeMs) {
        return { ok: true, issues: [] };
    }
    const gapHours = (newest.mtimeMs - bundleMtimeMs) / 3600_000;
    const d = Math.floor(gapHours / 24);
    const h = Math.round(gapHours % 24);
    const human = d > 0 ? `${d}d ${h}h` : `${Math.round(gapHours)}h`;
    return {
        ok: false,
        issues: [{
            file: "index.android.bundle",
            message: `JS bundle is older than its sources — the code in the bundle is stale, so fixes will not take effect on the phone.`
                + `\n      Newest source: ${newest.path}`
                + `\n      Stale by: ${Math.round(gapHours)} hours (${human})`
                + `\n      Fix: createBundle* inputs must include packages/ (see apps/app/plugins/withSharedPackageInputs.js)`,
        }],
    };
}

/**
 * Known duplicate-semantics debt. **Tightening whitelist**: "exactly these", never "one more".
 *
 * Tightening rules (three, all unit-tested):
 *   · a file outside the whitelist has one → red
 *   · a whitelisted file has **one more** → red (the count must match)
 *   · after fixing, **the count was not reduced** → red (forces cleaning the list)
 */
export const KNOWN_DUPLICATE_SEMANTICS = {
    // Intentionally empty: new duplicates are **new** problems and must not be hidden by debt.
};

/**
 * Subtract "known debt" from the result and watch the counts.
 *
 * @param {GuardResult} result raw result of `checkNoDuplicateSemantics`
 * @param {Record<string, { count: number, why?: string }>} [known]
 * @returns same shape after removing registered debt (ok / issues / counts all updated)
 */
export function applyKnownDebt(result, known = KNOWN_DUPLICATE_SEMANTICS) {
    /** @type {Map<string, number>} */
    const actual = new Map();
    for (const i of result.issues) {
        actual.set(i.file, (actual.get(i.file) ?? 0) + 1);
    }
    /** @type {Issue[]} */
    const issues = [];
    for (const i of result.issues) {
        const k = known[i.file];
        if (!k) {
            issues.push(i);
        }
    }
    for (const [file, k] of Object.entries(known)) {
        const got = actual.get(file) ?? 0;
        if (got > k.count) {
            issues.push({
                file,
                message: `Registered duplicate-semantics debt for this file increased (${k.count} → ${got}) — do not copy this implementation again: "${k.why ?? ""}"`,
            });
        } else if (got < k.count) {
            issues.push({
                file,
                message: `Duplicate occurrences here dropped to ${got} (registered: ${k.count}) — good; lower the count in scripts/lib/appGuards.mjs or the list will drift`,
            });
        } else if (got === 0) {
            issues.push({ file, message: `Duplicate implementation is gone — remove this entry from the whitelist` });
        }
    }
    return { ok: issues.length === 0, issues };
}

/**
 * G2: forbid duplicating a semantic outside its single implementation.
 *
 * Only catches **explicit literals/idioms**, no semantic analysis — catch less rather than false-positive until the gate is disabled.
 *
 * @param {{ path: string, text: string }[]} files
 * @returns pass/fail + per-issue details (which file repeats which semantic and of what)
 */
export function checkNoDuplicateSemantics(files) {
    /** @type {Issue[]} */
    const issues = [];
    for (const { path, text } of files) {
        if (path === REPEAT_HOME || path === DATE_HOME || isTest(path)) {
            continue;
        }
        const body = stripComments(text);

        // ① RRULE literals: only generated by core's formatRule / fromPreset
        const rrule = /\b(FREQ|INTERVAL|BYDAY|BYMONTH|BYMONTHDAY|UNTIL|COUNT)=/g;
        for (const m of body.matchAll(rrule)) {
            issues.push({
                file: path,
                line: lineAt(body, m.index ?? 0),
                message: `Hand-written RRULE literal \`${m[0]}\` — repeat rules must be generated by @quipulo/core formatRule / fromPreset.`
                    + `\n      A hand-written copy drifts from the plugin, causing repeats to stop working or weekdays to shift`,
            });
        }

        // ② "Move date while keeping time" slicing: only via core's moveDueTo
        for (const m of body.matchAll(/\.(?:slice|substring)\(\s*8\s*,\s*12\s*\)/g)) {
            issues.push({
                file: path,
                line: lineAt(body, m.index ?? 0),
                message: `Slices time-of-day directly (\`${m[0]}\`) — move dates with core moveDueTo().`
                    + `\n      Copying this misses the "no date → all-day" transition and invents a 21:30 time for the user`,
            });
        }
    }
    return { ok: issues.length === 0, issues };
}

/**
 * G3: verify the release manifest from `aapt2 dump badging` output.
 *
 * @param {string} badging
 * @param {{ applicationId?: string, label?: string, abi?: string }} expect
 * @returns pass/fail + per-issue details (which of applicationId / app name / abi mismatches)
 */
export function checkApkManifest(badging, expect) {
    /** @type {Issue[]} */
    const issues = [];
    const file = "app-release.apk";
    if (!badging || !badging.trim()) {
        return { ok: false, issues: [{ file, message: "Could not read APK info (aapt2 produced no output) — cannot count as pass" }] };
    }
    const line = re => badging.split("\n").find(l => re.test(l)) ?? "";

    const pkgLine = line(/^package: name=/);
    if (expect.applicationId && !pkgLine.includes(`name='${expect.applicationId}'`)) {
        issues.push({ file, message: `Wrong package name: expected ${expect.applicationId}, got ${pkgLine.trim() || "(missing)"}` });
    }
    if (!/versionCode='\d+'/.test(pkgLine) || !/versionName='/.test(pkgLine)) {
        issues.push({ file, message: `APK is missing versionCode/versionName: ${pkgLine.trim() || "(missing)"}` });
    }

    const appLine = line(/^application:/);
    if (expect.label) {
        /*
         * **Check both lines**. aapt emits both:
         *   application-label:'Quipulo'            ← localized label
         *   application: label='Quipulo' icon=...   ← default label
         * Checking only one lets the other be corrupted silently.
         */
        const labelLine = line(/^application-label:/);
        /** Extract xxx from `label='xxx'` / `application-label:'xxx'`. **Do not split on spaces** — names with spaces get truncated */
        /** @param {string} s */
        const shown = s => (s.match(/label[=:]\s*'([^']*)'/) ?? [])[1] ?? "";
        for (const [what, l] of [["application-label", labelLine], ["application", appLine]]) {
            if (l && !l.includes(`'${expect.label}'`)) {
                issues.push({
                    file,
                    message: `Wrong app label (${what}): expected "${expect.label}", got ${shown(l) || "(missing)"}`,
                });
            }
        }
    }
    if (!/\bicon='[^']+'/.test(appLine)) {
        issues.push({ file, message: `APK has no icon (application line: ${appLine.trim() || "(missing)"}) — the home screen will show a placeholder` });
    }
    if (expect.abi?.trim()) {
        const want = expect.abi.trim();
        const native = badging.split("\n").filter(l => l.startsWith("native-code:"));
        if (native.length && !native.some(l => l.includes(`'${want}'`))) {
            issues.push({ file, message: `Missing ABI ${want} — the target phone cannot install it. Found: ${native.join(" ")}` });
        }
    }
    return { ok: issues.length === 0, issues };
}
