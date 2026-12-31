/**
 * Mobile design tokens — **the single definition of colors / type scale / spacing**.
 *
 * Color values are pixel-sampled from Todoist screenshots.
 * What's copied is the **method** (one brand color + large neutral areas + semantic colors + whitespace), not an exact lookalike.
 *
 * ⚠️ Don't hardcode color values / font sizes in components — that's the 12-places-each-writing-`system-ui` pattern again; it will drift.
 */

/* ── Colors ─────────────────────────────────────────────────────────────── */
export const C = {
    /** Brand red: top-bar primary action, FAB, send button, selected state, highest priority */
    brand: "#DB4C3F",
    /** Tinted background of brand red (chips / selected blocks) */
    brandSoft: "#FDF0EE",
    /** ★ Foreground (icons / text) on brand color — don't write `#fff` in components */
    onBrand: "#FFFFFF",

    /**
     * Content background: **pure white canvas**.
     *
     * The first rule of flat document-style design is "content is the interface": the canvas is white, hierarchy comes from whitespace and hairline grays,
     * not from card background differences. It used to be #FEFEFE (near-white) — that 1/255 difference showed no hierarchy, just looked dirty.
     */
    bg: "#FFFFFF",
    /** Sidebar / secondary surface: warm gray (the paper-like feel comes from this warmth, not shadows) */
    bgSide: "#F7F7F5",
    /** Hover / current item */
    hover: "#F1F1EF",
    /** Very faint divider: flattening relies almost entirely on it, so it must be "just a line" */
    line: "#E9E9E7",

    /** Primary text: warm black (pure black glares on phone OLEDs and dirties the "warm gray" system) */
    text: "#37352F",
    /**
     * ★ Uniform gray for secondary info (the most-used color in Todoist's main area).
     *
     * It carries **information** like "Not set", "12", "@list", not decoration, so WCAG 2.2 SC 1.4.3
     * requires text ≥4.5:1. `#6F6C66` is **4.63:1** on the worst background (selected row `hover`) ✓.
     * Guarded by `packages/ui/tests/theme/mobileContrast.test.ts`.
     */
    dim: "#6F6C66",
    /**
     * Fainter: placeholders ("+ Add subtask") and very minor hints.
     *
     * `#8B8984` is **3.09:1** on the worst background ✓. Deliberately **not** pushed to 4.5: placeholder-grade level
     * would compete with real content and mislead (the tradeoff is in the test file header above).
     */
    faint: "#8B8984",

    /** Semantic color: priority (leading ring / chip) */
    pri: { high: "#DB4C3F", medium: "#FF9A14", low: "#FAD000", none: "#C7C7C7" } as Record<string, string>,
    /** Semantic color: date / time (green) */
    date: "#058527",
    /**
     * **Check icon** for the done state (not text).
     *
     * Uses the same gray as `dim`: `#6F6C66` is **4.63:1** on the worst background, above the
     * SC 1.4.11 "non-text" 3:1 threshold. Done state is conveyed by "solid circle + check" together,
     * never color alone.
     */
    done: "#6F6C66",

    /**
     * Danger (delete / abandon / disconnect).
     *
     * ★ **Must differ from brand red**: at the same value "Delete" and "primary action" are visually indistinguishable,
     *   and they appear together at the bottom of the detail page ("Complete" is a full-width brand-red button, Delete right below it).
     *   Uses Material 3's error color — same family as brand red, clearly darker.
     */
    danger: "#B3261E",

    /** Snackbar: dark background + text and action on top */
    snackBg: "#2B2B2B",
    onSnack: "#FFFFFF",
    /** "Undo" on snackbar — brightened brand red for dark backgrounds (raw brand red lacks contrast on dark) */
    snackAction: "#FFB4AC",

    /** Overlay scrim (dims behind drawers / sheets) */
    scrim: "rgba(0, 0, 0, .32)",
    /** Shadow color (FAB / sheets) */
    shadow: "#000000",

    /** Empty-state illustration: outline / inner strokes */
    artLine: "#E9E9E7",
    artInk: "#DEDCD8",
} as const;

/** Per-view icon colors (Todoist: one color per view, not uniform gray) */
export const VIEW_COLOR: Record<string, string> = {
    today: "#058527",
    tomorrow: "#EB8909",
    next7: "#692FC2",
    inbox: "#246FE0",
    all: "#666666",
    done: "#058527",
};

/* ── Type scale (relative sizes measured: view title ≈ row title ×1.6, meta 1–2 steps smaller) ── */
export const F = {
    /** Brand display (the knotted-rope mark on the connect page) */
    display: 30,
    /**
     * ★ Page title: **shared by top-bar title + detail page title**.
     *
     * Previously top bar 21, detail page 22 — a 1px hierarchy isn't hierarchy, it's noise, and nobody could say which should be bigger.
     * They are the same level anyway (both "what this page is called").
     */
    title: 22,
    /** New-task input — the page's only input focus, one step larger than body */
    lead: 19,
    /** Empty-state main copy */
    empty: 17,
    /** Task row title · drawer item · primary button text */
    row: 16,
    /** Body · subtask · secondary button · Snackbar */
    body: 15,
    /** Meta / group headings / counts / secondary buttons — always paired with C.dim */
    meta: 13,
    /** Icon button (pill) text */
    chip: 13,
    /** Helper hint (connect page footer note) */
    hint: 12,
} as const;

/* ── Spacing / sizes ───────────────────────────────────────────────────── */
export const S = {
    /** Horizontal gutter */
    gutter: 16,
    /**
     * Row height: 58 → 46.
     *
     * This information density is clearly higher; 58px rows on a white canvas look empty.
     * 46 is still above the 44dp touch minimum.
     */
    rowH: 46,
    /**
     * Corner radius: reduced to 4.
     *
     * 10px radii are "card-style" mobile vocabulary; flat document blocks are nearly square (3–4px),
     * and larger radii instantly turn the UI back into "a pile of cards" instead of "a page of document".
     */
    radius: 4,
    /** Top corner radius of bottom sheets: keep it large here (it really is a floating sheet of paper) */
    radiusSheet: 16,
    /** Minimum touch target */
    touch: 44,
} as const;
