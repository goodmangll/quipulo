/**
 * Navigation icons.
 *
 * ## Why use SiYuan's icon font instead of bundling our own SVGs
 *
 * SiYuan's icons are **an icon font injected into the document at runtime** (`#iconXxx` `<symbol>`s,
 * in `conf/appearance/icons/<theme>/icon.js`). Using it has three benefits:
 *   1. Stroke weight, corner radius and size follow the theme automatically — they even follow other icon packs, never looking foreign
 *   2. They are SiYuan's own icons — the sidebar dock, document tree and block menus all use them
 *   3. No duplicate set of graphics bundled in the package
 *
 * The cost is **the name must actually exist in the theme**. Verified: SiYuan officially ships only the litheness icon set
 * (265 upstream, 263 locally), but users can install third-party icon packs. So:
 *
 * ## Two fallbacks
 *
 * - **Names missing from the theme** (Today / Tomorrow / Next 7 days / Stats — the official set really lacks
 *   these meanings) → draw them ourselves, see `CUSTOM`. These copy the theme's conventions:
 *   `viewBox 0 0 24 24` / `fill none` / `stroke currentColor` / `stroke-width 1.7`
 *   / round cap+join (the theme icons are from the Lucide family).
 * - **Names neither in the custom table nor in the theme** (e.g. a third-party icon pack or a typo)
 *   → leave an equal-width spacer, **don't draw an empty icon box**. A missing icon is just less decoration,
 *   but an empty box makes people think "this is supposed to be empty".
 *
 * Placeholder rather than removing it entirely: removing it shifts labels left by 20px, leaving 4 of 10 items misaligned,
 * which looks far worse than a missing icon.
 */

import type { ReactNode } from "react";

/** Icon size — matches SiYuan's .b3-menu__icon, fits right before text */
const SIZE = 14;

/**
 * Icons missing from the theme that we draw ourselves.
 *
 * Follow the theme conventions (see file header) so they don't clash alongside the 6 theme icons.
 */
/** Look up a custom icon by id; must be undefined for unknown ids so types don't claim it exists */
const CUSTOM: Record<string, ReactNode | undefined> = {
    /** Today: calendar + solid dot ("this very day") */
    quipuloToday: (
        <>
            <rect x="3" y="4" width="18" height="18" rx="2" />
            <path d="M8 2v4" />
            <path d="M16 2v4" />
            <path d="M3 10h18" />
            <circle cx="12" cy="16" r="2.6" style={{ fill: "currentColor", stroke: "none" }} />
        </>
    ),
    /** Tomorrow: calendar + right arrow ("one day later") */
    quipuloTomorrow: (
        <>
            <rect x="3" y="4" width="18" height="18" rx="2" />
            <path d="M8 2v4" />
            <path d="M16 2v4" />
            <path d="M3 10h18" />
            <path d="M9 16h4.5" />
            <path d="m12 13.5 2.5 2.5-2.5 2.5" />
        </>
    ),
    /** Next 7 days: calendar + a row of dots ("several days"). Dots are thinner than lines, so thicken the stroke for visibility */
    quipuloNext7: (
        <>
            <rect x="3" y="4" width="18" height="18" rx="2" />
            <path d="M8 2v4" />
            <path d="M16 2v4" />
            <path d="M3 10h18" />
            <g strokeWidth="3">
                <path d="M8.6 16h.01" />
                <path d="M12 16h.01" />
                <path d="M15.4 16h.01" />
            </g>
        </>
    ),
    /** Stats: bar chart */
    quipuloStats: (
        <>
            <path d="M3.5 20.5h17" />
            <path d="M7.5 20.5v-6" />
            <path d="M12 20.5v-11" />
            <path d="M16.5 20.5v-4" />
        </>
    ),
};

function Frame({ children }: { children: ReactNode }): JSX.Element {
    return (
        <svg
            width={SIZE} height={SIZE} viewBox="0 0 24 24" aria-hidden="true"
            strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
            // ⚠️ Must be an **inline style**, not a fill="none" attribute: SiYuan globally has
            //    `svg { fill: currentcolor }`, and CSS rules override presentation attributes,
            //    so as attributes the whole set of custom icons would fill as solid blocks (hit on real devices).
            //    The 6 theme icons are unaffected — the <symbol> referenced by `<use>` lives in a shadow tree,
            //    unreachable by document selectors, so it keeps its own fill="none".
            style={{ flex: `0 0 ${SIZE}px`, fill: "none", stroke: "currentColor" }}
        >
            {children}
        </svg>
    );
}

/** Fallback when the theme lacks the symbol: equal width, invisible, keeps alignment without visual weight */
function Spacer(): JSX.Element {
    return <span data-quipulo-icon-missing="" aria-hidden="true" style={{ flex: `0 0 ${SIZE}px`, width: SIZE }} />;
}

/** Check on every render — the icon font is injected at runtime and may not exist at module load */
function themeHas(name: string): boolean {
    return name.length > 0 && typeof document !== "undefined" && document.getElementById(name) !== null;
}

export function Icon({ name }: { name: string }): JSX.Element {
    const custom = CUSTOM[name];
    // ReactNode can also be 0 / "" (valid renderable values), so test against undefined specifically
    if (custom !== undefined) {
        return <Frame>{custom}</Frame>;
    }
    if (!themeHas(name)) {
        return <Spacer />;
    }
    return (
        <Frame>
            <use href={`#${name}`} />
        </Frame>
    );
}
