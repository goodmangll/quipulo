import { describe, expect, it } from "vitest";
import {
    applyKnownDebt, checkApkManifest, checkAppLayout, checkBundleFresh, checkNoDuplicateSemantics,
    JS_SOURCE_ROOTS, KNOWN_DUPLICATE_SEMANTICS,
} from "../../scripts/lib/appGuards.mjs";

/* ── G1: the JS bundle must be newer than its sources ────────────────────────
 *
 * The most expensive trap this repo hit: build succeeds, bundle is new, `BUILD SUCCESSFUL`,
 * yet the bundle contains old JS. Measured: sources modified 10-12 21:34, bundle stuck at
 * **previous day 04:46** — 1 day 17 hours stale, so fixed bugs still reproduced on device.
 *
 * Root cause: app JS comes from `packages/{core,siyuan-client,ui}/src`, outside `apps/app/`,
 * while RN's `createBundle*` by default only watches files in `apps/app`.
 *
 * Why a machine check is required: **no line of code is wrong**; lint / typecheck / E2E are all green
 * (E2E runs that same bundle, so the same trap fools E2E too). Only timestamp comparison catches it.
 */
describe("JS bundle freshness", () => {
    const H = 3600_000;

    it("bundle newer than all sources → passes", () => {
        const r = checkBundleFresh({
            bundleMtimeMs: 1000 * H,
            sources: [{ path: "packages/ui/src/a.ts", mtimeMs: 999 * H }],
        });
        expect(r.ok).toBe(true);
        expect(r.issues).toEqual([]);
    });

    it("**bundle older than source → errors and states how stale**", () => {
        const r = checkBundleFresh({
            bundleMtimeMs: 900 * H,
            sources: [{ path: "packages/ui/src/a.ts", mtimeMs: 1000 * H }],
        });
        expect(r.ok).toBe(false);
        expect(r.issues[0].message).toContain("packages/ui/src/a.ts");
        // State the gap. "Stale" is not enough — must show magnitude like 1 day 17 hours
        expect(r.issues[0].message).toMatch(/100 hours|4d/);
    });

    it("same second (bundle == source) passes — same file batch in Gradle", () => {
        const r = checkBundleFresh({
            bundleMtimeMs: 1000 * H,
            sources: [{ path: "a.ts", mtimeMs: 1000 * H }],
        });
        expect(r.ok).toBe(true);
    });

    it("missing bundle → errors (no build artifact; do not treat as pass)", () => {
        const r = checkBundleFresh({ bundleMtimeMs: null, sources: [{ path: "a.ts", mtimeMs: 1 }] });
        expect(r.ok).toBe(false);
        expect(r.issues[0].message).toContain("not found");
    });

    it("bundle too small → errors (empty or broken; cannot count as pass)", () => {
        const r = checkBundleFresh({
            bundleMtimeMs: 1000 * H, bundleSize: 1024,
            sources: [{ path: "a.ts", mtimeMs: 1 }],
        });
        expect(r.ok).toBe(false);
        expect(r.issues[0].message).toContain("too small");
    });

    it("source dirs live inside the repo (hardcoded relative paths run anywhere)", () => {
        expect(JS_SOURCE_ROOTS).toContain("apps/app/src");
        expect(JS_SOURCE_ROOTS).toContain("packages/ui/src");
    });
});

/* ── G2: one implementation per semantic ───────────────────────────────────────
 *
 * Concrete bugs when copied (both silent, not crashes):
 *   1. copied repeat presets by hand → missing anchor, "weekly" did not pin weekdays, Tuesday tasks drift
 *   2. copied "move date keeping time" → missed a step: a dateless task set to "today" got 21:30
 */
describe("forbid duplicate semantics", () => {
    it("hand-written RRULE literal elsewhere → errors", () => {
        const r = checkNoDuplicateSemantics([{
            path: "apps/app/src/pickers.ts",
            text: `const x = "FREQ=WEEKLY;BYDAY=MO";`,
        }]);
        expect(r.ok).toBe(false);
        expect(r.issues[0].message).toContain("formatRule");
    });

    it("**allowed in core repeat.ts** (the single source)", () => {
        const r = checkNoDuplicateSemantics([{
            path: "packages/core/src/model/repeat.ts",
            text: `out.push(\`FREQ=\${rule.freq}\`);`,
        }]);
        expect(r.ok).toBe(true);
    });

    it("allowed in tests (assertion literals are tests' responsibility)", () => {
        const r = checkNoDuplicateSemantics([{
            path: "packages/ui/tests/mobile/pickers.test.ts",
            text: `expect(v).toContain("BYDAY=TU");`,
        }]);
        expect(r.ok).toBe(true);
    });

    it("copied time-of-day slicing elsewhere → errors", () => {
        const r = checkNoDuplicateSemantics([{
            path: "packages/ui/src/panel/panelActions.ts",
            text: `const v = toDateStr(target) + old.slice(8, 12);`,
        }]);
        expect(r.ok).toBe(false);
        expect(r.issues[0].message).toContain("moveDueTo");
    });

    it("allowed in date.ts (the single source)", () => {
        const r = checkNoDuplicateSemantics([{
            path: "packages/core/src/model/date.ts",
            text: `return toDateStr(target) + oldValue.slice(8, 12);`,
        }]);
        expect(r.ok).toBe(true);
    });

    it("FREQ= in plain text does not count (do not false-hit docs/comments)", () => {
        const r = checkNoDuplicateSemantics([{
            path: "packages/ui/src/views/query.ts",
            text: `// Repeat rules look like FREQ=WEEKLY; handled by parseRule\nconst s = "anything";`,
        }]);
        expect(r.ok).toBe(true);
    });

    it("each issue points to file and line so you can jump to it", () => {
        const r = checkNoDuplicateSemantics([{
            path: "apps/app/src/pickers.ts",
            text: `line1\nline2\nconst x = "FREQ=DAILY";`,
        }]);
        expect(r.issues[0].file).toBe("apps/app/src/pickers.ts");
        expect(r.issues[0].line).toBe(3);
    });
});

/* ── G3: release self-check ────────────────────────────────────────────────────
 *
 * Twice users reported "name changed" / "no icon"; both root causes were missing fields in `app.json`.
 * These problems **compile, test, and run fine**; only unpacking the APK shows them.
 */
describe("release self-check", () => {
    const GOOD = [
        "package: name='com.example.quipulo.rn' versionCode='1' versionName='0.1.0'",
        "application-label:'结绳'",
        "application-icon-640:'res/BW.xml'",
        "application: label='结绳' icon='res/BW.xml'",
        "native-code: 'arm64-v8a'",
    ].join("\n");

    it("correct name and icon → passes", () => {
        const r = checkApkManifest(GOOD, { applicationId: "com.example.quipulo.rn", label: "结绳", abi: "arm64-v8a" });
        expect(r.ok).toBe(true);
    });

    it("**wrong name → errors** (this is what users see first)", () => {
        const bad = GOOD.replace("label='结绳'", "label='结绳 RN'");
        const r = checkApkManifest(bad, { label: "结绳" });
        expect(r.ok).toBe(false);
        expect(r.issues.some((i: { message: string }) => i.message.includes("结绳 RN"))).toBe(true);
    });

    it("**missing icon → errors**", () => {
        const bad = GOOD.replace(" icon='res/BW.xml'", "");
        const r = checkApkManifest(bad, { label: "结绳" });
        expect(r.ok).toBe(false);
        expect(r.issues.some((i: { message: string }) => i.message.includes("icon"))).toBe(true);
    });

    it("wrong package name → errors", () => {
        const r = checkApkManifest(GOOD, { applicationId: "com.example.quipulo" });
        expect(r.ok).toBe(false);
    });

    it("ABI missing required arch → errors (this is why the phone cannot install)", () => {
        const bad = GOOD.replace("native-code: 'arm64-v8a'", "native-code: 'x86_64'");
        const r = checkApkManifest(bad, { abi: "arm64-v8a" });
        expect(r.ok).toBe(false);
    });

    it("empty badging output → errors (do not treat unreadable as pass)", () => {
        expect(checkApkManifest("", { label: "结绳" }).ok).toBe(false);
    });
});

/* ── G2b: tightening whitelist ─────────────────────────────────────────────────
 *
 * Allow exactly the listed counts; one more is red, and fixing without updating the list is red.
 * The real repo list must stay empty (no duplicate-semantics debt hidden here).
 */
describe("tightening whitelist", () => {
    const known = { "a/b.ts": { count: 2, why: "legacy debt" } };

    it("whitelisted file with exact count → passes", () => {
        const r = applyKnownDebt(checkNoDuplicateSemantics([
            { path: "a/b.ts", text: `x = "FREQ=DAILY"\ny = "BYDAY=MO"` },
        ]), known);
        expect(r.ok).toBe(true);
    });

    it("one occurrence in a file outside whitelist → red", () => {
        const r = applyKnownDebt(checkNoDuplicateSemantics([
            { path: "new/place.ts", text: `x = "FREQ=DAILY"` },
        ]), known);
        expect(r.ok).toBe(false);
        expect(r.issues[0].file).toBe("new/place.ts");
    });

    it("**one extra occurrence in a whitelisted file → red**", () => {
        const r = applyKnownDebt(checkNoDuplicateSemantics([
            { path: "a/b.ts", text: `x = "FREQ=DAILY"\ny = "BYDAY=MO"\nz = "COUNT=3"` },
        ]), known);
        expect(r.ok).toBe(false);
        expect(r.issues[0].message).toContain("increased");
    });

    it("**fixed but count not reduced → red** (forces cleaning the list)", () => {
        const r = applyKnownDebt(checkNoDuplicateSemantics([
            { path: "a/b.ts", text: `x = "FREQ=DAILY"` },
        ]), known);
        expect(r.ok).toBe(false);
        expect(r.issues[0].message).toContain("lower the count");
    });

    /**
     * This is a **reverse** gate: however many entries remain in the list, they must be written down.
     * The list is intentionally empty; if duplicates reappear, `applyKnownDebt` reports them directly
     * (new problem, no debt shield); adding entries back turns this red.
     */
    it("★ real repo duplicate-semantics debt is zero (list must be empty); adding entries back is blocked", () => {
        expect(Object.keys(KNOWN_DUPLICATE_SEMANTICS)).toEqual([]);
    });
});

/* ── G1b: layout self-check (prevent the check itself from spinning on nothing) ──
 *
 * A wrong root path → directory does not exist → walk scans 0 files → **G1 always passed**.
 * A check that always passes is worse than none: it creates false safety.
 */
describe("layout self-check", () => {
    it("all root directories exist → passes", () => {
        expect(checkAppLayout(p => ["apps/app/src", "packages/ui/src"].includes(p), ["apps/app/src", "packages/ui/src"]).ok).toBe(true);
    });

    it("**a root directory is missing → errors** (no more silent 0-file scan)", () => {
        const r = checkAppLayout(p => p !== "apps/app/src", ["apps/app/src", "packages/ui/src"]);
        expect(r.ok).toBe(false);
        // Path goes in file (printed by CLI); message explains "why this is dangerous"
        expect(r.issues[0].file).toBe("apps/app/src");
        expect(r.issues[0].message).toContain("scan 0 files");
    });

    it("empty declaration → errors (no source root means no check)", () => {
        expect(checkAppLayout(() => true, []).ok).toBe(false);
    });
});
