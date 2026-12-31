/**
 * Design system guard.
 *
 * ## Why this file
 *
 * "UI looks bad" root cause isn't aesthetics, it's **having no single source for colors/font sizes**:
 * during device audit, `packages/ui/src` had 24 scattered hardcoded colors, 83 `fontSize: <number>`
 * (including 10px used 16 times), 27 `borderRadius: <number>`, and the same priority palette copied 4 times.
 * Humans can't keep watch forever — so it becomes a failing test.
 *
 * Rule: **colors / font sizes / radii / spacing may use literals only in token definition files**,
 * every other file references tokens. Adding one literal fails.
 *
 * `theme/themeCss.ts` is the **only** exception: semantic colors map to SiYuan theme variables with fallback values
 * (CSS expressions can't fit in JS token values). It is guarded for contrast by `tests/theme/contrast.test.ts`
 * which substitutes actual expressions under theme palettes.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_VAR_DEFINITIONS } from "../../src/theme/themeCss";
import { color, columnTint, font, muted, priorityBg, priorityColor, priorityText, radius, space, surface } from "../../src/theme/tokens";

const UI_SRC = resolve(process.cwd(), "packages/ui/src");
/**
 * Places allowed to contain literals — **all token definition files themselves**.
 *
 * Why plural: repo has **two token sets** for two hosts, with different values and rationale:
 *   · `theme/tokens.ts` — for **desktop views**. Colors/font sizes/radii follow SiYuan theme variables
 *     (with fallbacks); spacing keeps its own scale.
 *   · `mobile/theme.ts` — for the **mobile App**. It carries its own complete visual language (brand red + neutral grays,
 *     sampled pixel-by-pixel from Todoist), not following SiYuan theme.
 *
 * Also `theme/themeCss.ts` is the **semantic-color-to-theme-variable map** (with fallback values for missing theme vars),
 * whose real CSS expressions are parsed by `tests/theme/contrast.test.ts` and checked for contrast under theme palettes.
 *
 * ⚠️ This rule originally exempted only `theme/tokens.ts`, so the **definition site** of the other token set was flagged
 *    (28 false positives). That was "guard scanned a legitimate definition site", not real scatter.
 */
const TOKEN_FILES = new Set(["theme/tokens.ts", "mobile/theme.ts", "theme/themeCss.ts"]);

function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
            walk(p, out);
        } else if (/\.tsx?$/.test(p)) {
            out.push(p);
        }
    }
    return out;
}

/** All ui source files except token definition files (path relative to ui/src + content) */
function sources(): { file: string; text: string }[] {
    return walk(UI_SRC)
        .map(p => ({ file: relative(UI_SRC, p), text: readFileSync(p, "utf8") }))
        .filter(f => !TOKEN_FILES.has(f.file));
}

/** Find all matches of pattern in text, returning `file:line: snippet` */
function findLiterals(re: RegExp): string[] {
    const hits: string[] = [];
    for (const { file, text } of sources()) {
        text.split("\n").forEach((line, i) => {
            // colors in comments are not violations (docs need examples)
            const code = line.replace(/\/\/.*$/, "");
            re.lastIndex = 0;
            if (re.test(code)) {
                hits.push(`${file}:${i + 1}: ${line.trim()}`);
            }
        });
    }
    return hits;
}

describe("Design system guard · colors", () => {
    it("★ src has no hardcoded colors (except token definition files)", () => {
        const hits = findLiterals(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
        expect(hits, `These places should use tokens from theme/tokens.ts:\n${hits.join("\n")}`)
            .toEqual([]);
    });

    it("semantic palette complete (three priority levels + overdue + text on accent fill)", () => {
        for (const p of ["high", "medium", "low"] as const) {
            // ★ semantic colors all go through CSS variables — hardcoded hex can't follow light/dark theme
            expect(priorityColor[p]).toMatch(/^var\(--quipulo-/);
            expect(priorityText[p]).toMatch(/^var\(--quipulo-/);
        }
        expect(priorityColor.none).toBe("transparent");
        for (const k of ["danger", "dangerText", "chartCreated", "chartDone", "holidayOff", "holidayWork"] as const) {
            expect(color[k]).toMatch(/^var\(--quipulo-/);
        }
        expect(color.onPrimary).toMatch(/^var\(--b3-theme-on-primary/);
        // priority levels must be distinct, otherwise color bars are indistinguishable
        expect(new Set([priorityColor.high, priorityColor.medium, priorityColor.low]).size).toBe(3);
        // fill and text roles across three levels must not share a value (otherwise "text color" isn't split)
        for (const p of ["high", "medium", "low"] as const) {
            expect(priorityColor[p]).not.toBe(priorityText[p]);
        }
    });

    it("★ every referenced variable is defined in themeCss variable table", () => {
        const defined = new Set(Object.keys(THEME_VAR_DEFINITIONS));
        const used = [color.danger, color.dangerText, color.chartCreated, color.chartDone,
            color.holidayOff, color.holidayWork, color.primaryStrong, color.primaryText,
            ...Object.values(priorityColor), ...Object.values(priorityText),
            ...Object.values(priorityBg), ...Object.values(columnTint),
            surface.column, surface.card, surface.drop, surface.chipNeutralBg, surface.chipDangerBg]
            .filter(v => v.startsWith("var("))
            .map(v => v.slice(4, -1));
        for (const name of used) {
            expect(defined, `${name} is not defined`).toContain(name);
        }
    });

    it("surface / chip backgrounds use --quipulo-* variables; borders derive from theme text color", () => {
        const refs = [surface.column, surface.card, surface.drop, surface.chipNeutralBg, surface.chipDangerBg,
            ...Object.values(priorityBg), ...Object.values(columnTint)];
        for (const v of refs) {
            expect(v).toMatch(/^var\(--quipulo-/);
        }
        expect(surface.cardBorder).toContain("var(--b3-theme-on-background");
    });
});

describe("Design system guard · spacing", () => {
    /** Spacing values must come from space tokens (except 0, which needs no token) */
    const PROPS = [
        "padding", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
        "margin", "marginTop", "marginRight", "marginBottom", "marginLeft",
        "gap", "rowGap", "columnGap",
    ];

    /** Extract value from `padding: X` (to end of line or comma) to validate each */
    function spacingLiterals(): string[] {
        const hits: string[] = [];
        for (const { file, text } of sources()) {
            text.split("\n").forEach((line, i) => {
                const code = line.replace(/\/\/.*$/, "");
                for (const p of PROPS) {
                    const re = new RegExp(`\\b${p}:\\s*([^,}]+)`);
                    const m = code.match(re);
                    if (!m) {
                        continue;
                    }
                    const v = m[1].trim();
                    // Valid: 0 / template string built from tokens / value derived from **host CSS variables**
                    // (aligning with SiYuan's own indentation — that's not "our chosen spacing", guard doesn't care)
                    if (v === "0" || v.includes("${") || v === "undefined" || v.includes("var(--")) {
                        continue;
                    }
                    // Others are literals (number or "Npx ...")
                    if (/^[\d"]/.test(v)) {
                        hits.push(`${file}:${i + 1}: ${p}: ${v}`);
                    }
                }
            });
        }
        return hits;
    }

    it("★ spacing always uses space tokens (one screen showed 5 different spacings on device)", () => {
        const hits = spacingLiterals();
        expect(hits, `These places should use space tokens:\n${hits.join("\n")}`).toEqual([]);
    });

    it("spacing scale: monotonic, starts at 2, max no more than 32", () => {
        const steps = Object.values(space);
        expect(steps[0]).toBe(2);
        expect([...steps].sort((a, b) => a - b)).toEqual(steps);
        expect(Math.max(...steps)).toBeLessThanOrEqual(32);
        expect(new Set(steps).size).toBe(steps.length);
    });
});

describe("Design system guard · secondary text opacity", () => {
    /**
     * "Secondary info" is always expressed as one step lighter via opacity — the **only** hierarchy tool in the whole UI,
     * so it must also be the **only number**.
     *
     * Cost measured item by item on device: `opacity: 0.35` (outside-month dates) and `opacity: 0.6`
     * (expanded empty pill) were **2.2:1 / 4.05:1** in light theme, AA needs 4.5 —
     * effectively making content unreadable. Root cause: everyone picked their own number.
     */
    function opacityLiterals(): string[] {
        const hits: string[] = [];
        for (const { file, text } of sources()) {
            text.split("\n").forEach((line, i) => {
                const code = line.replace(/\/\/.*$/, "");
                const m = /\bopacity:\s*([^,}]+)/.exec(code);
                if (!m) {
                    return;
                }
                const v = m[1].trim();
                // Valid: 0 / 1 (no effect), token reference, or token used in condition
                if (v === "0" || v === "1" || v.includes("muted.normal") || v.includes("token")) {
                    return;
                }
                if (/^[\d.]/.test(v)) {
                    hits.push(`${file}:${i + 1}: opacity: ${v}`);
                }
            });
        }
        return hits;
    }

    it("★ no hand-picked opacity numbers (use muted.normal to go one step lighter)", () => {
        const hits = opacityLiterals();
        expect(hits, `These places should use muted.normal:\n${hits.join("\n")}`).toEqual([]);
    });

    it("muted.normal is at least 0.6 (verified on device: lower becomes unreadable)", () => {
        expect(muted.normal).toBeGreaterThanOrEqual(0.6);
        expect(muted.normal).toBeLessThan(1);
    });
});

describe("Design system guard · font sizes and radii", () => {
    it("★ no scattered fontSize: <number> (always use font tokens)", () => {
        const hits = findLiterals(/fontSize:\s*\d/);
        expect(hits, `These places should use font tokens:\n${hits.join("\n")}`).toEqual([]);
    });

    it("★ no scattered lineHeight: <number> (always use leading tokens)", () => {
        const hits = findLiterals(/lineHeight:\s*\d/);
        expect(hits, `These places should use leading tokens:\n${hits.join("\n")}`).toEqual([]);
    });

    it("★ no scattered borderRadius: <number> (always use radius tokens)", () => {
        const hits = findLiterals(/borderRadius:\s*\d/);
        expect(hits, `These places should use radius tokens:\n${hits.join("\n")}`).toEqual([]);
    });
});

describe("Design system guard · the scales themselves", () => {
    /** Evaluate with fallback values of variable declarations (editor font default 16px, radii 3px/6px/12px) */
    function defaultValue(expr: string): number {
        const m = /calc\(var\(--b3-[^,]+, (\d+)px\) \* ([\d.]+)\)/.exec(expr);
        if (m) {
            return Number(m[1]) * Number(m[2]);
        }
        const plain = /^var\(--b3-[^,]+, (\d+)px\)$/.exec(expr);
        if (plain) {
            return Number(plain[1]);
        }
        throw new Error(`Scale value not derived from theme variables: ${expr}`);
    }

    it("all 4 font sizes derive from SiYuan editor font size --b3-font-size-editor (12 / 14 / 15 / 16 at 16px)", () => {
        const steps = Object.values(font);
        expect(steps).toHaveLength(4);
        for (const s of steps) {
            expect(s).toContain("var(--b3-font-size-editor, 16px)");
        }
        const px = steps.map(defaultValue);
        expect(px).toEqual([12, 14, 15, 16]);
        expect([...px].sort((a, b) => a - b)).toEqual(px);
        expect(Math.min(...px)).toBeGreaterThanOrEqual(12);
    });

    it("all radii derive from --b3-border-radius* (2 / 3 / 4 / 6 / 12 + pill at default 3/6/12px)", () => {
        const { xs, sm, md, lg, xl, pill } = radius;
        for (const v of [xs, sm, md, lg, xl]) {
            expect(v).toContain("var(--b3-border-radius");
        }
        expect(Math.round(defaultValue(xs))).toBe(2);
        expect(Math.round(defaultValue(sm))).toBe(3);
        expect(Math.round(defaultValue(md))).toBe(4);
        expect(Math.round(defaultValue(lg))).toBe(6);
        expect(defaultValue(xl)).toBe(12);
        const radii = [xs, sm, md, lg, xl].map(defaultValue);
        expect([...radii].sort((a, b) => a - b)).toEqual(radii);
        // pill is "infinite radius" and does not scale with theme
        expect(pill).toBe("999px");
    });
});
