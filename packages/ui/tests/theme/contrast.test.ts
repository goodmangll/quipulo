/**
 * Contrast guard for semantic colors under theme following.
 *
 * ## What this version guards
 *
 * Semantic colors (priority / overdue / holiday / charts) no longer hardcode two hex sets for light/dark; instead they are
 * derived by `themeCss.ts` from SiYuan theme variables:
 *
 *   - hue: `--b3-theme-error / warning / success / primary`
 *     (fall back to `--b3-card-warning-color` when old themes lack `--b3-theme-warning`)
 *   - lightness: mix 25% (fill) / 40% (text) toward `--b3-theme-on-background`
 *
 * So we can't just measure one fixed set — we must substitute the **actual injected CSS expressions** into theme palettes
 * and check results under each built-in theme. `cssColor.ts` parses definitions from `themeCss()`,
 * then substitutes the measured color palettes of SiYuan built-ins daylight / midnight (SiYuan 3.8.4).
 *
 * ## Thresholds
 *
 *   · `text` role → **4.5:1** (WCAG 2.1 AA body text)
 *   · `fill` role → **3:1** (WCAG 2.1 AA non-text contrast, 1.4.11)
 *
 * ## Boundaries
 *
 * Only built-in daylight / midnight are guaranteed. Third-party theme colors are the author's responsibility —
 * when following the theme, a low-contrast theme makes the plugin fade too; explicitly accepted trade-off.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_DARK_DEFINITIONS, THEME_VAR_DEFINITIONS, themeCss } from "../../src/theme/themeCss";
import { contrast, luminance } from "./contrastUtil";
import { resolveColor, resolveDefinitions } from "./cssColor";

interface BuiltinTheme {
    palette: Record<string, string>;
    /** Surfaces semantic colors actually land on (content area / surface area) */
    backgrounds: string[];
}

/** SiYuan built-in theme daylight (measured 3.8.4; note it has no --b3-theme-warning) */
const DAYLIGHT: BuiltinTheme = {
    palette: {
        "--b3-theme-background": "#ffffff",
        "--b3-theme-surface": "#f6f6f6",
        "--b3-theme-on-background": "#222222",
        "--b3-theme-primary": "#3575f0",
        "--b3-theme-on-primary": "#ffffff",
        "--b3-theme-error": "#d23f31",
        "--b3-theme-success": "#65b84d",
        "--b3-card-error-color": "#790600",
        "--b3-card-warning-color": "#8a4f00",
        "--b3-card-success-color": "#006b04",
    },
    backgrounds: ["#ffffff", "#f6f6f6"],
};

/** SiYuan built-in theme midnight (measured 3.8.4; also lacks --b3-theme-warning) */
const MIDNIGHT: BuiltinTheme = {
    palette: {
        "--b3-theme-background": "#1e1e1e",
        "--b3-theme-surface": "#2c2c2c",
        "--b3-theme-on-background": "#dadada",
        "--b3-theme-primary": "#3575f0",
        "--b3-theme-on-primary": "#ffffff",
        "--b3-theme-error": "#d23f31",
        "--b3-theme-success": "#65b84d",
        "--b3-card-error-color": "rgb(243, 153, 147)",
        "--b3-card-warning-color": "rgb(255, 213, 153)",
        "--b3-card-success-color": "rgb(183, 223, 185)",
    },
    backgrounds: ["#1e1e1e", "#2c2c2c"],
};

const BUILTIN = [
    ["daylight", DAYLIGHT, {}],
    ["midnight", MIDNIGHT, THEME_DARK_DEFINITIONS],
] as const;

/** Resolve all semantic variables under the given theme palette + surface overrides */
function resolveTheme(theme: BuiltinTheme, overrides: Record<string, string> = {}): Record<string, string> {
    return resolveDefinitions({ ...THEME_VAR_DEFINITIONS, ...overrides }, theme.palette);
}

/** Role table: **every semantic color must be registered here** (missing one fails — otherwise new colors go unguarded) */
const ROLES: Record<string, "text" | "fill"> = {
    "--quipulo-danger": "fill",
    "--quipulo-danger-text": "text",
    "--quipulo-pri-high": "fill",
    "--quipulo-pri-high-text": "text",
    "--quipulo-pri-med": "fill",
    "--quipulo-pri-med-text": "text",
    "--quipulo-pri-low": "fill",
    "--quipulo-pri-low-text": "text",
    "--quipulo-holiday-off": "text",
    "--quipulo-holiday-work": "text",
    "--quipulo-chart-created": "fill",
    "--quipulo-chart-done": "fill",
    "--quipulo-primary-text": "text",
};

/** Intermediate reference variables (not final roles, not measured for contrast directly) */
const HELPERS = new Set([
    "--quipulo-on-background",
    "--quipulo-src-error",
    "--quipulo-src-warning",
    "--quipulo-src-success",
    "--quipulo-src-primary",
]);

/** Surfaces / tints — not measured directly as background roles; chip/column pair tests cover those */
const SURFACES = new Set([
    "--quipulo-surface-column",
    "--quipulo-surface-card",
    "--quipulo-surface-column-drop",
    "--quipulo-chip-neutral-bg",
    "--quipulo-chip-danger-bg",
    "--quipulo-pri-high-bg",
    "--quipulo-pri-med-bg",
    "--quipulo-pri-low-bg",
    "--quipulo-board-col-high",
    "--quipulo-board-col-med",
    "--quipulo-board-col-low",
]);

/** Tinted chips: text on tint background must also be ≥4.5:1 */
const CHIP_PAIRS: [string, string, string][] = [
    ["--quipulo-chip-neutral-bg", "--quipulo-on-background", "neutral chip"],
    ["--quipulo-chip-danger-bg", "--quipulo-danger-text", "danger chip"],
    ["--quipulo-pri-high-bg", "--quipulo-pri-high-text", "high chip"],
    ["--quipulo-pri-med-bg", "--quipulo-pri-med-text", "medium chip"],
    ["--quipulo-pri-low-bg", "--quipulo-pri-low-text", "low chip"],
];

/** Board columns: column header text (or neutral column body) on column tint */
const COLUMN_PAIRS: [string, string, string][] = [
    ["--quipulo-surface-column", "--quipulo-on-background", "neutral column"],
    ["--quipulo-board-col-high", "--quipulo-pri-high-text", "high column"],
    ["--quipulo-board-col-med", "--quipulo-pri-med-text", "medium column"],
    ["--quipulo-board-col-low", "--quipulo-pri-low-text", "low column"],
];

/** Solid fills carrying on-primary text — measure contrast against `--b3-theme-on-primary`, not background */
const PRIMARY_STRONG = "--quipulo-primary-strong";

const need = (role: "text" | "fill"): number => (role === "text" ? 4.5 : 3);

describe("Semantic colors · roles and theme wiring", () => {
    it("★ every variable table entry has a registered role (or explicitly marked intermediate / special)", () => {
        for (const name of Object.keys(THEME_VAR_DEFINITIONS)) {
            const known = ROLES[name] !== undefined || HELPERS.has(name) || SURFACES.has(name) || name === PRIMARY_STRONG;
            expect(known, `${name} is not registered — new semantic colors must also define their contrast role`).toBe(true);
        }
        for (const name of Object.keys(ROLES)) {
            expect(THEME_VAR_DEFINITIONS, `${name} from the role table is not defined`).toHaveProperty(name);
        }
    });

    it("★ semantic colors all derive from SiYuan theme variables (no hardcoded theme color blocks)", () => {
        const css = themeCss();
        // semantic colors themselves don't depend on data-theme-mode; only surface hierarchy direction (light/dark) flips
        expect(css).toContain("html[data-theme-mode=\"dark\"]");
        for (const name of Object.keys(THEME_DARK_DEFINITIONS)) {
            expect(SURFACES.has(name), `dark overrides may only change surface variables, not hardcode semantic colors: ${name}`).toBe(true);
        }
        for (const name of ["--b3-theme-on-background", "--b3-theme-primary", "--b3-theme-error",
            "--b3-theme-success", "--b3-theme-warning", "--b3-card-error-color",
            "--b3-card-warning-color", "--b3-card-success-color"]) {
            expect(css, `themeCss does not reference SiYuan variable ${name}`).toContain(name);
        }
        // each entry is either var(...) reference or color-mix(...) derivation — no hardcoded colors
        for (const [name, expr] of Object.entries(THEME_VAR_DEFINITIONS)) {
            expect(expr, `${name} hardcodes a color value`).toMatch(/^(?:var|color-mix)\(/);
        }
    });

    it("old themes without --b3-theme-warning fall back to --b3-card-warning-color", () => {
        const resolved = resolveDefinitions(THEME_VAR_DEFINITIONS, DAYLIGHT.palette);
        expect(resolved["--quipulo-src-warning"]).toBe("#8a4f00");
        // if theme defines its own warning, theme warning wins
        const withThemeWarning = resolveColor(
            THEME_VAR_DEFINITIONS["--quipulo-src-warning"],
            THEME_VAR_DEFINITIONS,
            { ...DAYLIGHT.palette, "--b3-theme-warning": "#aa6600" },
        );
        expect(withThemeWarning).toBe("#aa6600");
    });
});

describe("Semantic colors · all meet contrast floor under built-in themes", () => {
    for (const [themeName, theme, overrides] of BUILTIN) {
        const resolved = resolveTheme(theme, overrides);

        it(`${themeName}: text role ≥ 4.5:1 (AA body)`, () => {
            const bad: string[] = [];
            for (const [name, role] of Object.entries(ROLES)) {
                if (role !== "text") {
                    continue;
                }
                const worst = Math.min(...theme.backgrounds.map(bg => contrast(resolved[name], bg)));
                if (worst < need(role)) {
                    bad.push(`${name} = ${resolved[name]} worst ${worst.toFixed(2)}:1`);
                }
            }
            expect(bad, bad.join("\n")).toEqual([]);
        });

        it(`${themeName}: fill role ≥ 3:1 (non-text contrast 1.4.11)`, () => {
            const bad: string[] = [];
            for (const [name, role] of Object.entries(ROLES)) {
                if (role !== "fill") {
                    continue;
                }
                const worst = Math.min(...theme.backgrounds.map(bg => contrast(resolved[name], bg)));
                if (worst < need(role)) {
                    bad.push(`${name} = ${resolved[name]} worst ${worst.toFixed(2)}:1`);
                }
            }
            expect(bad, bad.join("\n")).toEqual([]);
        });

        it(`${themeName}: solid circle fill and on-primary text ≥ 4.5:1`, () => {
            const onPrimary = theme.palette["--b3-theme-on-primary"];
            const strong = resolved[PRIMARY_STRONG];
            expect(contrast(strong, onPrimary), `${strong} vs ${onPrimary}`).toBeGreaterThanOrEqual(4.5);
        });

        it(`${themeName}: text on tinted chip ≥ 4.5:1`, () => {
            const bad: string[] = [];
            for (const [bgName, fgName, label] of CHIP_PAIRS) {
                const ratio = contrast(resolved[fgName], resolved[bgName]);
                if (ratio < 4.5) {
                    bad.push(`${label}: ${resolved[fgName]} on ${resolved[bgName]} = ${ratio.toFixed(2)}:1`);
                }
            }
            expect(bad, bad.join("\n")).toEqual([]);
        });

        it(`${themeName}: column header text on board column tint ≥ 4.5:1`, () => {
            const bad: string[] = [];
            for (const [bgName, fgName, label] of COLUMN_PAIRS) {
                const ratio = contrast(resolved[fgName], resolved[bgName]);
                if (ratio < 4.5) {
                    bad.push(`${label}: ${resolved[fgName]} on ${resolved[bgName]} = ${ratio.toFixed(2)}:1`);
                }
            }
            expect(bad, bad.join("\n")).toEqual([]);
        });
    }
});

describe("Semantic colors · theme switch actually affects results", () => {
    it("changing primary/status colors changes derived colors (not constants)", () => {
        const base = resolveTheme(DAYLIGHT);
        const changed = resolveTheme({
            ...DAYLIGHT,
            palette: {
                ...DAYLIGHT.palette,
                "--b3-theme-primary": "#9c27b0",
                "--b3-theme-error": "#00695c",
            },
        });
        expect(changed["--quipulo-primary-text"]).not.toBe(base["--quipulo-primary-text"]);
        expect(changed["--quipulo-danger"]).not.toBe(base["--quipulo-danger"]);
        expect(changed["--quipulo-danger-text"]).not.toBe(base["--quipulo-danger-text"]);
        // untouched semantics keep original value, showing change comes only from variables
        expect(changed["--quipulo-chart-done"]).toBe(base["--quipulo-chart-done"]);
    });

    it("between black and white: light/dark background change handled by on-background", () => {
        const light = resolveTheme(DAYLIGHT);
        const dark = resolveTheme(MIDNIGHT, THEME_DARK_DEFINITIONS);
        // same theme error color: text darkened in daylight, brightened at night
        expect(light["--quipulo-danger-text"]).not.toBe(dark["--quipulo-danger-text"]);
        expect(contrast(light["--quipulo-danger-text"], "#ffffff")).toBeGreaterThan(contrast(light["--quipulo-danger-text"], "#000000"));
        expect(contrast(dark["--quipulo-danger-text"], "#1e1e1e")).toBeGreaterThan(contrast(dark["--quipulo-danger-text"], "#ffffff"));
    });

    it("surface hierarchy direction flips with light/dark — card is brighter than column in both", () => {
        const light = resolveTheme(DAYLIGHT);
        const dark = resolveTheme(MIDNIGHT, THEME_DARK_DEFINITIONS);
        expect(luminance(light["--quipulo-surface-card"])).toBeGreaterThan(luminance(light["--quipulo-surface-column"]));
        expect(luminance(dark["--quipulo-surface-card"])).toBeGreaterThan(luminance(dark["--quipulo-surface-column"]));
        expect(light["--quipulo-surface-card"]).not.toBe(dark["--quipulo-surface-card"]);
    });
});

describe("Semantic colors · variable and token wiring", () => {
    /** All places under src referencing `var(--quipulo-*)` */
    function referencedVars(): string[] {
        const out: string[] = [];
        const walk = (dir: string): void => {
            for (const n of readdirSync(dir)) {
                const p = join(dir, n);
                if (statSync(p).isDirectory()) {
                    walk(p);
                } else if (/\.tsx?$/.test(n)) {
                    const text = readFileSync(p, "utf8");
                    for (const m of text.matchAll(/var\((--quipulo-[a-z0-9-]+)/g)) {
                        out.push(`${n}: ${m[1]}`);
                    }
                }
            }
        };
        walk("packages/ui/src");
        return out;
    }

    it("★ every referenced --quipulo-* is defined in themeCss (typos don't silently become transparent)", () => {
        const defined = new Set(Object.keys(THEME_VAR_DEFINITIONS));
        const missing = referencedVars().filter(x => !defined.has(x.split(": ")[1]));
        expect(missing, `These variables are not defined:\n${missing.join("\n")}`).toEqual([]);
    });
});
