/**
 * **Theme-adaptive** definitions for semantic colors (injected as CSS variables).
 *
 * ## Why CSS variables are necessary
 *
 * Colors in the token layer (`tokens.ts`) are JavaScript values that end up in **inline styles** —
 * inline styles can't change when the theme switches. SiYuan exposes the current theme's palette in
 * `--b3-theme-*` variables, and theme plugins (including light/dark modes) update them live;
 * so here we only **derive** the semantics the plugin needs (priority / overdue / charts / holidays)
 * into stable `--quipulo-*` variables, all referencing SiYuan variables with no hardcoded theme colors.
 *
 * ## Mapping rules
 *
 * SiYuan has no dedicated variables for "three priority levels / overdue / charts / holidays", so borrow existing semantic theme colors:
 *
 * | Quipulo meaning | SiYuan variable |
 * |---|---|
 * | Danger / high priority | `--b3-theme-error` (falls back to `--b3-card-error-color`) |
 * | Medium priority / workday shift | `--b3-theme-warning` (old themes without it fall back to `--b3-card-warning-color`) |
 * | Low priority / created chart | `--b3-theme-primary` |
 * | Completed chart | `--b3-theme-success` (falls back to `--b3-card-success-color`) |
 *
 * Each semantic splits into two roles, **fill** (bars / chart bars) and **text**:
 *
 *   · Fill = 75% semantic color + 25% `--b3-theme-on-background`
 *   · Text = 55% semantic color + 45% `--b3-theme-on-background`
 *
 * `on-background` is dark in light themes and light in dark themes, so one formula
 * automatically satisfies both "dark on light, light on dark", with no hardcoded light/dark values.
 *
 * ## Board surface layer (flat surface hierarchy)
 *
 * Column / card / chip backgrounds are also `--quipulo-*` variables, but the hierarchy direction flips with light/dark:
 * light = tinted column + white card, dark = dark column + slightly lighter card. SiYuan's `--b3-theme-surface`
 * is darker than background in light mode and lighter in dark mode, so only surface layers are overridden under
 * `html[data-theme-mode="dark"]`; semantic colors themselves don't depend on that attribute.
 *
 * ## Thresholds and boundaries
 *
 * Text roles ≥ 4.5:1 (WCAG AA body text), fill roles ≥ 3:1 (1.4.11 non-text contrast),
 * measured by `tests/theme/contrast.test.ts` against SiYuan's built-in daylight / midnight themes.
 * Third-party theme colors are up to theme authors — low-contrast themes make the plugin faint too; that is
 * the cost of following the theme and outside this file's guarantees.
 *
 * ## Injection
 *
 * SiYuan plugins have no bundled stylesheet (all our styles are inline), so on plugin load
 * we append a `<style>` to `<head>`, deduplicated by id.
 */

export const THEME_STYLE_ID = "quipulo-theme-vars";

/**
 * All `--quipulo-*` variable definitions on `:root`.
 *
 * Exported for tests to parse (contrast measurement must parse **the actual injected CSS**, not a copied formula);
 * `themeCss()` just assembles these definitions into a style block.
 */
export const THEME_VAR_DEFINITIONS: Record<string, string> = {
    /** Base foreground text color: dark in light themes, light in dark themes, used for contrast mixing */
    "--quipulo-on-background": "var(--b3-theme-on-background, #222222)",

    /* Semantic color sources — prefer theme semantic variables; old themes missing warning fall back to card status colors */
    "--quipulo-src-error": "var(--b3-theme-error, var(--b3-card-error-color, #d23f31))",
    "--quipulo-src-warning": "var(--b3-theme-warning, var(--b3-card-warning-color, #8a4f00))",
    "--quipulo-src-success": "var(--b3-theme-success, var(--b3-card-success-color, #65b84d))",
    "--quipulo-src-primary": "var(--b3-theme-primary, #3575f0)",

    /* Fill roles: 75% semantic color, guaranteeing 3:1 non-text contrast */
    "--quipulo-danger": "color-mix(in srgb, var(--quipulo-src-error) 75%, var(--quipulo-on-background))",
    "--quipulo-pri-high": "color-mix(in srgb, var(--quipulo-src-error) 75%, var(--quipulo-on-background))",
    "--quipulo-pri-med": "color-mix(in srgb, var(--quipulo-src-warning) 75%, var(--quipulo-on-background))",
    "--quipulo-pri-low": "color-mix(in srgb, var(--quipulo-src-primary) 75%, var(--quipulo-on-background))",
    "--quipulo-chart-created": "color-mix(in srgb, var(--quipulo-src-primary) 75%, var(--quipulo-on-background))",
    "--quipulo-chart-done": "color-mix(in srgb, var(--quipulo-src-success) 75%, var(--quipulo-on-background))",

    /* Text roles: 55% semantic color, guaranteeing 4.5:1 body contrast; hue stays, just leaning toward text color */
    "--quipulo-danger-text": "color-mix(in srgb, var(--quipulo-src-error) 55%, var(--quipulo-on-background))",
    "--quipulo-pri-high-text": "color-mix(in srgb, var(--quipulo-src-error) 55%, var(--quipulo-on-background))",
    "--quipulo-pri-med-text": "color-mix(in srgb, var(--quipulo-src-warning) 55%, var(--quipulo-on-background))",
    "--quipulo-pri-low-text": "color-mix(in srgb, var(--quipulo-src-primary) 55%, var(--quipulo-on-background))",
    "--quipulo-holiday-off": "color-mix(in srgb, var(--quipulo-src-error) 55%, var(--quipulo-on-background))",
    "--quipulo-holiday-work": "color-mix(in srgb, var(--quipulo-src-warning) 55%, var(--quipulo-on-background))",

    /**
     * Theme primary used as **text**: mixed 45% toward on-background, readable in both light and dark.
     * (Primary itself is a theme variable, so the mix must stay in CSS to follow theme switches.)
     */
    "--quipulo-primary-text": "color-mix(in srgb, var(--quipulo-src-primary) 55%, var(--quipulo-on-background))",

    /**
     * Solid circle / selected-state background: carries `--b3-theme-on-primary` text on top.
     * Opposite direction from `--quipulo-primary-text` — it must darken even in dark themes (mix toward black),
     * otherwise white text contrast drops below 4.5.
     */
    "--quipulo-primary-strong": "color-mix(in srgb, var(--quipulo-src-primary) 75%, #000000)",

    /* ── Board surface layers (light base values; see THEME_DARK_DEFINITIONS for dark) ── */
    /** Column base: light uses theme-surface (gray), cards use theme-background (white) */
    "--quipulo-surface-column": "var(--b3-theme-surface, #f6f6f6)",
    "--quipulo-surface-card": "var(--b3-theme-background, #ffffff)",
    /** Column drop-target color while dragging */
    "--quipulo-surface-column-drop": "color-mix(in srgb, var(--b3-theme-primary) 12%, var(--quipulo-surface-column))",

    /* Tinted chips: text pairs with priorityText / dangerText / on-background */
    "--quipulo-chip-neutral-bg": "color-mix(in srgb, var(--b3-theme-on-background) 7%, var(--quipulo-surface-card))",
    "--quipulo-chip-danger-bg": "color-mix(in srgb, var(--quipulo-src-error) 12%, var(--quipulo-surface-card))",
    "--quipulo-pri-high-bg": "color-mix(in srgb, var(--quipulo-src-error) 12%, var(--quipulo-surface-card))",
    "--quipulo-pri-med-bg": "color-mix(in srgb, var(--quipulo-src-warning) 12%, var(--quipulo-surface-card))",
    "--quipulo-pri-low-bg": "color-mix(in srgb, var(--quipulo-src-primary) 12%, var(--quipulo-surface-card))",

    /* Board column tint: priority grouping gets a light semantic wash; list grouping uses --quipulo-surface-column directly */
    "--quipulo-board-col-high": "color-mix(in srgb, var(--quipulo-src-error) 10%, var(--quipulo-surface-column))",
    "--quipulo-board-col-med": "color-mix(in srgb, var(--quipulo-src-warning) 10%, var(--quipulo-surface-column))",
    "--quipulo-board-col-low": "color-mix(in srgb, var(--quipulo-src-primary) 10%, var(--quipulo-surface-column))",
};

/**
 * Dark-theme surface hierarchy overrides.
 *
 * Only the column / card bases change; chip backgrounds and column tints reference them and re-resolve automatically.
 * Semantic colors (priority / overdue / charts) are not overridden — they adapt via on-background.
 */
export const THEME_DARK_DEFINITIONS: Record<string, string> = {
    "--quipulo-surface-column": "color-mix(in srgb, var(--b3-theme-background, #1e1e1e) 70%, var(--b3-theme-surface, #2c2c2c))",
    "--quipulo-surface-card": "var(--b3-theme-surface, #2c2c2c)",
};

/**
 * Keyboard focus outline for plugin UI: only applies to Quipulo's own containers, never SiYuan's native UI.
 * Mouse clicks show no outline (:focus-visible), Tab navigation is clearly visible, color follows theme primary.
 */
const FOCUS_CSS = `/* Quipulo · visible keyboard focus (does not stack with SiYuan's native .b3-text-field/.b3-select focus ring) */
.quipulo-tab :is(button, a, input:not(.b3-text-field), select:not(.b3-select), textarea:not(.b3-text-field), [tabindex]):focus-visible,
.quipulo-cal :is(button, a, input:not(.b3-text-field), select:not(.b3-select), textarea:not(.b3-text-field), [tabindex]):focus-visible,
.quipulo-nav-dock :is(button, a, input:not(.b3-text-field), select:not(.b3-select), textarea:not(.b3-text-field), [tabindex]):focus-visible,
.quipulo-task-dialog :is(button, a, input:not(.b3-text-field), select:not(.b3-select), textarea:not(.b3-text-field), [tabindex]):focus-visible,
.quipulo-row-menu :is(button, a, input:not(.b3-text-field), select:not(.b3-select), textarea:not(.b3-text-field), [tabindex]):focus-visible,
.quipulo-quick-create :is(button, a, input:not(.b3-text-field), select:not(.b3-select), textarea:not(.b3-text-field), [tabindex]):focus-visible,
.quipulo-docbar :is(button, a, input:not(.b3-text-field), select:not(.b3-select), textarea:not(.b3-text-field), [tabindex]):focus-visible {
  outline: 2px solid var(--b3-theme-primary) !important;
  outline-offset: 1px;
}
@container (max-width: 520px) {
  .quipulo-editor-row { flex-direction: column !important; align-items: stretch !important; }
  .quipulo-editor-row-label { flex: 0 0 auto !important; padding-top: 0 !important; }
}`;

/**
 * Motion: short, restrained transitions for overlays and rows.
 * Respects `prefers-reduced-motion`, and never applies to SiYuan's native UI.
 */
const MOTION_CSS = `/* Quipulo · motion */
@keyframes quipulo-pop-in {
  from { opacity: 0; transform: translateY(4px) scale(0.98); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes quipulo-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes quipulo-toast-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}
.quipulo-pop-in { animation: quipulo-pop-in 140ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.quipulo-dialog-backdrop { animation: quipulo-fade-in 140ms ease-out; }
.quipulo-toast-in { animation: quipulo-toast-in 160ms ease-out; }
.quipulo-row > div { transition: background-color 120ms ease; }
@media (prefers-reduced-motion: reduce) {
  .quipulo-pop-in, .quipulo-dialog-backdrop, .quipulo-toast-in { animation: none !important; }
  .quipulo-row > div { transition: none !important; }
}`;

/** Full stylesheet text: `:root` light values + `html[data-theme-mode="dark"]` surface hierarchy overrides */
export function themeCss(): string {
    const block = (defs: Record<string, string>): string => Object.entries(defs)
        .map(([name, value]) => `  ${name}: ${value};`)
        .join("\n");
    return [
        "/* Quipulo · semantic colors and board surfaces (derived from SiYuan theme variables; follows theme switches automatically) */",
        ":root {",
        block(THEME_VAR_DEFINITIONS),
        "}",
        "html[data-theme-mode=\"dark\"] {",
        block(THEME_DARK_DEFINITIONS),
        "}",
        FOCUS_CSS,
        MOTION_CSS,
    ].join("\n");
}

/**
 * Inject the variable table into the document (only once).
 *
 * Deduplicate by id: Tab views, Dock panel, settings popovers and block menus coexist on the same page;
 * injecting on every open would let later copies override earlier ones — theme switches would show "half new, half old".
 */
export function ensureThemeCss(doc: Document = document): void {
    if (doc.getElementById(THEME_STYLE_ID)) {
        return;
    }
    const el = doc.createElement("style");
    el.id = THEME_STYLE_ID;
    el.textContent = themeCss();
    doc.head.appendChild(el);
}
