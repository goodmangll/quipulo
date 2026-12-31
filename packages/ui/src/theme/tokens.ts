/**
 * Design tokens (**desktop view side**) — the source of colors / font sizes / radii for the desktop plugin.
 *
 * ⚠️ This is **desktop only**. The mobile App has its own set (`mobile/theme.ts`); don't merge them:
 *   · Desktop **base colors/radii follow the SiYuan theme**: base/border/hover/primary/semantic colors all use SiYuan CSS variables,
 *     font sizes follow SiYuan's editor font size `--b3-font-size-editor` (different from native UI's `--b3-font-size`,
 *     avoiding a sudden size drop when switching from notes to the plugin), radii follow `--b3-border-radius*`;
 *   · The mobile App **ships its own complete visual** (brand red + neutral grays, pixel-sampled from Todoist),
 *     not following SiYuan's theme.
 *   The two sets differ in value ranges by design — the guard test exempts **both definition files**.
 *
 * ## Why this layer
 *
 * Real-device audit (SiYuan 3.8.4 / Neo theme / 1600×900) found:
 * 24 hardcoded colors, 83 `fontSize: <number>` (10px used 16 times), and
 * 27 `borderRadius: <number>` scattered across `packages/ui/src`, with the priority palette copied 4 times.
 * The consequence isn't vaguely "ugly" — it's **5 font sizes and 5 radii on one screen**,
 * making hierarchy impossible, and theme changes need file-by-file hunting.
 *
 * ## Rules
 *
 * 1. **In desktop views**, no file other than this one may contain color/font-size/radius literals.
 *    Enforced by `packages/ui/tests/theme/tokens.test.ts` (one new literal fails).
 * 2. To add a value, **add it here first** then use it — never write raw numbers inline.
 * 3. Colors / font sizes / radii always reference SiYuan theme variables (with fallbacks):
 *    - Semantic colors (priority / overdue / charts / holidays) are mapped by `themeCss.ts` to
 *      `--b3-theme-error / warning / success / primary` and `--b3-theme-on-background`;
 *    - Font sizes scale by fixed ratios of SiYuan's editor font size `--b3-font-size-editor` (follows user font-size changes);
 *    - Radii come directly from `--b3-border-radius(-s)`.
 * 4. Spacing (`space`) **doesn't follow the theme**: themes have no spacing scale, nor should they decide information density.
 *
 * ## Contrast boundaries
 *
 * Semantic text / fill roles still have 4.5:1 / 3:1 minimums, measured by
 * `tests/theme/contrast.test.ts` against SiYuan's built-in daylight / midnight themes.
 * Third-party theme palettes are up to theme authors — low-contrast themes make the plugin faint too; that is
 * the cost of "visuals fully follow the theme".
 */

import type { Priority } from "@quipulo/core/model/priority";

/**
 * SiYuan editor body font size (default 16px).
 *
 * Uses `--b3-font-size-editor` rather than native UI's `--b3-font-size` (usually 14px):
 * scaling down from 14px makes users coming from notes feel the plugin text is too small;
 * the former is injected dynamically by SiYuan from `conf.editor.fontSize`, so all four sizes follow editor font-size changes.
 * Falls back to SiYuan's default editor size 16px when the variable is missing.
 */
const BASE_FONT = "var(--b3-font-size-editor, 16px)";

/**
 * Type scale: 4 steps scaled by ratios of SiYuan's editor font size:
 * at 16px editor size they are 12 / 14 / 15 / 16px, i.e. 3/4, 7/8, 15/16, 1.
 * Primary text keeps a 15/16px reading feel; helper text stays at least 12px.
 */
export const font = {
    /** Auxiliary marks like time-axis ticks and fold arrows */
    micro: `calc(${BASE_FONT} * 0.75)`,
    /** Secondary info: dates, lists, tags, counts */
    small: `calc(${BASE_FONT} * 0.875)`,
    /** Body text: task titles, field labels */
    base: `calc(${BASE_FONT} * 0.9375)`,
    /** View title */
    title: BASE_FONT,
} as const;

/**
 * Radius scale. `pill` is for pill buttons (stays 999px — it means "infinite radius", which shouldn't scale with the theme).
 *
 * SiYuan exposes `--b3-border-radius-s` (default 3px) and `--b3-border-radius` (default 6px);
 * two steps aren't enough for four levels, so xs / md take 2/3 multiples of them;
 * when the theme changes its radius variables, all four scale together.
 * The board's large containers / cards go one step higher: `--b3-border-radius-b` (default 12px).
 */
const RADIUS_S = "var(--b3-border-radius-s, 3px)";
const RADIUS = "var(--b3-border-radius, 6px)";

export const radius = {
    xs: `calc(${RADIUS_S} * 0.667)`,
    sm: RADIUS_S,
    md: `calc(${RADIUS} * 0.667)`,
    lg: RADIUS,
    xl: "var(--b3-border-radius-b, 12px)",
    pill: "999px",
} as const;

/**
 * Spacing scale (px) — the only source of whitespace in the UI, **not tied to the theme**.
 *
 * The cost of no scale is measurable: the audit found 7 spacing values (1 / 2 / 3 / 5 / 6 / 10 / 12)
 * on one screen, and four different answers to "how much space between blocks" — hierarchy can't form
 * when spacing itself is inconsistent.
 *
 * Usage: pass numbers directly (React adds px); for shorthand use a template string:
 * `padding: \`${space.sm}px ${space.md}px\``
 */
export const space = {
    /** A hairline gap: pill padding, between icon and text */
    hair: 2,
    /** Compact: between controls in the same group */
    xs: 4,
    sm: 6,
    md: 8,
    /** Between one group and another */
    lg: 12,
    xl: 16,
    /** Page-level whitespace */
    xxl: 24,
} as const;

/**
 * Semantic palette — **all values come from CSS variables in `themeCss.ts`**.
 *
 * SiYuan has no tokens for these semantics (priority, overdue, charts, holidays); `themeCss.ts`
 * derives them from the theme's own semantic variables:
 *   - Hue from `--b3-theme-error / warning / success / primary` (themes lacking `warning`
 *     fall back to `--b3-card-warning-color`);
 *   - Fill / text roles mix in 25% / 45% `--b3-theme-on-background` respectively
 *     — toward dark in light themes, toward light in dark themes; no hardcoded light/dark values needed.
 *
 * Each semantic splits into two roles with their own contrast minimums (see `tests/theme/contrast.test.ts`):
 *
 *   · **Fill** (bars / dots / chart bars) → ≥ 3:1 (WCAG 1.4.11 non-text contrast)
 *   · **Text** → ≥ 4.5:1 (WCAG AA body text)
 */
export const color = {
    /** Overdue / danger **fill**: bars, blocks */
    danger: "var(--quipulo-danger)",
    /** Overdue / danger **text */
    dangerText: "var(--quipulo-danger-text)",
    /** Highlight background for overdue cards (translucent over the theme background) */
    dangerBg: "color-mix(in srgb, var(--quipulo-danger) 18%, transparent)",
    /** Text on primary color (pills, selected states) — pairing with primary guaranteed by the theme */
    onPrimary: "var(--b3-theme-on-primary, #fff)",
    /** Stats charts: created / done (large blocks → fill threshold colors) */
    chartCreated: "var(--quipulo-chart-created)",
    chartDone: "var(--quipulo-chart-done)",
    /** Calendar markers (**for text**): public holiday off / shifted workday */
    holidayOff: "var(--quipulo-holiday-off)",
    holidayWork: "var(--quipulo-holiday-work)",
    /** Solid circle background for "today" — carries `onPrimary` text on top */
    primaryStrong: "var(--quipulo-primary-strong)",
    /** Theme primary as **text** (links like date headers, bulk complete) */
    primaryText: "var(--quipulo-primary-text)",
    /** Popover shadow (kept neutral black — SiYuan has no cross-theme unified shadow color variable) */
    shadowMd: "rgba(0,0,0,.16)",
    shadowLg: "rgba(0,0,0,.18)",
} as const;

/**
 * Three-level priority palette — **the single copy in the UI**.
 *
 * Previously the task edit dialog / TaskChip / TaskRow / MonthView each copied one,
 * fixing one missed three. `none` uses `transparent`: no bar for empty priority, layout preserves the slot.
 */
export const priorityColor: Record<Priority, string> = {
    high: "var(--quipulo-pri-high)",
    medium: "var(--quipulo-pri-med)",
    low: "var(--quipulo-pri-low)",
    none: "transparent",
};

/**
 * Priority as **text**.
 *
 * Same hues (red / amber / blue); brightness is mixed per theme by `themeCss.ts` for readability —
 * toward dark in light themes, toward light in dark themes.
 */
export const priorityText: Record<Priority, string> = {
    high: "var(--quipulo-pri-high-text)",
    medium: "var(--quipulo-pri-med-text)",
    low: "var(--quipulo-pri-low-text)",
    none: "inherit",
};

/** Tinted backgrounds for priority / danger chips (text pairs with `priorityText` / `color.dangerText`) */
export const priorityBg: Record<Priority, string> = {
    high: "var(--quipulo-pri-high-bg)",
    medium: "var(--quipulo-pri-med-bg)",
    low: "var(--quipulo-pri-low-bg)",
    none: "var(--quipulo-chip-neutral-bg)",
};

/**
 * Surfaces / cards / tinted chips — the board's hierarchy language (flat surface hierarchy).
 *
 * Light theme: column = `--b3-theme-surface` (gray), card = `--b3-theme-background` (white);
 * dark theme flips this via `themeCss.ts` overrides (dark column, lighter card), because SiYuan's surface
 * is darker than background in light mode and lighter in dark mode — hierarchy direction flips with light/dark.
 * Other colors (column tints / chip backgrounds) mix semantic colors toward the corresponding surfaces and follow theme changes.
 */
export const surface = {
    column: "var(--quipulo-surface-column)",
    card: "var(--quipulo-surface-card)",
    cardBorder: "color-mix(in srgb, var(--b3-theme-on-background) 9%, transparent)",
    /** No shadow for static cards/selected states: hierarchy uses borders and surfaces; shadows are for popovers only */
    cardShadow: "none",
    popoverShadow: "0 8px 24px rgba(0,0,0,.12)",
    drop: "var(--quipulo-surface-column-drop)",
    chipNeutralBg: "var(--quipulo-chip-neutral-bg)",
    chipDangerBg: "var(--quipulo-chip-danger-bg)",
} as const;

/** Board column background: semantic tint when grouped by priority; neutral column when grouped by list */
export const columnTint: Record<Priority, string> = {
    high: "var(--quipulo-board-col-high)",
    medium: "var(--quipulo-board-col-med)",
    low: "var(--quipulo-board-col-low)",
    none: "var(--quipulo-surface-column)",
};

/**
 * Opacity for secondary text.
 *
 * On real devices "secondary info" was always expressed with `opacity: 0.35 ~ 0.6`; axe measured several places at only
 * **3.1:1** in light themes (WCAG AA requires 4.5:1) — effectively making hint text unreadable.
 * Hierarchy should come from **font size / weight**, not from "fade until invisible".
 */
export const muted = {
    /** Overall opacity for secondary text (only for cases truly needing a dimmed block) */
    normal: 0.75,
    /** Secondary text color: uses SiYuan's own on-surface text variable (not container opacity) */
    color: "var(--b3-theme-on-surface, #5f6368)",
} as const;

/** Line-height scale: desktop UI uses only these levels, avoiding mixed 1.35/1.5/1.6/1.7/1.9 */
export const leading = {
    none: 1,
    tight: 1.35,
    normal: 1.5,
    relaxed: 1.6,
    loose: 1.8,
} as const;
