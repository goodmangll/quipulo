/**
 * Guard: **no compiled output in the source tree**.
 *
 * ## Why it is needed
 *
 * `apps/app/tsconfig.json` maps `@quipulo/*` in `paths` to `packages/<pkg>/src`, and expo's base
 * does not set `noEmit` — so the last step of `pnpm typecheck` (`tsc -p apps/app/tsconfig.json`)
 * **wrote compiled shared source back into source directories**: 33 `.js` files landed beside `.ts`
 * in `packages/<pkg>/src`.
 *
 * The damage is not "a few extra files" but **tests start resolving those `.js`**:
 * vitest reports "exports is not defined in ES module scope" for `exports` in `.js`, turning 28 test
 * files red — while the error **completely hides the real cause** (hit in practice: first suspected
 * merge, then broken install, only to find the source tree polluted).
 *
 * This guard replaces "28 files red, cause invisible" with one clear sentence.
 * The root cause is fixed in `apps/app/tsconfig.json` (explicit `noEmit`); this prevents regression.
 */

import { readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(process.cwd());
const SCAN = ["packages", "apps"];

/** `.js` files allowed in source dirs (all **hand-written** config files, not compiled output) */
const ALLOWED = new Set([
    "apps/app/metro.config.js",
    // Expo config plugins must be CommonJS `.js` (app.json plugins require them by path),
    // not compiled output — they have no corresponding `.ts`.
    "apps/app/plugins/withSharedPackageInputs.js",
    "apps/app/plugins/withBundleFreshnessCheck.js",
]);

function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === "dist" || name === "android" || name === "ios" || name === "build" || name === ".expo") {
            continue;
        }
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
            walk(p, out);
        } else if (p.endsWith(".js")) {
            out.push(relative(ROOT, p));
        }
    }
    return out;
}

describe("Guard · no compiled .js in the source tree", () => {
    it("★ packages/ and apps/ must contain no compiled output (tests would parse it as source)", () => {
        const found = SCAN
            .flatMap(d => (statSync(join(ROOT, d)).isDirectory() ? walk(join(ROOT, d)) : []))
            .filter(f => !ALLOWED.has(f))
            .sort();
        expect(
            found,
            "These .js files are compiled output; sitting in the source tree they shadow .ts (symptom: a pile of exports is not defined):\n"
            + "  First check whether apps/app/tsconfig.json lost noEmit",
        ).toEqual([]);
    });
});
