/**
 * Design token gate — **not left to discipline**.
 *
 * Why needed: `packages/ui/src/mobile/theme.ts` defines the mobile token set and warns against
 * hardcoding colors / font sizes in components. A UI audit found **11 hardcoded colors + 21
 * hardcoded font sizes** in `apps/app/src/`; a rule in a comment is no rule, so this turns it into a failing test.
 *
 * Why one rule but two assertions:
 *   · Colors — when one red is both "brand / highest priority / danger", delete buttons look like primary actions.
 *     Same color, different meanings cannot be spotted in code; only "must use tokens" can enforce it.
 *   · Font sizes — 21 (top bar) and 22 (detail title) coexisting: a 1px difference is not hierarchy, it is noise.
 *
 * Why it lives in **repo-root `tests/`** (not `apps/app/tests/`): it scans file text
 * (`node:fs` / `node:path`) in vitest's Node environment — like `scripts/check-deps.mjs`, a
 * **repo-level gate**. In the app it would be typechecked by expo's tsconfig, which lacks node types
 * and fails to compile (observed). Root `tests/` has node types, and vitest's include already covers it.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { C } from "@quipulo/ui/mobile/theme";
import { describe, expect, it } from "vitest";

/** Repo root (this file is under `tests/`, so `..` is the repo root) */
const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** The mobile app presentation layer being scanned */
const SRC = join(ROOT, "apps/app/src");

/** Recursively collect all .ts / .tsx under src */
function sourceFiles(dir: string = SRC): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
            return sourceFiles(full);
        }
        return /\.tsx?$/.test(name) ? [full] : [];
    });
}

/** Split a file into `{ line, text }` so failures point to the line */
function linesOf(file: string): { line: number; text: string }[] {
    return readFileSync(file, "utf8")
        .split("\n")
        .map((text, i) => ({ line: i + 1, text }));
}

/** Scan a pattern, returning a human-readable `file:line content` list */
function scan(pattern: RegExp): string[] {
    const hits: string[] = [];
    for (const file of sourceFiles()) {
        for (const { line, text } of linesOf(file)) {
            const m = text.match(pattern);
            if (m) {
                hits.push(`${relative(ROOT, file)}:${line}  ${m[0]}  ← ${text.trim().slice(0, 80)}`);
            }
        }
    }
    return hits;
}

/* ── colors: must come from theme ──────────────────────────────────────── */

/** `#fff` / `#DB4C3F` / `#33333333`; words (`#todo`) and URL fragments are not false hits */
const HEX_COLOR = /#[0-9A-F]{3,8}\b/i;
/** `rgb(...)` / `rgba(...)` — translucent colors like drawer overlays are hardcoded colors too */
const RGB_COLOR = /\brgba?\(/;

/* ── font sizes: must come from F ─────────────────────────────────────── */

/** `fontSize: 15`; `fontSize: F.body` does not match */
const FONT_SIZE_LITERAL = /fontSize:\s*\d+/;

describe("Design token gate · apps/app presentation layer", () => {
    it("no hardcoded colors (hex / rgb / rgba) — colors always come from theme C", () => {
        expect([...scan(HEX_COLOR), ...scan(RGB_COLOR)]).toEqual([]);
    });

    it("no hardcoded font sizes — sizes always come from theme F", () => {
        expect(scan(FONT_SIZE_LITERAL)).toEqual([]);
    });

    it("C.danger must differ from C.brand — brand color cannot double as danger color", () => {
        // When equal, "delete" and "primary action" look identical; they appear together at the bottom of detail pages.
        expect(C.danger).not.toBe(C.brand);
    });
});
