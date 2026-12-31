/**
 * Makes Gradle **verify on its own** at packaging time that the JS inside the bundle is newer than the source.
 *
 * The sibling plugin `withSharedPackageInputs.js` addresses "why did we ship old code" —
 * it declares `packages/` as inputs to `createBundle*`.
 * This plugin addresses "who stops it if that layer breaks again" —
 * **a check that never runs is no check at all**, so it has to live in the build, not in documentation.
 *
 * Why this deserves its own gate:
 *   In that incident **not a single line of code was wrong** — the build succeeded, the bundle was new,
 *   lint/typecheck/E2E were all green, yet the bundle inside was JS from 1 day 17 hours earlier.
 *   E2E runs against that same bundle, so **the same trap can fool E2E too**.
 *   The only thing that can catch it is the timestamp, so make that a build step.
 *
 * Why a config plugin: `android/` is an `expo prebuild` artifact; manual edits get overwritten.
 *
 * ⚠️ `@expo/config-plugins` uses a **lazy require**: it is installed in `apps/app/node_modules` (npm,
 *    not in the pnpm workspace), so unit tests at the repo root cannot resolve it. Once lazy,
 *    `buildSnippet()` can be tested directly from the root without dragging expo into the root test env.
 */

const MARK = "Quipulo: verify JS bundle freshness at build time";

/** The snippet appended to build.gradle. Extracted so it can be unit-tested from the repo root (see tests/scripts/appPlugins.test.ts) */
function buildSnippet() {
    return `
// ${MARK}
// Rules and rationale: see checkBundleFresh in scripts/lib/appGuards.mjs (unit-tested).
tasks.register("verifyAppBundleFresh") {
    group = "verification"
    description = "Verify the bundled JS is newer than its sources (prevents shipping stale code silently)"
    // Must run after bundling, otherwise it compares against the previous artifact
    dependsOn(tasks.matching { it.name.startsWith("createBundle") })
    doLast {
        def repoRoot = new File(rootDir, "../../..")
        // ⚠️ Do NOT use bare exec{} or project.exec{}: Gradle 9 removed
        //    Project.exec / Project.javaexec; both fail only at task execution
        //    with "Could not find method exec()" (configuration time stays green, so tasks --all hides it).
        //    Use ExecOperations from services instead: output inherits the console directly
        //    and it is configuration-cache compatible.
        def execOps = project.services.get(org.gradle.process.ExecOperations)
        def r = execOps.exec {
            workingDir repoRoot
            commandLine "node", "scripts/check-app.mjs"
            ignoreExitValue = true
        }
        if (r.exitValue != 0) {
            throw new GradleException("JS bundle freshness check failed — see output above. Do not release this build.")
        }
    }
}
tasks.matching { it.name in ["assembleRelease", "bundleRelease"] }.configureEach {
    dependsOn("verifyAppBundleFresh")
}
`;
}

module.exports = function withBundleFreshnessCheck(config) {
    // Lazy require — see the file header
    const { withAppBuildGradle } = require("@expo/config-plugins");
    return withAppBuildGradle(config, (cfg) => {
        if (cfg.modResults.contents.includes(MARK)) {
            return cfg;
        }
        cfg.modResults.contents += buildSnippet();
        return cfg;
    });
};

/** Exposed for unit tests (nothing outside prebuild should call it) */
module.exports.buildSnippet = buildSnippet;
module.exports.MARK = MARK;
